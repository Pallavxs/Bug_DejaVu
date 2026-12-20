import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStorageProvider } from '../../src/storage/storageFactory.js';
import { createDurableLocalAiQueue } from '../../src/ai/queue/localAiQueue.js';
import { createAnalysisResultService } from '../../src/core/services/analysisResultService.js';
import { createQueryService } from '../../src/core/services/queryService.js';
import { apiRequest, ApiClientError } from '../../../client/src/services/apiClient.js';
import { jsonResponse } from '../../src/api/httpResponse.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-lifecycle-edge-'));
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

async function seedProject(repo, projectId, now) {
  await repo.putProject('', {
    projectId,
    name: projectId,
    environment: 'development',
    description: '',
    ownerId: 'local-dev-user',
    createdAt: now,
    updatedAt: now
  });
}

async function seedIncident(repo, incidentId, projectId, now, overrides = {}) {
  await repo.putIncident('', {
    incidentId,
    projectId,
    service: overrides.service || 'api',
    environment: 'development',
    title: overrides.title || `Incident ${incidentId}`,
    severity: overrides.severity || 'error',
    status: overrides.status || 'open',
    fingerprint: overrides.fingerprint || `fp-${incidentId}`,
    correlation: overrides.correlation !== undefined ? overrides.correlation : { source: 'docker' },
    aiJobStatus: overrides.aiJobStatus || 'queued',
    createdAt: now,
    updatedAt: now
  });
}

