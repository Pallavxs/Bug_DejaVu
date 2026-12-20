import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationError } from '../../src/shared/index.js';
import { createStorageProvider } from '../../src/storage/index.js';
import { createDurableLocalAiQueue } from '../../src/ai/queue/localAiQueue.js';

function makeTempDb(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `btm-aiq-${label}-`));
  return {
    dir,
    dbPath: path.join(dir, 'btm.db'),
    evidenceDir: path.join(dir, 'evidence')
  };
}

function createMemoryLogger() {
  const entries = [];
  const push = (level, message, context = {}) => entries.push({ level, message, ...context });
  return {
    entries,
    debug: (m, c) => push('debug', m, c),
    info: (m, c) => push('info', m, c),
    warn: (m, c) => push('warn', m, c),
    error: (m, c) => push('error', m, c)
  };
}

async function seedProjectAndIncident(repo, incidentId = 'inc-q1') {
  const now = new Date().toISOString();
  const existing = await repo.getProjectById('', 'proj-q1');
  if (!existing) {
    await repo.putProject('', {
      projectId: 'proj-q1',
      name: 'Queue Test Project',
      environment: 'test',
      createdAt: now,
      updatedAt: now
    });
  }
  await repo.putIncident('', {
    incidentId,
    projectId: 'proj-q1',
    service: 'api',
    title: 'DB error',
    severity: 'error',
    status: 'open',
    fingerprint: `fp-${incidentId}`,
    occurrenceCount: 1,
    firstSeenAt: now,
    lastSeenAt: now,
    relatedEventIds: ['evt-1'],
    burstTimestamps: [now],
    createdAt: now,
    updatedAt: now
  });
}

