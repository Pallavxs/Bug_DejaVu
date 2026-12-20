import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { createS3Repository } from '../../src/storage/aws/s3Repository.js';
import { createSqsRepository } from '../../src/storage/aws/sqsRepository.js';
import { createAiJobPublisher } from '../../src/core/queues/aiJobPublisher.js';
import { createLogProcessor } from '../../src/core/processors/logProcessor.js';
import { buildSqsLogProcessorHandler } from '../../src/handlers/sqsLogProcessorHandler.js';
import { computeErrorFingerprint } from '../../src/core/services/incidentDetector.js';
import { correlateEvents } from '../../src/core/services/incidentCorrelator.js';

function createTestHarness() {
  const config = loadBackendConfig({
    USE_LOCAL_MEMORY_FALLBACK: 'true',
    INCIDENT_BURST_THRESHOLD: '3',
    INCIDENT_BURST_WINDOW_MS: '60000',
    S3_EVIDENCE_THRESHOLD_BYTES: '1024'
  });
  const logger = createLogger('test-processor', 'error');
  const memoryState = createDynamoMemoryState();
  const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });
  const s3Repository = createS3Repository({ region: 'us-east-1' });
  const aiQueue = [];
  const sqsRepository = createSqsRepository({ region: 'us-east-1', memoryQueue: aiQueue });
  const aiJobPublisher = createAiJobPublisher({ sqsRepository, queueUrl: '' });
  const processor = createLogProcessor({
    config,
    dynamoRepository,
    s3Repository,
    aiJobPublisher,
    logger
  });
  const handler = buildSqsLogProcessorHandler({
    config,
    logger,
    dynamoRepository,
    s3Repository,
    sqsRepository,
    aiJobPublisher,
    processor
  });

  return { config, memoryState, dynamoRepository, s3Repository, aiQueue, processor, handler };
}

describe('Phase 2: Incident Fingerprinting & Correlation', () => {
  it('produces identical fingerprints for dynamic tokens (UUIDs, numbers, IPs)', () => {
    const fp1 = computeErrorFingerprint({
      projectId: 'proj-1',
      service: 'payments',
      level: 'error',
      message: 'Failed order 12345 from 10.0.1.5 trace 550e8400-e29b-41d4-a716-446655440000'
    });
    const fp2 = computeErrorFingerprint({
      projectId: 'proj-1',
      service: 'payments',
      level: 'error',
      message: 'Failed order 99999 from 10.0.9.8 trace 111e8400-e29b-41d4-a716-446655440999'
    });
    assert.equal(fp1, fp2);
  });

  it('correlates events via traceId, requestId, deploymentId, and timestamp window with causality caveat', () => {
    const target = {
      eventId: 'evt-err',
      service: 'checkout',
      traceId: 'trace-abc',
      requestId: 'req-1',
      timestamp: '2026-12-17T10:00:10.000Z',
      metadata: { deploymentId: 'deploy-42' }
    };
    const candidates = [
      {
        eventId: 'evt-1',
        service: 'auth',
        level: 'info',
        traceId: 'trace-abc',
        timestamp: '2026-12-17T10:00:05.000Z',
        metadata: { deploymentId: 'deploy-42' }
      },
      {
        eventId: 'evt-2',
        service: 'billing',
        level: 'warn',
        timestamp: '2026-12-17T08:00:00.000Z',
        metadata: {}
      }
    ];

    const result = correlateEvents(target, candidates, { windowMs: 60000 });
    assert.deepEqual(result.relatedEventIds, ['evt-1']);
    assert.ok(result.signalsSummary.includes('traceId'));
    assert.ok(result.signalsSummary.includes('deploymentId'));
    assert.ok(result.causalityNote.includes('not proof of causality'));
  });
});

