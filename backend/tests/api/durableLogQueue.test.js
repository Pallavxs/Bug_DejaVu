import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createStorageProvider } from '../../src/storage/storageFactory.js';
import { createDurableLocalLogQueue } from '../../src/core/queues/localLogQueue.js';
import { createLogProcessor } from '../../src/core/processors/logProcessor.js';
import { buildIngestLogsHandler } from '../../src/handlers/ingestLogsHandler.js';
import { createSqsRepository } from '../../src/storage/aws/sqsRepository.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-durable-log-queue-'));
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
    // Windows may briefly hold SQLite WAL/SHM file handles after close
  }
}

function makeTestConfig(dbPath, evidenceDir) {
  return {
    storageProvider: 'sqlite',
    sqliteDbPath: dbPath,
    localEvidenceDir: evidenceDir,
    isProduction: false,
    useLocalMemoryFallback: false,
    serviceName: 'btm-test',
    logLevel: 'error',
    awsRegion: 'us-east-1',
    agentApiKey: 'test-agent-key',
    agentApiKeySecretArn: '',
    sqsLogQueueUrl: 'local-sqlite-queue',
    sqsAiQueueUrl: 'local-sqlite-ai-queue',
    dynamoLogsTable: 'logs',
    dynamoProcessedEventsTable: 'processed',
    dynamoIncidentsTable: 'incidents',
    s3EvidenceBucket: 'evidence',
    s3EvidenceThresholdBytes: 16384,
    incidentBurstWindowMs: 300000,
    incidentBurstThreshold: 3
  };
}

function makeNoopLogger() {
  return {
    debug() {},
    info() {},
    warn() {},
    error() {}
  };
}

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

function makeEvent(overrides = {}) {
  return {
    eventId: overrides.eventId || crypto.randomUUID(),
    projectId: overrides.projectId || 'default-project',
    source: overrides.source || 'docker',
    service: overrides.service || 'api-gateway',
    environment: overrides.environment || 'development',
    level: overrides.level || 'error',
    message: overrides.message || 'Database connection failed',
    timestamp: overrides.timestamp || new Date().toISOString(),
    agentId: overrides.agentId || 'agent-test-1',
    metadata: overrides.metadata || {}
  };
}

function makeIngestRequest(events, apiKey = 'test-agent-key') {
  return {
    headers: {
      'x-agent-key': apiKey,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ events })
  };
}

test('1. Successful SQLite batch persistence before HTTP 202 acknowledgement', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const logger = makeNoopLogger();

    const logProcessor = createLogProcessor({
      config,
      dynamoRepository: storage.dataRepository,
      s3Repository: storage.evidenceRepository,
      aiJobPublisher: { async publishAnalysisJob() { return { mode: 'sqlite', messageId: 'ai-job-1' }; } },
      logger
    });

    const durableLogQueue = createDurableLocalLogQueue({
      dataRepository: storage.dataRepository,
      logProcessor,
      ensureProject: (projectId) => ensureProject(storage.dataRepository, projectId),
      logger
    });

    const handler = buildIngestLogsHandler({
      config,
      logger,
      secretsProvider: { async getSecretString(_arn, fallback) { return fallback; } },
      sqsRepository: durableLogQueue.createSqsAdapter(),
      dynamoRepository: storage.dataRepository
    });

    const evt = makeEvent({ eventId: 'evt-persist-1', source: 'docker', projectId: 'proj-1' });
    const res = await handler(makeIngestRequest([evt]));

    assert.equal(res.statusCode, 202);
    const body = JSON.parse(res.body);
    assert.equal(body.accepted, 1);
    assert.equal(body.mode, 'sqlite');
    assert.equal(body.status, 'queued');
    assert.ok(body.messageId);
    assert.equal(body.messageIds.length, 1);

    const row = storage.sqliteDb.db
      .prepare('SELECT * FROM local_queue_jobs WHERE queueType = ? AND jobId = ?')
      .get('log_ingestion', body.messageId);

    assert.ok(row, 'Queue row must exist in SQLite before 202 response');
    assert.equal(row.status, 'pending');
    assert.equal(row.projectId, 'proj-1');
    assert.ok(row.correlationId);

    const storedPayload = JSON.parse(row.payloadJson);
    assert.equal(storedPayload.source, 'docker');
    assert.equal(storedPayload.projectId, 'proj-1');
    assert.equal(storedPayload.correlationId, row.correlationId);
    assert.equal(storedPayload.events.length, 1);
    assert.equal(storedPayload.events[0].eventId, 'evt-persist-1');

    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('2. Persistence failure before acknowledgement returns HTTP 500 instead of 202', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const logger = makeNoopLogger();

    const logProcessor = createLogProcessor({
      config,
      dynamoRepository: storage.dataRepository,
      s3Repository: storage.evidenceRepository,
      aiJobPublisher: { async publishAnalysisJob() { return { mode: 'sqlite', messageId: 'ai-job-1' }; } },
      logger
    });

    const durableLogQueue = createDurableLocalLogQueue({
      dataRepository: storage.dataRepository,
      logProcessor,
      ensureProject: (projectId) => ensureProject(storage.dataRepository, projectId),
      logger
    });

    const handler = buildIngestLogsHandler({
      config,
      logger,
      secretsProvider: { async getSecretString(_arn, fallback) { return fallback; } },
      sqsRepository: durableLogQueue.createSqsAdapter(),
      dynamoRepository: storage.dataRepository
    });

    // Simulate SQLite failure before ingest
    storage.close();

    const res = await handler(makeIngestRequest([makeEvent({ eventId: 'evt-fail-1' })]));
    assert.equal(res.statusCode, 500);
    const body = JSON.parse(res.body);
    assert.equal(body.error.code, 'INTERNAL_ERROR');
  } finally {
    cleanupTempDir(dir);
  }
});