describe('Durable SQLite Local AI Queue', () => {
  it('1 & 2 & 3 & 4 & 12. enqueues, atomically claims, prevents duplicate claims, completes, and propagates correlationId', async () => {
    const { dir, dbPath, evidenceDir } = makeTempDb('basic');
    const logger = createMemoryLogger();
    const storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });

    try {
      await seedProjectAndIncident(storage.dataRepository);
      let runs = 0;
      const queue = createDurableLocalAiQueue({
        dataRepository: storage.dataRepository,
        runInvestigation: async (job) => {
          runs += 1;
          assert.equal(job.correlationId, 'CORR-Q1');
          assert.equal(job.jobId, 'job-q1');
        },
        logger
      });

      const enq = queue.enqueue({
        jobId: 'job-q1',
        correlationId: 'CORR-Q1',
        incident: { incidentId: 'inc-q1', projectId: 'proj-q1', service: 'api' }
      });
      assert.equal(enq.duplicate, false);

      // Duplicate enqueue is prevented idempotently
      const dupEnq = queue.enqueue({
        jobId: 'job-q1',
        correlationId: 'CORR-Q1',
        incident: { incidentId: 'inc-q1', projectId: 'proj-q1', service: 'api' }
      });
      assert.equal(dupEnq.duplicate, true);

      const stored = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'job-q1');
      assert.equal(stored.status, 'pending');
      assert.equal(stored.correlationId, 'CORR-Q1');

      // Atomic claim prevents a second consumer from claiming the same job
      const claimedA = storage.dataRepository.claimPendingLocalJobs('ai_analysis', 1, { leaseMs: 60000 });
      const claimedB = storage.dataRepository.claimPendingLocalJobs('ai_analysis', 1, { leaseMs: 60000 });
      assert.equal(claimedA.length, 1);
      assert.equal(claimedB.length, 0);

      // Reset to pending to run full processNext lifecycle
      storage.sqliteDb.db.prepare("UPDATE local_queue_jobs SET status = 'pending', attempts = 0, leaseExpiresAt = NULL WHERE id = ?").run(stored.id);
      const res = await queue.processNext();
      assert.equal(res.processed, true);
      assert.equal(res.status, 'completed');
      assert.equal(runs, 1);

      const health = queue.getHealth();
      assert.equal(health.completed, 1);
      assert.equal(health.pending, 0);

      const events = logger.entries.map((e) => e.event);
      assert.ok(events.includes('ai.queue.persisted'));
      assert.ok(events.includes('ai.queue.claim_conflict'));
      assert.ok(events.includes('ai.queue.claimed'));
      assert.ok(events.includes('ai.queue.completed'));
      assert.ok(logger.entries.filter((e) => e.event).every((e) => e.correlationId === 'CORR-Q1'));
    } finally {
      storage.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('5 & 6. retries transient failures with backoff and dead-letters exhausted or non-retryable jobs', async () => {
    const { dir, dbPath, evidenceDir } = makeTempDb('retry-dlq');
    const logger = createMemoryLogger();
    const storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });

    try {
      await seedProjectAndIncident(storage.dataRepository, 'inc-r1');
      await seedProjectAndIncident(storage.dataRepository, 'inc-r2');

      const queue = createDurableLocalAiQueue({
        dataRepository: storage.dataRepository,
        runInvestigation: async (job) => {
          if (job.incident.incidentId === 'inc-r2') {
            throw new AuthenticationError('Invalid API key Bearer secret-123');
          }
          throw new Error('Ollama timeout');
        },
        maxAttempts: 2,
        baseDelayMs: 10,
        jitterMs: 0,
        logger
      });

      queue.enqueue({ jobId: 'job-r1', correlationId: 'CORR-R1', incident: { incidentId: 'inc-r1', projectId: 'proj-q1' } });
      const first = await queue.processNext();
      assert.equal(first.status, 'pending');

      // Force nextRetryAt into the past to execute attempt 2 -> dead_letter
      storage.sqliteDb.db.prepare("UPDATE local_queue_jobs SET nextRetryAt = '2020-01-01T00:00:00.000Z' WHERE jobId = 'job-r1'").run();
      const second = await queue.processNext();
      assert.equal(second.status, 'dead_letter');

      // Non-retryable auth error dead-letters immediately without retry and sanitizes secret
      queue.enqueue({ jobId: 'job-r2', correlationId: 'CORR-R2', incident: { incidentId: 'inc-r2', projectId: 'proj-q1' } });
      const authRes = await queue.processNext();
      assert.equal(authRes.status, 'dead_letter');

      const r2Row = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'job-r2');
      assert.ok(!r2Row.lastError.includes('secret-123'));
      assert.ok(r2Row.lastError.includes('[REDACTED]'));

      const events = logger.entries.map((e) => e.event);
      assert.ok(events.includes('ai.queue.retry_scheduled'));
      assert.ok(events.includes('ai.queue.dead_lettered'));
    } finally {
      storage.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('7 & 8 & 9. recovers expired leases across SQLite restart while preserving valid active leases', async () => {
    const { dir, dbPath, evidenceDir } = makeTempDb('restart-lease');
    const logger = createMemoryLogger();

    let storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });
    try {
      await seedProjectAndIncident(storage.dataRepository, 'inc-exp');
      await seedProjectAndIncident(storage.dataRepository, 'inc-act');

      const queue1 = createDurableLocalAiQueue({ dataRepository: storage.dataRepository, runInvestigation: async () => {}, logger });
      queue1.enqueue({ jobId: 'job-exp', correlationId: 'CORR-EXP', incident: { incidentId: 'inc-exp', projectId: 'proj-q1' } });
      queue1.enqueue({ jobId: 'job-act', correlationId: 'CORR-ACT', incident: { incidentId: 'inc-act', projectId: 'proj-q1' } });

      // Simulate expired lease on job-exp and active future lease on job-act
      storage.sqliteDb.db
        .prepare("UPDATE local_queue_jobs SET status = 'processing', attempts = 1, leaseExpiresAt = '2020-01-01T00:00:00.000Z' WHERE jobId = 'job-exp'")
        .run();
      storage.sqliteDb.db
        .prepare("UPDATE local_queue_jobs SET status = 'processing', attempts = 1, leaseExpiresAt = '2099-01-01T00:00:00.000Z' WHERE jobId = 'job-act'")
        .run();
    } finally {
      storage.close();
    }

    // Restart: reopen same SQLite DB
    storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });
    try {
      let ranJobs = [];
      const queue2 = createDurableLocalAiQueue({
        dataRepository: storage.dataRepository,
        runInvestigation: async (job) => {
          ranJobs.push(job.jobId);
        },
        logger
      });

      const rec = queue2.recoverExpiredLeases();
      assert.equal(rec.requeued, 1);

      const actJob = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'job-act');
      assert.equal(actJob.status, 'processing'); // Valid active lease preserved

      await queue2.drain();
      assert.deepEqual(ranJobs, ['job-exp']);
      assert.ok(logger.entries.some((e) => e.event === 'ai.queue.recovered' && e.correlationId === 'CORR-EXP'));
    } finally {
      storage.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('10 & 11. handles crash after analysis persistence without re-running AI or duplicating results', async () => {
    const { dir, dbPath, evidenceDir } = makeTempDb('crash-idempotent');
    const logger = createMemoryLogger();
    const storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });

    try {
      await seedProjectAndIncident(storage.dataRepository, 'inc-idem');

      // Simulate analysis already persisted before process crashed prior to completeLocalJob
      await storage.dataRepository.putAnalysisResultIdempotent('', {
        incidentId: 'inc-idem',
        analysisId: 'job-job-idem',
        projectId: 'proj-q1',
        summary: 'Already persisted',
        probableRootCause: { statement: 'Pool full', confidence: 'high', reasoning: 'Logs' },
        evidence: [{ eventId: 'evt-1', excerpt: 'err' }],
        suggestedFixes: ['Increase pool'],
        relatedServices: ['api'],
        limitations: ['None'],
        hypotheses: [],
        model: 'qwen2.5-coder:3b',
        provider: 'ollama',
        generatedAt: new Date().toISOString(),
        receivedAt: new Date().toISOString()
      });

      let aiCalled = 0;
      const queue = createDurableLocalAiQueue({
        dataRepository: storage.dataRepository,
        runInvestigation: async () => {
          aiCalled += 1;
        },
        logger
      });

      queue.enqueue({ jobId: 'job-idem', correlationId: 'CORR-IDEM', incident: { incidentId: 'inc-idem', projectId: 'proj-q1' } });
      const res = await queue.processNext();
      assert.equal(res.processed, true);
      assert.equal(res.idempotent, true);
      assert.equal(aiCalled, 0);

      const results = await storage.dataRepository.getAnalysisResultsByIncidentId('', 'inc-idem');
      assert.equal(results.length, 1);
    } finally {
      storage.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
});