describe('Phase 2: SQS Log Processor, Idempotency, Deduplication & Partial Batch Failures', () => {
  it('stores valid logs, detects incidents, dispatches AI job, and writes S3 evidence', async () => {
    const { memoryState, s3Repository, aiQueue, handler } = createTestHarness();

    const response = await handler({
      Records: [
        {
          messageId: 'msg-1',
          body: JSON.stringify({
            events: [
              {
                eventId: 'evt-info-1',
                projectId: 'proj-1',
                source: 'docker',
                service: 'api',
                level: 'info',
                message: 'Request started',
                traceId: 'trace-99',
                timestamp: '2026-12-17T10:00:00.000Z',
                agentId: 'agent-1'
              },
              {
                eventId: 'evt-err-1',
                projectId: 'proj-1',
                source: 'docker',
                service: 'api',
                level: 'error',
                message: 'Database connection timeout after 5000ms',
                traceId: 'trace-99',
                timestamp: '2026-12-17T10:00:02.000Z',
                agentId: 'agent-1'
              }
            ]
          })
        }
      ]
    });

    assert.deepEqual(response.batchItemFailures, []);
    assert.equal(memoryState.logs.length, 2);
    assert.equal(memoryState.incidents.size, 1);
    assert.equal(aiQueue.length, 1);

    const [incident] = [...memoryState.incidents.values()];
    assert.equal(incident.occurrenceCount, 1);
    assert.ok(incident.evidenceKey);
    assert.ok(s3Repository.memoryObjects.has(incident.evidenceKey));
    assert.equal(aiQueue[0].payload.incident.incidentId, incident.incidentId);
  });

  it('handles duplicate eventIds idempotently without duplicating logs or incidents', async () => {
    const { memoryState, aiQueue, handler } = createTestHarness();
    const record = {
      messageId: 'msg-dup',
      body: JSON.stringify({
        events: [
          {
            eventId: 'evt-same-1',
            projectId: 'proj-1',
            source: 'docker',
            service: 'api',
            level: 'error',
            message: 'Unhandled rejection',
            agentId: 'agent-1'
          }
        ]
      })
    };

    await handler({ Records: [record] });
    await handler({ Records: [record] });

    assert.equal(memoryState.logs.length, 1);
    assert.equal(memoryState.incidents.size, 1);
    assert.equal(aiQueue.length, 1);
    const [incident] = [...memoryState.incidents.values()];
    assert.equal(incident.occurrenceCount, 1);
  });

  it('deduplicates repeated errors into one incident and escalates severity on burst', async () => {
    const { memoryState, aiQueue, handler } = createTestHarness();

    for (let i = 1; i <= 3; i += 1) {
      await handler({
        Records: [
          {
            messageId: `msg-${i}`,
            body: JSON.stringify({
              events: [
                {
                  eventId: `evt-burst-${i}`,
                  projectId: 'proj-1',
                  source: 'docker',
                  service: 'worker',
                  level: 'error',
                  message: `Redis connection failed attempt ${i}`,
                  timestamp: `2026-12-17T10:00:0${i}.000Z`,
                  agentId: 'agent-1'
                }
              ]
            })
          }
        ]
      });
    }

    assert.equal(memoryState.incidents.size, 1);
    assert.equal(aiQueue.length, 1);
    const [incident] = [...memoryState.incidents.values()];
    assert.equal(incident.occurrenceCount, 3);
    assert.equal(incident.severity, 'fatal');
  });

  it('reports partial batch failures for invalid records while processing valid ones', async () => {
    const { memoryState, handler } = createTestHarness();

    const response = await handler({
      Records: [
        { messageId: 'bad-json', body: '{not-json' },
        {
          messageId: 'bad-schema',
          body: JSON.stringify({ events: [{ projectId: 'proj-1', source: 'unknown' }] })
        },
        {
          messageId: 'good-msg',
          body: JSON.stringify({
            events: [
              {
                eventId: 'evt-valid-1',
                projectId: 'proj-1',
                source: 'railway',
                service: 'web',
                level: 'info',
                message: 'Healthy request',
                agentId: 'agent-1'
              }
            ]
          })
        }
      ]
    });

    assert.deepEqual(response.batchItemFailures, [
      { itemIdentifier: 'bad-json' },
      { itemIdentifier: 'bad-schema' }
    ]);
    assert.equal(memoryState.logs.length, 1);
  });
});