test('3 & 4. Backend crash immediately after acknowledgement recovers and persists logs & incidents on restart', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const logger = makeNoopLogger();

    // Instance 1: ingest and "crash" (close without draining)
    let storage1 = createStorageProvider(config);
    let queue1 = createDurableLocalLogQueue({
      dataRepository: storage1.dataRepository,
      logProcessor: createLogProcessor({
        config,
        dynamoRepository: storage1.dataRepository,
        s3Repository: storage1.evidenceRepository,
        aiJobPublisher: { async publishAnalysisJob() { return { mode: 'sqlite', messageId: 'ai-job-1' }; } },
        logger
      }),
      ensureProject: (projectId) => ensureProject(storage1.dataRepository, projectId),
      logger
    });

    const handler = buildIngestLogsHandler({
      config,
      logger,
      secretsProvider: { async getSecretString(_arn, fallback) { return fallback; } },
      sqsRepository: queue1.createSqsAdapter(),
      dynamoRepository: storage1.dataRepository
    });

    const res = await handler(
      makeIngestRequest([
        makeEvent({
          eventId: 'evt-crash-1',
          projectId: 'proj-crash',
          level: 'fatal',
          message: 'FATAL: unhandled crash before drain'
        })
      ])
    );
    assert.equal(res.statusCode, 202);
    const jobId = JSON.parse(res.body).messageId;

    // Simulate immediate crash before drain
    queue1.stop();
    storage1.close();

    // Instance 2: restart on same SQLite DB
    const storage2 = createStorageProvider(config);
    const queue2 = createDurableLocalLogQueue({
      dataRepository: storage2.dataRepository,
      logProcessor: createLogProcessor({
        config,
        dynamoRepository: storage2.dataRepository,
        s3Repository: storage2.evidenceRepository,
        aiJobPublisher: { async publishAnalysisJob() { return { mode: 'sqlite', messageId: 'ai-job-1' }; } },
        logger
      }),
      ensureProject: (projectId) => ensureProject(storage2.dataRepository, projectId),
      logger
    });

    const pendingRow = storage2.sqliteDb.db
      .prepare('SELECT status FROM local_queue_jobs WHERE queueType = ? AND jobId = ?')
      .get('log_ingestion', jobId);
    assert.equal(pendingRow.status, 'pending');

    queue2.recoverExpiredLeases();
    await queue2.drain();

    const completedRow = storage2.sqliteDb.db
      .prepare('SELECT status FROM local_queue_jobs WHERE queueType = ? AND jobId = ?')
      .get('log_ingestion', jobId);
    assert.equal(completedRow.status, 'completed');

    const logsRes = await storage2.dataRepository.queryProjectLogsPaginated(config.dynamoLogsTable, {
      projectId: 'proj-crash'
    });
    assert.equal(logsRes.items.length, 1);
    assert.equal(logsRes.items[0].eventId, 'evt-crash-1');

    const incidentRows = storage2.sqliteDb.db
      .prepare('SELECT * FROM incidents WHERE projectId = ?')
      .all('proj-crash');
    assert.equal(incidentRows.length, 1);

    queue2.stop();
    storage2.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('5. Duplicate batch submission is idempotent at queue and event level', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const logger = makeNoopLogger();

    const logProcessor = createLogProcessor({
      config,
      dynamoRepository: storage.dataRepository,
      s3Repository: storage.evidenceRepository,
      aiJobPublisher: { async publishAnalysisJob() { return { mode: 'sqlite', messageId: 'ai-job-1' }; } },
      logger
    });

    const durableLogQueue = createDurableLocalLogQueue({
      dataRepository: storage.dataRepository,
      logProcessor,
      ensureProject: (projectId) => ensureProject(storage.dataRepository, projectId),
      logger
    });

    const evt = makeEvent({ eventId: 'evt-dup-1', projectId: 'proj-dup', source: 'railway' });
    const first = await durableLogQueue.enqueueBatch({ source: 'railway', projectId: 'proj-dup', events: [evt] });
    const second = await durableLogQueue.enqueueBatch({ source: 'railway', projectId: 'proj-dup', events: [evt] });

    assert.equal(first.mode, 'sqlite');
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal(second.messageId, first.messageId);

    const countRow = storage.sqliteDb.db
      .prepare("SELECT COUNT(*) AS cnt FROM local_queue_jobs WHERE queueType = 'log_ingestion'")
      .get();
    assert.equal(countRow.cnt, 1);

    await durableLogQueue.drain();
    const logsRes = await storage.dataRepository.queryProjectLogsPaginated(config.dynamoLogsTable, {
      projectId: 'proj-dup'
    });
    assert.equal(logsRes.items.length, 1);

    durableLogQueue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('6. Lease recovery requeues expired processing jobs while preserving active leases', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const logger = makeNoopLogger();

    const durableLogQueue = createDurableLocalLogQueue({
      dataRepository: storage.dataRepository,
      logProcessor: { async processSqsEvent() { return { batchItemFailures: [] }; } },
      logger
    });

    const expired = await durableLogQueue.enqueueBatch({
      source: 'docker',
      projectId: 'proj-lease',
      events: [makeEvent({ eventId: 'evt-expired-lease', projectId: 'proj-lease' })]
    });
    const active = await durableLogQueue.enqueueBatch({
      source: 'docker',
      projectId: 'proj-lease',
      events: [makeEvent({ eventId: 'evt-active-lease', projectId: 'proj-lease' })]
    });

    const pastIso = new Date(Date.now() - 60000).toISOString();
    const futureIso = new Date(Date.now() + 60000).toISOString();

    storage.sqliteDb.db
      .prepare("UPDATE local_queue_jobs SET status = 'processing', attempts = 1, leaseExpiresAt = ? WHERE jobId = ?")
      .run(pastIso, expired.messageId);
    storage.sqliteDb.db
      .prepare("UPDATE local_queue_jobs SET status = 'processing', attempts = 1, leaseExpiresAt = ? WHERE jobId = ?")
      .run(futureIso, active.messageId);

    const recovery = durableLogQueue.recoverExpiredLeases();
    assert.equal(recovery.requeued, 1);

    const expiredRow = storage.sqliteDb.db
      .prepare('SELECT status, leaseExpiresAt FROM local_queue_jobs WHERE jobId = ?')
      .get(expired.messageId);
    const activeRow = storage.sqliteDb.db
      .prepare('SELECT status, leaseExpiresAt FROM local_queue_jobs WHERE jobId = ?')
      .get(active.messageId);

    assert.equal(expiredRow.status, 'pending');
    assert.equal(expiredRow.leaseExpiresAt, null);
    assert.equal(activeRow.status, 'processing');
    assert.equal(activeRow.leaseExpiresAt, futureIso);

    durableLogQueue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('7. Retry and dead-letter handling moves exhausted jobs to dead_letter', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const logger = makeNoopLogger();

    const failingProcessor = {
      async processSqsEvent() {
        throw new Error('Simulated processor outage');
      }
    };

    const durableLogQueue = createDurableLocalLogQueue({
      dataRepository: storage.dataRepository,
      logProcessor: failingProcessor,
      logger,
      maxAttempts: 2,
      baseDelayMs: 1,
      maxDelayMs: 5,
      jitterMs: 0
    });

    const enqueued = await durableLogQueue.enqueueBatch({
      source: 'docker',
      projectId: 'proj-dlq',
      events: [makeEvent({ eventId: 'evt-dlq-1', projectId: 'proj-dlq' })]
    });

    // Attempt 1 -> should schedule retry (status='pending' with nextRetryAt)
    await durableLogQueue.processNextBatch();
    let row = storage.sqliteDb.db
      .prepare('SELECT status, attempts, nextRetryAt, lastError FROM local_queue_jobs WHERE jobId = ?')
      .get(enqueued.messageId);
    assert.equal(row.status, 'pending');
    assert.ok(row.nextRetryAt);
    assert.equal(row.attempts, 1);
    assert.match(row.lastError, /Simulated processor outage/);

    // Force nextRetryAt into the past so attempt 2 can be claimed immediately
    storage.sqliteDb.db
      .prepare('UPDATE local_queue_jobs SET nextRetryAt = ? WHERE jobId = ?')
      .run(new Date(Date.now() - 1000).toISOString(), enqueued.messageId);

    // Attempt 2 -> hits maxAttempts=2 -> dead_letter
    await durableLogQueue.processNextBatch();
    row = storage.sqliteDb.db
      .prepare('SELECT status, attempts FROM local_queue_jobs WHERE jobId = ?')
      .get(enqueued.messageId);
    assert.equal(row.status, 'dead_letter');
    assert.equal(row.attempts, 2);

    const health = durableLogQueue.getHealth();
    assert.equal(health.dead_letter, 1);

    durableLogQueue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('8. Concurrent consumers claim pending log_ingestion jobs disjointly', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeTestConfig(dbPath, evidenceDir);
    const storage1 = createStorageProvider(config);
    const storage2 = createStorageProvider(config);

    for (let i = 0; i < 6; i += 1) {
      storage1.dataRepository.enqueueDurableLogBatch({
        source: 'docker',
        projectId: 'proj-conc',
        events: [makeEvent({ eventId: `evt-conc-${i}`, projectId: 'proj-conc' })]
      });
    }

    const [claimed1, claimed2] = await Promise.all([
      Promise.resolve().then(() => storage1.dataRepository.claimPendingLocalJobs('log_ingestion', 3)),
      Promise.resolve().then(() => storage2.dataRepository.claimPendingLocalJobs('log_ingestion', 3))
    ]);

    const ids1 = new Set(claimed1.map((j) => j.id));
    const ids2 = new Set(claimed2.map((j) => j.id));
    assert.equal(ids1.size + ids2.size, 6);
    for (const id of ids1) {
      assert.equal(ids2.has(id), false, `Job ${id} must not be claimed by both consumers`);
    }

    storage1.close();
    storage2.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('9. Existing AWS SQS adapter behavior remains unchanged', async () => {
  const sentCommands = [];
  const mockSqsClient = {
    async send(command) {
      sentCommands.push(command);
      return { MessageId: 'aws-sqs-msg-123' };
    }
  };

  const sqsRepo = createSqsRepository({
    region: 'us-east-1',
    sqsClient: mockSqsClient
  });

  const result = await sqsRepo.sendMessage('https://sqs.us-east-1.amazonaws.com/123456789/btm-logs', {
    source: 'docker',
    events: [{ eventId: 'evt-aws-1' }]
  });

  assert.equal(result.mode, 'sqs');
  assert.equal(result.messageId, 'aws-sqs-msg-123');
  assert.equal(sentCommands.length, 1);
  assert.equal(sentCommands[0].input.QueueUrl, 'https://sqs.us-east-1.amazonaws.com/123456789/btm-logs');
});
