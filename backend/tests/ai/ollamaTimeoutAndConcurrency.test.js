import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadAiWorkerConfig } from '../../src/config/env.js';
import { OllamaProvider } from '../../src/ai/providers/ollamaProvider.js';
import { createDurableLocalAiQueue } from '../../src/ai/queue/localAiQueue.js';
import { createStorageProvider } from '../../src/storage/storageFactory.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-ollama-timeout-'));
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

test('1. AI worker config defaults to 60s timeout, 90s+ lease, concurrency=1, and supports 90s override', () => {
  const defaults = loadAiWorkerConfig({});
  assert.equal(defaults.requestTimeoutMs, 60000);
  assert.equal(defaults.aiQueueLeaseMs, 90000);
  assert.equal(defaults.aiWorkerConcurrency, 1);

  const ninetySec = loadAiWorkerConfig({ OLLAMA_TIMEOUT_MS: '90000' });
  assert.equal(ninetySec.requestTimeoutMs, 90000);
  assert.equal(ninetySec.aiQueueLeaseMs, 120000);

  const defaultProvider = new OllamaProvider();
  assert.equal(defaultProvider.requestTimeoutMs, 60000);
});

test('2 & 4. Lease heartbeat extends active lease during long inference and blocks duplicate claim', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const storage = createStorageProvider(makeConfig(dbPath, evidenceDir));
    const now = new Date().toISOString();
    await storage.dataRepository.putProject('', {
      projectId: 'p1',
      name: 'P1',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });
    await storage.dataRepository.putIncident('', {
      incidentId: 'inc-long',
      projectId: 'p1',
      service: 'api',
      environment: 'development',
      title: 'Long inference',
      severity: 'error',
      status: 'open',
      fingerprint: 'fp-long',
      correlation: { source: 'docker' },
      aiJobStatus: 'queued',
      createdAt: now,
      updatedAt: now
    });

    storage.dataRepository.enqueueDurableAiJob({
      jobId: 'job-long-1',
      origin: 'automatic',
      incident: { incidentId: 'inc-long', projectId: 'p1' }
    });

    let recoveredDuringRun = -1;
    let duplicateClaimedDuringRun = -1;
    let initialLease = null;
    let finalLease = null;

    const queue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      leaseMs: 120,
      leaseHeartbeatMs: 30,
      concurrency: 1,
      runInvestigation: async () => {
        const rowStart = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'job-long-1');
        initialLease = rowStart.leaseExpiresAt;
        // Wait longer than initial 120ms lease while heartbeat extends every 30ms
        await new Promise((r) => setTimeout(r, 170));
        const rowEnd = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'job-long-1');
        finalLease = rowEnd.leaseExpiresAt;
        recoveredDuringRun = queue.recoverExpiredLeases().requeued;
        duplicateClaimedDuringRun = storage.dataRepository.claimPendingLocalJobs('ai_analysis', 1).length;
      },
      logger: noopLogger
    });

    await queue.drain();

    assert.ok(finalLease > initialLease, 'Lease must be extended during long inference');
    assert.equal(recoveredDuringRun, 0, 'Active extended lease must not be reclaimed');
    assert.equal(duplicateClaimedDuringRun, 0, 'Active job must not be claimed twice');

    queue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('3. Ollama timeout throws AI_TIMEOUT and triggers bounded retry in localAiQueue', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const storage = createStorageProvider(makeConfig(dbPath, evidenceDir));
    const now = new Date().toISOString();
    await storage.dataRepository.putProject('', {
      projectId: 'p1',
      name: 'P1',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });
    await storage.dataRepository.putIncident('', {
      incidentId: 'inc-to',
      projectId: 'p1',
      service: 'api',
      environment: 'development',
      title: 'Timeout test',
      severity: 'error',
      status: 'open',
      fingerprint: 'fp-to',
      correlation: { source: 'docker' },
      aiJobStatus: 'queued',
      createdAt: now,
      updatedAt: now
    });

    const slowProvider = new OllamaProvider({
      requestTimeoutMs: 25,
      maxRetries: 0,
      fetchImpl: (_url, opts) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    });

    await assert.rejects(
      () => slowProvider.generateWithMeta('test prompt'),
      (err) => err.code === 'AI_TIMEOUT' && err.isTimeout === true && err.retryable === true
    );

    storage.dataRepository.enqueueDurableAiJob({
      jobId: 'job-timeout-1',
      origin: 'automatic',
      incident: { incidentId: 'inc-to', projectId: 'p1' }
    });

    const queue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      maxAttempts: 2,
      baseDelayMs: 10,
      maxDelayMs: 20,
      jitterMs: 0,
      runInvestigation: async () => {
        await slowProvider.generateWithMeta('test prompt');
      },
      logger: noopLogger
    });

    const outcome = await queue.processNext();
    assert.equal(outcome.processed, true);
    assert.equal(outcome.status, 'pending'); // Scheduled for retry

    const jobRow = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'job-timeout-1');
    assert.equal(jobRow.attempts, 1);
    assert.ok(jobRow.nextRetryAt);

    queue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('5. Default concurrency=1 processes queued Ollama investigations strictly sequentially', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const storage = createStorageProvider(makeConfig(dbPath, evidenceDir));
    const now = new Date().toISOString();
    await storage.dataRepository.putProject('', {
      projectId: 'p1',
      name: 'P1',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });

    for (const id of ['inc-seq-1', 'inc-seq-2']) {
      await storage.dataRepository.putIncident('', {
        incidentId: id,
        projectId: 'p1',
        service: 'api',
        environment: 'development',
        title: `Seq ${id}`,
        severity: 'error',
        status: 'open',
        fingerprint: `fp-${id}`,
        correlation: { source: 'docker' },
        aiJobStatus: 'queued',
        createdAt: now,
        updatedAt: now
      });
      storage.dataRepository.enqueueDurableAiJob({
        jobId: `job-${id}`,
        origin: 'automatic',
        incident: { incidentId: id, projectId: 'p1' }
      });
    }

    let inFlight = 0;
    let maxInFlight = 0;
    const processedOrder = [];

    const queue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      runInvestigation: async (job) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 30));
        processedOrder.push(job.incident.incidentId);
        inFlight -= 1;
      },
      logger: noopLogger
    });

    await queue.drain();
    assert.equal(maxInFlight, 1);
    assert.equal(processedOrder.length, 2);

    queue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('6. Manual investigation endpoint handles OPTIONS preflight, POST enqueue, and duplicate guard', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  const storage = createStorageProvider(makeConfig(dbPath, evidenceDir));
  const now = new Date().toISOString();
  await storage.dataRepository.putProject('', {
    projectId: 'default-project',
    name: 'Default Project',
    environment: 'development',
    description: '',
    ownerId: 'local-dev-user',
    createdAt: now,
    updatedAt: now
  });
  await storage.dataRepository.putIncident('', {
    incidentId: 'inc-manual-1',
    projectId: 'default-project',
    service: 'api',
    environment: 'development',
    title: 'Manual test',
    severity: 'error',
    status: 'open',
    fingerprint: 'fp-m1',
    correlation: { source: 'docker' },
    aiJobStatus: 'completed',
    createdAt: now,
    updatedAt: now
  });
  storage.close();

  const port = 4096;
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['src/entrypoints/apiServer.js'], {
    cwd: path.resolve(process.cwd()),
    env: {
      ...process.env,
      PORT: String(port),
      SQLITE_DB_PATH: dbPath,
      LOCAL_EVIDENCE_DIR: evidenceDir,
      ENABLE_LOCAL_AI_WORKER: 'false',
      OLLAMA_ENABLED: 'true',
      LOG_LEVEL: 'error'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let healthy = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const r = await fetch(`${base}/v1/health`);
        if (r.ok) {
          healthy = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(healthy, true);

    const optRes = await fetch(`${base}/v1/incidents/inc-manual-1/analyze`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-correlation-id'
      }
    });
    assert.equal(optRes.status, 204);
    assert.ok(
      optRes.headers.get('access-control-allow-headers').toLowerCase().includes('x-correlation-id')
    );

    const post1 = await fetch(`${base}/v1/incidents/inc-manual-1/analyze`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
        'X-Correlation-Id': 'corr-manual-1'
      }
    });
    assert.equal(post1.status, 202);
    const body1 = await post1.json();
    assert.equal(body1.status, 'queued');
    assert.equal(body1.duplicate, false);
    assert.ok(body1.jobId);

    const post2 = await fetch(`${base}/v1/incidents/inc-manual-1/analyze`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
        'X-Correlation-Id': 'corr-manual-2'
      }
    });
    assert.equal(post2.status, 202);
    const body2 = await post2.json();
    assert.equal(body2.duplicate, true);
    assert.equal(body2.jobId, body1.jobId);
  } finally {
    server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
    cleanupTempDir(dir);
  }
});
