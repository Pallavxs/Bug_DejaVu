import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { createS3Repository } from '../../src/storage/aws/s3Repository.js';
import { createSqsRepository } from '../../src/storage/aws/sqsRepository.js';
import { createAiJobPublisher } from '../../src/core/queues/aiJobPublisher.js';
import { createLogProcessor } from '../../src/core/processors/logProcessor.js';

describe('Phase 5: Concurrency, Crash Idempotency & DLQ Behavior', () => {
  it('handles crash-recovery redelivery idempotently without inflating occurrenceCount', async () => {
    const config = loadBackendConfig({ USE_LOCAL_MEMORY_FALLBACK: 'true' });
    const logger = createLogger('test-crash', 'error');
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

    const sqsBatch = {
      Records: [
        {
          messageId: 'm-1',
          body: JSON.stringify({
            events: [
              {
                eventId: 'evt-crash-1',
                projectId: 'proj-1',
                source: 'docker',
                service: 'api',
                level: 'error',
                message: 'Postgres connection reset',
                traceId: 'trace-1',
                requestId: 'req-1',
                metadata: { deploymentId: 'v2' },
                agentId: 'agent-1'
              }
            ]
          })
        }
      ]
    };

    // First delivery succeeds; simulate Lambda crash before SQS delete -> SQS redelivers
    await processor.processSqsEvent(sqsBatch);
    await processor.processSqsEvent(sqsBatch);

    assert.equal(memoryState.logs.length, 1);
    assert.equal(memoryState.incidents.size, 1);
    assert.equal(aiQueue.length, 1);
    const [incident] = [...memoryState.incidents.values()];
    assert.equal(incident.occurrenceCount, 1);
  });

  it('routes failed SQS records to batchItemFailures while preserving valid events', async () => {
    const config = loadBackendConfig({ USE_LOCAL_MEMORY_FALLBACK: 'true' });
    const logger = createLogger('test-dlq', 'error');
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });
    const s3Repository = createS3Repository({ region: 'us-east-1' });
    const sqsRepository = createSqsRepository({ region: 'us-east-1' });
    const aiJobPublisher = createAiJobPublisher({ sqsRepository, queueUrl: '' });

    const processor = createLogProcessor({
      config,
      dynamoRepository,
      s3Repository,
      aiJobPublisher,
      logger
    });

    const res = await processor.processSqsEvent({
      Records: [
        { messageId: 'poison-1', body: '<<<invalid-json>>>' },
        {
          messageId: 'valid-1',
          body: JSON.stringify({
            events: [
              {
                eventId: 'evt-ok-1',
                projectId: 'proj-1',
                source: 'docker',
                service: 'web',
                level: 'warn',
                message: 'Slow response 1200ms',
                agentId: 'agent-1'
              }
            ]
          })
        }
      ]
    });

    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'poison-1' }]);
    assert.equal(memoryState.logs.length, 1);
  });
});
