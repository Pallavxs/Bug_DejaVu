import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createStorageProvider } from '../../src/storage/storageFactory.js';
import { createLogProcessor } from '../../src/core/processors/logProcessor.js';
import { createAiJobPublisher } from '../../src/core/queues/aiJobPublisher.js';
import { createDurableLocalAiQueue } from '../../src/ai/queue/localAiQueue.js';
import { createDurableLocalLogQueue } from '../../src/core/queues/localLogQueue.js';
import { createContextRetriever } from '../../src/ai/context/contextRetriever.js';
import { processAnalysisJob } from '../../src/ai/index.js';
import { createQueryService } from '../../src/core/services/queryService.js';
import { createAnalysisResultService } from '../../src/core/services/analysisResultService.js';
import { isIncidentCandidate } from '../../src/core/services/incidentDetector.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-auto-inv-'));
  return {
    dir,
    dbPath: path.join(dir, 'test.db'),
    evidenceDir: path.join(dir, 'evidence')
  };
}

function cleanupTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Ignore Windows WAL handle release delay
  }
}

function makeConfig(dbPath, evidenceDir) {
  return {
    storageProvider: 'sqlite',
    sqliteDbPath: dbPath,
    localEvidenceDir: evidenceDir,
    isProduction: false,
    useLocalMemoryFallback: false,
    serviceName: 'btm-test',
    logLevel: 'error',
    awsRegion: 'us-east-1',
    s3EvidenceThresholdBytes: 16384,
    incidentBurstThreshold: 3,
    incidentBurstWindowMs: 300000,
    aiReinvestigateCooldownMs: 600000,
    dynamoProjectsTable: 'projects',
    dynamoLogsTable: 'logs',
    dynamoProcessedEventsTable: 'processed',
    dynamoIncidentsTable: 'incidents',
    dynamoHeartbeatsTable: 'heartbeats',
    dynamoAnalysisResultsTable: 'analysis',
    s3EvidenceBucket: 'evidence'
  };
}

const noopLogger = { debug() {}, info() {}, warn() {}, error() {} };

async function ensureProject(dataRepository, projectId) {
  const existing = await dataRepository.getProjectById('', projectId);
  if (!existing) {
    const now = new Date().toISOString();
    await dataRepository.putProject('', {
      projectId,
      name: projectId,
      environment: 'development',
      description: 'Test project',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });
  }
}

test('1. Error classification distinguishes real failures from informational logs', () => {
  assert.equal(isIncidentCandidate({ level: 'info', message: '0 errors found during startup', metadata: {} }), false);
  assert.equal(isIncidentCandidate({ level: 'error', message: 'Unhandled rejection', metadata: {} }), true);
  assert.equal(isIncidentCandidate({ level: 'fatal', message: 'Process crashed', metadata: {} }), true);
  assert.equal(
    isIncidentCandidate({ level: 'warn', message: 'Request failed', metadata: { statusCode: 503 } }),
    true
  );
  assert.equal(
    isIncidentCandidate({ level: 'warn', message: 'ECONNREFUSED 127.0.0.1:5432', metadata: {} }),
    true
  );
});