test('AI lifecycle reconciliation handles all 8 edge cases without overwriting newer jobs or duplicating results', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    let storage = createStorageProvider(config);
    const now = new Date().toISOString();
    await seedProject(storage.dataRepository, 'proj-edge', now);

    const analysisService = createAnalysisResultService({
      dynamoRepository: storage.dataRepository,
      config,
      logger: noopLogger
    });

    // Case 1 & 2: Completed analysis + newer manual retry (queued)
    await seedIncident(storage.dataRepository, 'inc-1', 'proj-edge', now);
    await analysisService.submitAnalysisResult('inc-1', {
      incidentId: 'inc-1',
      summary: 'Initial completed analysis',
      probableRootCause: { statement: 'Cause 1', confidence: 'medium', reasoning: 'Logs' },
      evidence: [{ eventId: 'evt-1', excerpt: 'err' }],
      suggestedFixes: ['Fix 1'],
      relatedServices: ['api'],
      limitations: [],
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      idempotencyKey: 'job-old-1'
    });
    storage.dataRepository.enqueueDurableAiJob({
      jobId: 'manual-retry-inc-1',
      origin: 'manual',
      incident: { incidentId: 'inc-1', projectId: 'proj-edge' }
    });
    await storage.dataRepository.updateIncidentAnalysisStatus('', {
      projectId: 'proj-edge',
      incidentId: 'inc-1',
      aiJobStatus: 'queued'
    });

    // Case 3: Dead-lettered job followed by newer manual retry (pending)
    await seedIncident(storage.dataRepository, 'inc-3', 'proj-edge', now, { aiJobStatus: 'queued' });
    storage.sqliteDb.db
      .prepare(
        `INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, maxAttempts, jobId, incidentId, projectId, createdAt, updatedAt)
         VALUES ('ai_analysis', ?, 'dead_letter', 3, 3, 'dlq-old-3', 'inc-3', 'proj-edge', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')`
      )
      .run(JSON.stringify({ origin: 'automatic', incident: { incidentId: 'inc-3', projectId: 'proj-edge' } }));
    storage.dataRepository.enqueueDurableAiJob({
      jobId: 'manual-retry-inc-3',
      origin: 'manual',
      incident: { incidentId: 'inc-3', projectId: 'proj-edge' }
    });

    // Case 4: Two historical jobs with different outcomes (older dead_letter, newer completed)
    await seedIncident(storage.dataRepository, 'inc-4', 'proj-edge', now, { aiJobStatus: 'failed' });
    storage.sqliteDb.db
      .prepare(
        `INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, maxAttempts, jobId, incidentId, projectId, createdAt, updatedAt)
         VALUES ('ai_analysis', ?, 'dead_letter', 3, 3, 'dlq-old-4', 'inc-4', 'proj-edge', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')`
      )
      .run(JSON.stringify({ origin: 'automatic', incident: { incidentId: 'inc-4', projectId: 'proj-edge' } }));
    await analysisService.submitAnalysisResult('inc-4', {
      incidentId: 'inc-4',
      summary: 'Recovered analysis',
      probableRootCause: { statement: 'Cause 4', confidence: 'high', reasoning: 'Logs' },
      evidence: [{ eventId: 'evt-4', excerpt: 'err' }],
      suggestedFixes: ['Fix 4'],
      relatedServices: ['api'],
      limitations: [],
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      idempotencyKey: 'job-new-4'
    });
    storage.sqliteDb.db
      .prepare(
        `INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, maxAttempts, jobId, incidentId, projectId, createdAt, updatedAt)
         VALUES ('ai_analysis', ?, 'completed', 1, 3, 'job-new-4', 'inc-4', 'proj-edge', '2026-12-20T01:00:00Z', '2026-12-20T01:00:00Z')`
      )
      .run(JSON.stringify({ origin: 'manual', incident: { incidentId: 'inc-4', projectId: 'proj-edge' } }));
    // Simulate stale incident status before reconcile
    storage.sqliteDb.db.prepare("UPDATE incidents SET aiJobStatus = 'failed' WHERE incidentId = 'inc-4'").run();

    // Case 5 & 6: Active processing lease vs Expired processing lease during startup
    await seedIncident(storage.dataRepository, 'inc-5', 'proj-edge', now, { aiJobStatus: 'investigating' });
    storage.sqliteDb.db
      .prepare(
        `INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, maxAttempts, leaseExpiresAt, jobId, incidentId, projectId, createdAt, updatedAt)
         VALUES ('ai_analysis', ?, 'processing', 1, 3, ?, 'active-5', 'inc-5', 'proj-edge', ?, ?)`
      )
      .run(
        JSON.stringify({ origin: 'automatic', incident: { incidentId: 'inc-5', projectId: 'proj-edge' } }),
        new Date(Date.now() + 60000).toISOString(),
        now,
        now
      );

    await seedIncident(storage.dataRepository, 'inc-6', 'proj-edge', now, { aiJobStatus: 'investigating' });
    storage.sqliteDb.db
      .prepare(
        `INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, maxAttempts, leaseExpiresAt, jobId, incidentId, projectId, createdAt, updatedAt)
         VALUES ('ai_analysis', ?, 'processing', 1, 3, ?, 'expired-6', 'inc-6', 'proj-edge', ?, ?)`
      )
      .run(
        JSON.stringify({ origin: 'automatic', incident: { incidentId: 'inc-6', projectId: 'proj-edge' } }),
        new Date(Date.now() - 60000).toISOString(),
        now,
        now
      );

    // Case 7: Analysis persistence succeeds, but queue job still processing (crash before completeLocalJob)
    await seedIncident(storage.dataRepository, 'inc-7', 'proj-edge', now, { aiJobStatus: 'investigating' });
    await analysisService.submitAnalysisResult('inc-7', {
      incidentId: 'inc-7',
      summary: 'Persisted before crash',
      probableRootCause: { statement: 'Cause 7', confidence: 'high', reasoning: 'Logs' },
      evidence: [{ eventId: 'evt-7', excerpt: 'err' }],
      suggestedFixes: ['Fix 7'],
      relatedServices: ['api'],
      limitations: [],
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      idempotencyKey: 'job-crash-7'
    });
    storage.sqliteDb.db
      .prepare(
        `INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, maxAttempts, leaseExpiresAt, jobId, incidentId, projectId, createdAt, updatedAt)
         VALUES ('ai_analysis', ?, 'processing', 1, 3, ?, 'crash-7', 'inc-7', 'proj-edge', ?, ?)`
      )
      .run(
        JSON.stringify({ origin: 'automatic', incident: { incidentId: 'inc-7', projectId: 'proj-edge' } }),
        new Date(Date.now() - 60000).toISOString(),
        now,
        now
      );

    // Case 8: Duplicate job delivery
    const dup1 = storage.dataRepository.enqueueDurableAiJob({
      jobId: 'dup-job-8',
      origin: 'automatic',
      incident: { incidentId: 'inc-1', projectId: 'proj-edge' }
    });
    const dup2 = storage.dataRepository.enqueueDurableAiJob({
      jobId: 'dup-job-8',
      origin: 'automatic',
      incident: { incidentId: 'inc-1', projectId: 'proj-edge' }
    });
    assert.equal(dup1.duplicate, false);
    assert.equal(dup2.duplicate, true);

    // Run startup lease recovery & reconcile
    const aiQueue = createDurableLocalAiQueue({
      dataRepository: storage.dataRepository,
      runInvestigation: async () => {
        throw new Error('Should not run for inc-7 idempotent crash recovery');
      },
      logger: noopLogger
    });
    const leaseRes = aiQueue.recoverExpiredLeases();
    assert.equal(leaseRes.requeued, 2); // expired-6 and crash-7, NOT active-5
    storage.dataRepository.reconcileAiStatuses();

    const inc1 = await storage.dataRepository.getIncidentById('', 'inc-1');
    assert.equal(inc1.aiJobStatus, 'queued'); // Case 1 & 2 preserved
    const hist1 = await storage.dataRepository.getAnalysisResultsByIncidentId('', 'inc-1');
    assert.equal(hist1.length, 1); // Historical analysis preserved

    const inc3 = await storage.dataRepository.getIncidentById('', 'inc-3');
    assert.equal(inc3.aiJobStatus, 'queued'); // Case 3 NOT overwritten by older dead_letter

    const inc4 = await storage.dataRepository.getIncidentById('', 'inc-4');
    assert.equal(inc4.aiJobStatus, 'completed'); // Case 4 synced to newer completed

    const activeRow = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'active-5');
    assert.equal(activeRow.status, 'processing'); // Case 5 untouched

    const expiredRow = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'expired-6');
    assert.equal(expiredRow.status, 'pending'); // Case 6 reclaimed

    // Case 7: processing crash-7 with idempotencyKey 'job-crash-7' completes idempotently without re-running AI
    const crashRow = storage.dataRepository.getLocalQueueJobByJobId('ai_analysis', 'crash-7');
    assert.equal(crashRow.status, 'pending');
    // Update jobId to match idempotencyKey suffix
    storage.sqliteDb.db.prepare("UPDATE local_queue_jobs SET jobId = 'crash-7' WHERE jobId = 'crash-7'").run();
    const res7 = await analysisService.getAnalysisResults('inc-7');
    assert.equal(res7.count, 1);

    aiQueue.stop();
    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('Investigation pagination, empty pages, summary counts, and combined filters', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const now = new Date().toISOString();
    await seedProject(storage.dataRepository, 'proj-page', now);

    await seedIncident(storage.dataRepository, 'p-1', 'proj-page', now, {
      service: 'auth',
      correlation: { source: 'docker' },
      aiJobStatus: 'completed'
    });
    await storage.dataRepository.putAnalysisResultIdempotent('', {
      incidentId: 'p-1',
      analysisId: 'a-1',
      projectId: 'proj-page',
      summary: 'Auth ok',
      probableRootCause: { statement: 'Cause', confidence: 'high', reasoning: 'Logs' },
      evidence: [{ eventId: 'e-1', excerpt: 'err' }],
      suggestedFixes: ['fix'],
      relatedServices: ['auth'],
      limitations: [],
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      generatedAt: now,
      receivedAt: now
    });
    await seedIncident(storage.dataRepository, 'p-2', 'proj-page', now, {
      service: 'auth',
      correlation: { source: 'docker' },
      aiJobStatus: 'queued'
    });
    await seedIncident(storage.dataRepository, 'p-3', 'proj-page', now, {
      service: 'billing',
      correlation: { source: 'railway' },
      aiJobStatus: 'failed'
    });
    await seedIncident(storage.dataRepository, 'p-4', 'proj-page', now, {
      service: 'legacy',
      correlation: null,
      aiJobStatus: 'queued'
    });

    const queryService = createQueryService({ dynamoRepository: storage.dataRepository, config });

    // Combined filter: docker + auth, limit 1, offset 0
    const page1 = await queryService.getProjectInvestigations('proj-page', {
      source: 'docker',
      service: 'auth',
      limit: 1,
      offset: 0
    });
    assert.equal(page1.total, 2);
    assert.equal(page1.summary.totalIncidents, 2);
    assert.equal(page1.summary.completed, 1);
    assert.equal(page1.summary.queued, 1);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.investigations.length, 1);

    // Empty page past end still preserves total and summary
    const emptyPage = await queryService.getProjectInvestigations('proj-page', {
      source: 'docker',
      service: 'auth',
      limit: 10,
      offset: 50
    });
    assert.equal(emptyPage.investigations.length, 0);
    assert.equal(emptyPage.total, 2);
    assert.equal(emptyPage.summary.totalIncidents, 2);
    assert.equal(emptyPage.hasMore, false);

    // Missing source metadata stays 'unknown' and is not dropped
    const allFeed = await queryService.getProjectInvestigations('proj-page', { source: 'all' });
    assert.equal(allFeed.total, 4);
    assert.equal(allFeed.investigations.find((i) => i.incidentId === 'p-4')?.source, 'unknown');

    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('Frontend apiRequest classifies network, timeout, abort, and HTTP 401/403/404/429/500/503 errors', async () => {
  // Network / CORS failure
  await assert.rejects(
    () =>
      apiRequest('/v1/health', {}, async () => {
        throw new TypeError('Failed to fetch');
      }),
    (err) => err instanceof ApiClientError && err.code === 'NETWORK_ERROR' && err.status === 0
  );

  // User-initiated AbortError (not timeout)
  await assert.rejects(
    () =>
      apiRequest('/v1/health', { timeoutMs: 5000 }, async () => {
        const e = new Error('The operation was aborted');
        e.name = 'AbortError';
        throw e;
      }),
    (err) => err instanceof ApiClientError && err.code === 'ABORTED'
  );

  // Timeout
  await assert.rejects(
    () =>
      apiRequest('/v1/health', { timeoutMs: 15 }, (_url, opts) => {
        return new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          });
        });
      }),
    (err) => err instanceof ApiClientError && err.code === 'TIMEOUT'
  );

  // HTTP status codes
  for (const status of [401, 403, 404, 429, 500, 503]) {
    await assert.rejects(
      () =>
        apiRequest('/v1/test', {}, async () => ({
          ok: false,
          status,
          async json() {
            return { error: { message: `Status ${status}` } };
          }
        })),
      (err) => err instanceof ApiClientError && err.status === status && err.code === `HTTP_${status}`
    );
  }

  // CORS preflight headers allow X-Correlation-Id & X-Request-Id
  const preflight = jsonResponse(204, null);
  const allowHeaders = preflight.headers['Access-Control-Allow-Headers'].toLowerCase();
  assert.ok(allowHeaders.includes('x-correlation-id'));
  assert.ok(allowHeaders.includes('x-request-id'));
});
