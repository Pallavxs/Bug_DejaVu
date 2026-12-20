import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSqliteDatabase } from '../../src/storage/sqlite/database.js';
import { runSqliteMigrations } from '../../src/storage/sqlite/migrations/runner.js';
import { migration001Initial } from '../../src/storage/sqlite/migrations/001_initial.js';
import { migration002RetentionAndLeases } from '../../src/storage/sqlite/migrations/002_retention_and_leases.js';
import { migration003SourceIndexes } from '../../src/storage/sqlite/migrations/003_source_indexes.js';
import { migration004AiDurableQueue } from '../../src/storage/sqlite/migrations/004_ai_durable_queue.js';
import { createStorageProvider } from '../../src/storage/storageFactory.js';
import { createDurableLocalAiQueue } from '../../src/ai/queue/localAiQueue.js';
import { createAnalysisResultService } from '../../src/core/services/analysisResultService.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-post-opt-'));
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

test('Migration 005 upgrades v4 DB safely, preserves records, is idempotent, and rolls back failed migrations', () => {
  const { dir, dbPath } = createTempPaths();
  try {
    const sqliteDb = openSqliteDatabase(dbPath);
    const v4Only = [
      migration001Initial,
      migration002RetentionAndLeases,
      migration003SourceIndexes,
      migration004AiDurableQueue
    ];
    const r4 = runSqliteMigrations(sqliteDb, v4Only);
    assert.equal(r4.currentVersion, 4);

    // Seed existing data at v4
    const now = new Date().toISOString();
    sqliteDb.db
      .prepare(
        "INSERT INTO projects (projectId, name, environment, createdAt, updatedAt) VALUES ('p1', 'P1', 'development', ?, ?)"
      )
      .run(now, now);
    sqliteDb.db
      .prepare(
        "INSERT INTO incidents (incidentId, projectId, service, environment, title, severity, status, firstSeenAt, lastSeenAt, createdAt, updatedAt) VALUES ('i1', 'p1', 'api', 'development', 'Err', 'error', 'open', ?, ?, ?, ?)"
      )
      .run(now, now, now, now);

    // Upgrade to v5 using default MIGRATIONS
    const r5 = runSqliteMigrations(sqliteDb);
    assert.equal(r5.currentVersion, 5);
    assert.deepEqual(r5.newlyApplied, [5]);

    // Idempotent repeat
    const rRepeat = runSqliteMigrations(sqliteDb);
    assert.equal(rRepeat.currentVersion, 5);
    assert.deepEqual(rRepeat.newlyApplied, []);

    // Verify indexes exist
    const indexes = sqliteDb.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_analysis_incident_received', 'idx_local_queue_incident_latest')")
      .all()
      .map((r) => r.name);
    assert.equal(indexes.length, 2);

    // Existing records preserved
    const incCount = sqliteDb.db.prepare('SELECT COUNT(*) AS cnt FROM incidents').get().cnt;
    assert.equal(incCount, 1);

    // Failed migration v6 rolls back cleanly
    assert.throws(() =>
      runSqliteMigrations(sqliteDb, [
        ...v4Only,
        {
          version: 6,
          name: '006_bad_test',
          up(db) {
            db.exec('CREATE TABLE temp_should_rollback (id INTEGER PRIMARY KEY);');
            throw new Error('Simulated migration failure');
          }
        }
      ])
    );
    const maxVer = sqliteDb.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v;
    assert.equal(maxVer, 5);
    const rolledBackTbl = sqliteDb.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'temp_should_rollback'")
      .get();
    assert.equal(rolledBackTbl, undefined);

    sqliteDb.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('Concurrent retry/claim and crash-after-persistence idempotency with exact jobId key', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    const storage1 = createStorageProvider(config);
    const storage2 = createStorageProvider(config);
    const now = new Date().toISOString();

    await storage1.dataRepository.putProject('', {
      projectId: 'proj-conc',
      name: 'Conc',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });
    await storage1.dataRepository.putIncident('', {
      incidentId: 'inc-conc',
      projectId: 'proj-conc',
      service: 'api',
      environment: 'development',
      title: 'Conc error',
      severity: 'error',
      status: 'open',
      fingerprint: 'fp-c',
      correlation: { source: 'docker' },
      aiJobStatus: 'queued',
      createdAt: now,
      updatedAt: now
    });

    // Simultaneous duplicate retry submissions with same jobId
    const [e1, e2] = await Promise.all([
      Promise.resolve().then(() =>
        storage1.dataRepository.enqueueDurableAiJob({
          jobId: 'retry-same-id',
          origin: 'manual',
          incident: { incidentId: 'inc-conc', projectId: 'proj-conc' }
        })
      ),
      Promise.resolve().then(() =>
        storage2.dataRepository.enqueueDurableAiJob({
          jobId: 'retry-same-id',
          origin: 'manual',
          incident: { incidentId: 'inc-conc', projectId: 'proj-conc' }
        })
      )
    ]);
    assert.equal([e1.duplicate, e2.duplicate].filter((d) => !d).length, 1);

    // Concurrent claim by two workers -> only one claims the job
    const [c1, c2] = await Promise.all([
      Promise.resolve().then(() => storage1.dataRepository.claimPendingLocalJobs('ai_analysis', 1)),
      Promise.resolve().then(() => storage2.dataRepository.claimPendingLocalJobs('ai_analysis', 1))
    ]);
    assert.equal(c1.length + c2.length, 1);

    // Crash after analysis persistence (analysisId = 'job-retry-same-id') before completeLocalJob
    const analysisService = createAnalysisResultService({
      dynamoRepository: storage1.dataRepository,
      config,
      logger: noopLogger
    });
    await analysisService.submitAnalysisResult('inc-conc', {
      incidentId: 'inc-conc',
      summary: 'Persisted before crash',
      probableRootCause: { statement: 'Cause', confidence: 'high', reasoning: 'Logs' },
      evidence: [{ eventId: 'evt-1', excerpt: 'err' }],
      suggestedFixes: ['Fix'],
      relatedServices: ['api'],
      limitations: [],
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      idempotencyKey: 'job-retry-same-id'
    });

    // Expire lease to simulate restart recovery
    storage1.sqliteDb.db
      .prepare("UPDATE local_queue_jobs SET leaseExpiresAt = ? WHERE jobId = 'retry-same-id'")
      .run(new Date(Date.now() - 60000).toISOString());

    let runCalls = 0;
    const aiQueue = createDurableLocalAiQueue({
      dataRepository: storage1.dataRepository,
      runInvestigation: async () => {
        runCalls += 1;
      },
      logger: noopLogger
    });
    aiQueue.recoverExpiredLeases();
    const res = await aiQueue.processNext();
    assert.equal(res.processed, true);
    assert.equal(res.idempotent, true);
    assert.equal(runCalls, 0);

    const jobRow = storage1.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'retry-same-id');
    assert.equal(jobRow.status, 'completed');

    aiQueue.stop();
    storage1.close();
    storage2.close();
  } finally {
    cleanupTempDir(dir);
  }
});