test('2, 3, 4 & 10. Automatic incident + AI job creation, deduplication, and investigation feed API', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    await ensureProject(storage.dataRepository, 'proj-auto');

    const publishedJobs = [];
    const durableAiQueue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      runInvestigation: async () => {},
      logger: noopLogger
    });

    const aiJobPublisher = createAiJobPublisher({
      sqsRepository: {
        async sendMessage(_url, payload) {
          publishedJobs.push(payload);
          const res = durableAiQueue.enqueue(payload);
          return { messageId: res.jobId, mode: 'sqlite' };
        }
      },
      queueUrl: '',
      logger: noopLogger
    });

    const logProcessor = createLogProcessor({
      config,
      dynamoRepository: storage.dataRepository,
      s3Repository: storage.evidenceRepository,
      aiJobPublisher,
      logger: noopLogger
    });

    const baseTs = Date.now();
    const events = [
      {
        eventId: 'evt-auto-1',
        projectId: 'proj-auto',
        source: 'docker',
        service: 'auth-service',
        environment: 'development',
        level: 'error',
        message: 'Database connection failed for user 123',
        timestamp: new Date(baseTs).toISOString(),
        agentId: 'agent-1',
        metadata: {}
      },
      {
        eventId: 'evt-auto-2',
        projectId: 'proj-auto',
        source: 'docker',
        service: 'auth-service',
        environment: 'development',
        level: 'error',
        message: 'Database connection failed for user 456',
        timestamp: new Date(baseTs + 1000).toISOString(),
        agentId: 'agent-1',
        metadata: {}
      }
    ];

    await logProcessor.processSqsEvent({
      Records: [{ messageId: 'm1', body: JSON.stringify({ events }) }]
    });

    // Only 1 incident and 1 automatic AI job created despite 2 repeated errors
    const incidents = await storage.dataRepository.queryProjectIncidents('', { projectId: 'proj-auto' });
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].occurrenceCount, 2);
    assert.equal(publishedJobs.length, 1);
    assert.equal(publishedJobs[0].origin, 'automatic');
    assert.equal(publishedJobs[0].incident.source, 'docker');

    const queryService = createQueryService({ dynamoRepository: storage.dataRepository, config });
    const feed = await queryService.getProjectInvestigations('proj-auto');
    assert.equal(feed.summary.totalIncidents, 1);
    assert.equal(feed.summary.queued, 1);
    assert.equal(feed.investigations.length, 1);
    assert.equal(feed.investigations[0].source, 'docker');

    durableAiQueue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('5, 6 & 7. Service-wide context retrieval includes cross-service events, respects maxLogs, and validates evidence IDs', async () => {
  const anchor = Date.now();
  const sameServiceLogs = Array.from({ length: 10 }, (_, idx) => ({
    eventId: `svc-log-${idx}`,
    service: 'orders-api',
    level: idx === 5 ? 'error' : 'info',
    message: idx === 5 ? 'Order failed' : `Step ${idx}`,
    traceId: 'trace-xyz',
    timestamp: new Date(anchor - (5 - idx) * 1000).toISOString()
  }));
  const crossServiceLogs = [
    ...sameServiceLogs,
    {
      eventId: 'dep-db-log-1',
      service: 'postgres-proxy',
      level: 'error',
      message: 'Connection pool exhausted',
      traceId: 'trace-xyz',
      timestamp: new Date(anchor - 500).toISOString()
    }
  ];

  const mockBackendClient = {
    async fetchProjectLogs(_projectId, { service }) {
      return service ? sameServiceLogs : crossServiceLogs;
    },
    async fetchProjectIncidents() {
      return [];
    },
    async submitAnalysisResult() {
      return { saved: true };
    }
  };

  const contextRetriever = createContextRetriever({
    backendClient: mockBackendClient,
    maxLogs: 8,
    windowMinutes: 15,
    logger: noopLogger
  });

  const context = await contextRetriever.retrieveForJob({
    jobId: 'job-ctx-1',
    correlationId: 'corr-ctx-1',
    incident: {
      incidentId: 'inc-ctx-1',
      projectId: 'proj-ctx',
      service: 'orders-api',
      title: 'Order failed',
      severity: 'error',
      lastSeenAt: new Date(anchor).toISOString()
    },
    logs: [sameServiceLogs[5]]
  });

  assert.equal(context.contextLogs.length, 8);
  assert.ok(context.validEventIds.has('dep-db-log-1'), 'Cross-service trace-correlated log should be included');
  assert.ok(context.affectedServices.includes('postgres-proxy'));

  const validResult = await processAnalysisJob(
    {
      jobId: 'job-ctx-1',
      correlationId: 'corr-ctx-1',
      submitResult: false,
      incident: {
        incidentId: 'inc-ctx-1',
        projectId: 'proj-ctx',
        service: 'orders-api',
        title: 'Order failed',
        severity: 'error',
        lastSeenAt: new Date(anchor).toISOString()
      },
      logs: [sameServiceLogs[5]]
    },
    {
      provider: {
        name: 'mock',
        model: 'mock-model',
        async generateWithMeta() {
          return {
            httpStatus: 200,
            text: JSON.stringify({
              summary: 'Postgres proxy pool exhaustion caused orders-api failure.',
              probableRootCause: {
                statement: 'Connection pool exhausted in postgres-proxy',
                confidence: 'high',
                reasoning: 'dep-db-log-1 occurred 500ms before svc-log-5 on trace-xyz'
              },
              evidence: [{ eventId: 'dep-db-log-1', excerpt: 'Connection pool exhausted' }],
              suggestedFixes: ['Increase pool max connections'],
              relatedServices: ['orders-api', 'postgres-proxy'],
              timeline: [
                {
                  timestamp: new Date(anchor - 500).toISOString(),
                  service: 'postgres-proxy',
                  summary: 'Connection pool exhausted'
                }
              ],
              limitations: []
            })
          };
        }
      },
      contextRetriever,
      backendClient: mockBackendClient,
      logger: noopLogger
    }
  );

  assert.equal(validResult.evidence[0].eventId, 'dep-db-log-1');
  assert.equal(validResult.timeline.length, 1);
});

