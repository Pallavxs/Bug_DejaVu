import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStorageProvider } from '../../src/storage/storageFactory.js';
import { createQueryService } from '../../src/core/services/queryService.js';
import { computeAgentHealth } from '../../src/shared/index.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-dash-consistency-'));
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
    // Ignore Windows handle release delay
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

test('Overview metrics return authoritative full-DB counts and distinguish fatal from error', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const now = new Date().toISOString();

    await storage.dataRepository.putProject('', {
      projectId: 'proj-ov',
      name: 'Overview Proj',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });

    // Insert 60 incidents (exceeding 50-item UI page limit): 5 fatal, 55 error; 10 resolved, 50 open
    for (let i = 0; i < 60; i += 1) {
      await storage.dataRepository.putIncident('', {
        incidentId: `inc-${i}`,
        projectId: 'proj-ov',
        service: i % 2 === 0 ? 'api' : 'worker',
        environment: 'development',
        title: `Incident ${i}`,
        severity: i < 5 ? 'fatal' : 'error',
        status: i < 10 ? 'resolved' : 'open',
        fingerprint: `fp-${i}`,
        occurrenceCount: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        relatedEventIds: [],
        aiJobStatus: 'queued',
        createdAt: now,
        updatedAt: now
      });
    }

    // Insert Docker & Railway logs
    for (let i = 0; i < 4; i += 1) {
      await storage.dataRepository.putLog('', {
        eventId: `log-d-${i}`,
        projectId: 'proj-ov',
        source: 'DOCKER',
        service: 'api',
        environment: 'development',
        level: 'info',
        message: 'Docker ok',
        timestamp: now,
        agentId: 'agent-1',
        metadata: {}
      });
    }
    await storage.dataRepository.putLog('', {
      eventId: 'log-r-1',
      projectId: 'proj-ov',
      source: 'Railway',
      service: 'worker',
      environment: 'development',
      level: 'info',
      message: 'Railway ok',
      timestamp: now,
      agentId: 'agent-1',
      metadata: {}
    });

    const queryService = createQueryService({ dynamoRepository: storage.dataRepository, config });
    const overview = await queryService.getProjectOverview('proj-ov');

    assert.equal(overview.totalIncidents, 60);
    assert.equal(overview.activeIncidents, 50);
    assert.equal(overview.resolvedIncidents, 10);
    assert.equal(overview.criticalIncidents, 5);
    assert.equal(overview.errorIncidents, 55);
    assert.equal(overview.totalLogs, 5);
    assert.equal(overview.countsBySource.docker, 4);
    assert.equal(overview.countsBySource.railway, 1);

    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('Heartbeat health calculation classifies connected, degraded, disconnected, and unknown', () => {
  const nowMs = Date.now();
  const freshIso = new Date(nowMs - 5000).toISOString();
  const staleIso = new Date(nowMs - 120000).toISOString();

  assert.equal(computeAgentHealth(null, { nowMs }).state, 'unknown');

  const disconnected = computeAgentHealth(
    {
      status: 'healthy',
      updatedAt: staleIso,
      connectorHealth: { docker: { connected: true } }
    },
    { nowMs }
  );
  assert.equal(disconnected.state, 'disconnected');
  assert.equal(disconnected.stale, true);
  assert.equal(disconnected.connectors.docker.connected, false);

  const degraded = computeAgentHealth(
    {
      status: 'healthy',
      updatedAt: freshIso,
      connectorHealth: {
        docker: { connected: true },
        railway: { connected: false, lastError: 'HTTP 401' }
      }
    },
    { nowMs }
  );
  assert.equal(degraded.state, 'degraded');
  assert.equal(degraded.connectors.docker.connected, true);
  assert.equal(degraded.connectors.railway.connected, false);
  assert.equal(degraded.connectors.railway.reason, 'HTTP 401');

  const connected = computeAgentHealth(
    {
      status: 'healthy',
      updatedAt: freshIso,
      connectorHealth: {
        docker: { connected: true },
        railway: { connected: true }
      }
    },
    { nowMs }
  );
  assert.equal(connected.state, 'connected');
});

test('Investigations filtering supports All, Docker, Railway, missing source, and reconciles AI statuses', async () => {
  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const now = new Date().toISOString();

    await storage.dataRepository.putProject('', {
      projectId: 'proj-inv',
      name: 'Inv Proj',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });

    await storage.dataRepository.putIncident('', {
      incidentId: 'inc-docker',
      projectId: 'proj-inv',
      service: 'api',
      environment: 'development',
      title: 'Docker error',
      severity: 'error',
      status: 'open',
      fingerprint: 'fp-d',
      correlation: { source: 'docker' },
      aiJobStatus: 'completed', // Marked completed WITHOUT analysis_results!
      createdAt: now,
      updatedAt: now
    });

    await storage.dataRepository.putIncident('', {
      incidentId: 'inc-railway',
      projectId: 'proj-inv',
      service: 'worker',
      environment: 'production',
      title: 'Railway error',
      severity: 'fatal',
      status: 'open',
      fingerprint: 'fp-r',
      correlation: { source: 'railway' },
      aiJobStatus: 'queued',
      createdAt: now,
      updatedAt: now
    });

    await storage.dataRepository.putIncident('', {
      incidentId: 'inc-unknown',
      projectId: 'proj-inv',
      service: 'legacy',
      environment: 'development',
      title: 'Legacy error without source',
      severity: 'error',
      status: 'open',
      fingerprint: 'fp-u',
      correlation: null,
      aiJobStatus: 'queued',
      createdAt: now,
      updatedAt: now
    });

    // Reconcile should reset inc-docker from 'completed' to 'pending' because no analysis_results row exists
    const rec = storage.dataRepository.reconcileAiStatuses();
    assert.equal(rec.resetMissingAnalysis, 1);

    const queryService = createQueryService({ dynamoRepository: storage.dataRepository, config });
    const allFeed = await queryService.getProjectInvestigations('proj-inv', { source: 'all' });
    assert.equal(allFeed.total, 3);
    assert.equal(allFeed.summary.completed, 0);

    const dockerFeed = await queryService.getProjectInvestigations('proj-inv', { source: 'docker' });
    assert.equal(dockerFeed.total, 1);
    assert.equal(dockerFeed.investigations[0].incidentId, 'inc-docker');

    const railwayFeed = await queryService.getProjectInvestigations('proj-inv', { source: 'railway' });
    assert.equal(railwayFeed.total, 1);
    assert.equal(railwayFeed.investigations[0].incidentId, 'inc-railway');

    // Missing source must remain 'unknown', never silently coerced to docker or railway
    const unknownItem = allFeed.investigations.find((i) => i.incidentId === 'inc-unknown');
    assert.equal(unknownItem.source, 'unknown');

    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});

test('reconcileAiStatuses preserves active investigating jobs and computeAgentHealth handles exact 90s boundary', async () => {
  const nowMs = Date.now();
  const atBoundary = new Date(nowMs - 90000).toISOString();
  const pastBoundary = new Date(nowMs - 90001).toISOString();

  assert.equal(
    computeAgentHealth({ status: 'healthy', updatedAt: atBoundary, connectorHealth: { docker: { connected: true } } }, { nowMs }).state,
    'connected'
  );
  assert.equal(
    computeAgentHealth({ status: 'healthy', updatedAt: pastBoundary, connectorHealth: { docker: { connected: true } } }, { nowMs }).state,
    'disconnected'
  );
  assert.equal(
    computeAgentHealth({ status: 'degraded', updatedAt: atBoundary, connectorHealth: { docker: { connected: true } } }, { nowMs }).state,
    'degraded'
  );

  const { dir, dbPath, evidenceDir } = createTempPaths();
  try {
    const config = makeConfig(dbPath, evidenceDir);
    const storage = createStorageProvider(config);
    const now = new Date().toISOString();

    await storage.dataRepository.putProject('', {
      projectId: 'proj-rec',
      name: 'Rec Proj',
      environment: 'development',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });

    await storage.dataRepository.putIncident('', {
      incidentId: 'inc-active-re',
      projectId: 'proj-rec',
      service: 'api',
      environment: 'development',
      title: 'Re-investigating incident',
      severity: 'error',
      status: 'investigating',
      fingerprint: 'fp-re',
      correlation: { source: 'docker' },
      aiJobStatus: 'investigating',
      createdAt: now,
      updatedAt: now
    });

    // Older analysis result exists while a new re-investigation is active
    await storage.dataRepository.putAnalysisResultIdempotent('', {
      incidentId: 'inc-active-re',
      analysisId: 'an-old-1',
      projectId: 'proj-rec',
      summary: 'Old summary',
      probableRootCause: { statement: 'Old', confidence: 'low', reasoning: 'Old' },
      evidence: [{ eventId: 'e1', excerpt: 'err' }],
      suggestedFixes: ['fix'],
      relatedServices: ['api'],
      limitations: [],
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      generatedAt: now,
      receivedAt: now
    });

    storage.dataRepository.enqueueDurableAiJob({
      jobId: 'manual-retry-1',
      origin: 'manual',
      incident: { incidentId: 'inc-active-re', projectId: 'proj-rec' }
    });

    // Reset back to investigating (simulating active processing)
    await storage.dataRepository.updateIncidentAnalysisStatus('', {
      projectId: 'proj-rec',
      incidentId: 'inc-active-re',
      aiJobStatus: 'investigating'
    });

    const rec = storage.dataRepository.reconcileAiStatuses();
    assert.equal(rec.syncedCompleted, 0);

    const inc = await storage.dataRepository.getIncidentById('', 'inc-active-re');
    assert.equal(inc.aiJobStatus, 'investigating');

    const queryService = createQueryService({ dynamoRepository: storage.dataRepository, config });
    const feed = await queryService.getProjectInvestigations('proj-rec', { source: 'docker' });
    assert.equal(feed.summary.totalIncidents, 1);
    assert.equal(feed.investigations[0].origin, 'manual');

    storage.close();
  } finally {
    cleanupTempDir(dir);
  }
});