test('8 & 9. AI failure does not interrupt log ingestion and queue recovers after restart', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    let storage = createStorageProvider(config);
    await ensureProject(storage.dataRepository, 'proj-resilient');

    let aiQueue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      runInvestigation: async () => {
        throw new Error('Ollama unavailable');
      },
      logger: noopLogger,
      maxAttempts: 2,
      baseDelayMs: 1,
      maxDelayMs: 5,
      jitterMs: 0
    });

    const aiJobPublisher = createAiJobPublisher({
      sqsRepository: {
        async sendMessage(_url, payload) {
          const res = aiQueue.enqueue(payload);
          return { messageId: res.jobId, mode: 'sqlite' };
        }
      },
      queueUrl: '',
      logger: noopLogger
    });

    const logProcessor = createLogProcessor({
      config,
      dynamoRepository: storage.dataRepository,
      s3Repository: storage.evidenceRepository,
      aiJobPublisher,
      logger: noopLogger
    });

    const logQueue = createDurableLocalLogQueue({
      dataRepository: storage.dataRepository,
      logProcessor,
      logger: noopLogger
    });

    await logQueue.enqueueBatch({
      source: 'railway',
      projectId: 'proj-resilient',
      events: [
        {
          eventId: 'evt-res-1',
          projectId: 'proj-resilient',
          source: 'railway',
          service: 'billing-worker',
          environment: 'production',
          level: 'fatal',
          message: 'Stripe webhook timeout',
          timestamp: new Date().toISOString(),
          agentId: 'agent-1',
          metadata: {}
        }
      ]
    });

    // Log ingestion succeeds even when AI fails
    await logQueue.drain();
    const logs = await storage.dataRepository.queryProjectLogsPaginated('', { projectId: 'proj-resilient' });
    assert.equal(logs.items.length, 1);

    // Attempt 1 fails -> incident aiJobStatus becomes 'failed'
    await aiQueue.processNext();
    let incidents = await storage.dataRepository.queryProjectIncidents('', { projectId: 'proj-resilient' });
    assert.equal(incidents[0].aiJobStatus, 'failed');

    // Simulate expired processing lease before restart
    storage.sqliteDb.db
      .prepare(
        "UPDATE local_queue_jobs SET status = 'processing', nextRetryAt = NULL, leaseExpiresAt = ? WHERE queueType = 'ai_analysis'"
      )
      .run(new Date(Date.now() - 60000).toISOString());

    logQueue.stop();
    aiQueue.stop();
    storage.close();

    // Restart and recover
    storage = createStorageProvider(config);
    const analysisService = createAnalysisResultService({
      dynamoRepository: storage.dataRepository,
      config,
      logger: noopLogger
    });
    aiQueue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      runInvestigation: async (job) => {
        await analysisService.submitAnalysisResult(job.incident.incidentId, {
          incidentId: job.incident.incidentId,
          summary: 'Recovered after restart',
          probableRootCause: { statement: 'Upstream timeout', confidence: 'medium', reasoning: 'Recovered' },
          evidence: [{ eventId: 'evt-res-1', excerpt: 'Stripe webhook timeout' }],
          suggestedFixes: ['Add retry'],
          relatedServices: ['billing-worker'],
          limitations: [],
          model: 'qwen2.5-coder:3b',
          provider: 'ollama',
          idempotencyKey: job.idempotencyKey
        });
      },
      logger: noopLogger
    });

    const recovery = aiQueue.recoverExpiredLeases();
    assert.equal(recovery.requeued, 1);
    await aiQueue.drain();

    incidents = await storage.dataRepository.queryProjectIncidents('', { projectId: 'proj-resilient' });
    assert.equal(incidents[0].aiJobStatus, 'completed');

    aiQueue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});
