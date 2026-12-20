import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { createStorageProvider } from '../../src/storage/index.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { createSqsRepository } from '../../src/storage/aws/sqsRepository.js';
import { createAiJobPublisher } from '../../src/core/queues/aiJobPublisher.js';
import { createLogProcessor } from '../../src/core/processors/logProcessor.js';
import { exportSnapshot, importSnapshot } from '../../../scripts/sqlite-snapshot.mjs';

function makeTempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `btm-rel-${label}-`));
  return {
    dir,
    dbPath: path.join(dir, 'btm.db'),
    evidenceDir: path.join(dir, 'evidence')
  };
}

describe('Storage Reliability & Data Integrity Audit', () => {
  const logger = createLogger('test-rel', 'error');

  it('recovers queue leases after expiration and dead-letters exhausted jobs', () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('lease');
    try {
      const storage = createStorageProvider(
        loadBackendConfig({ STORAGE_PROVIDER: 'sqlite', SQLITE_DB_PATH: dbPath, LOCAL_EVIDENCE_DIR: evidenceDir })
      );
      const repo = storage.dataRepository;

      const jobId = repo.enqueueLocalJob('log_ingestion', { events: [] });
      const claimed1 = repo.claimPendingLocalJobs('log_ingestion', 10, { leaseMs: 1 });
      assert.equal(claimed1.length, 1);
      assert.equal(claimed1[0].attempts, 1);

      // Force lease expiration in the past
      storage.sqliteDb.db
        .prepare("UPDATE local_queue_jobs SET leaseExpiresAt = '2020-01-01T00:00:00.000Z' WHERE id = ?")
        .run(jobId);

      // Re-claim recovers expired lease
      const claimed2 = repo.claimPendingLocalJobs('log_ingestion', 10, { leaseMs: 1, maxAttempts: 2 });
      assert.equal(claimed2.length, 1);
      assert.equal(claimed2[0].attempts, 2);

      // Expire again -> exceeds maxAttempts (2) -> dead_letter
      storage.sqliteDb.db
        .prepare("UPDATE local_queue_jobs SET leaseExpiresAt = '2020-01-01T00:00:00.000Z' WHERE id = ?")
        .run(jobId);
      const rec = repo.recoverExpiredLeases('log_ingestion', { maxAttempts: 2 });
      assert.equal(rec.deadLettered, 1);

      const row = storage.sqliteDb.db.prepare('SELECT status FROM local_queue_jobs WHERE id = ?').get(jobId);
      assert.equal(row.status, 'dead_letter');
      storage.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('recovers stuck processing jobs after unexpected SIGKILL process termination', async () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('sigkill');
    const port = 4197;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Pre-seed a job stuck in 'processing' (simulating mid-job SIGKILL)
      const storage = createStorageProvider(
        loadBackendConfig({ STORAGE_PROVIDER: 'sqlite', SQLITE_DB_PATH: dbPath, LOCAL_EVIDENCE_DIR: evidenceDir })
      );
      const jobId = storage.dataRepository.enqueueLocalJob('log_ingestion', {
        events: [
          {
            eventId: 'evt-sigkill-1',
            projectId: 'default-project',
            source: 'docker',
            service: 'api',
            level: 'info',
            message: 'Recovered after crash',
            timestamp: '2026-12-18T00:00:00.000Z',
            agentId: 'a1'
          }
        ]
      });
      storage.sqliteDb.db
        .prepare("UPDATE local_queue_jobs SET status = 'processing', attempts = 1 WHERE id = ?")
        .run(jobId);
      storage.close();

      // Start localServer -> should recover and drain the stuck job on startup
      const proc = spawn(process.execPath, ['src/entrypoints/apiServer.js'], {
        cwd: path.resolve(import.meta.dirname, '..', '..'),
        env: {
          ...process.env,
          PORT: String(port),
          STORAGE_PROVIDER: 'sqlite',
          SQLITE_DB_PATH: dbPath,
          LOCAL_EVIDENCE_DIR: evidenceDir,
          OLLAMA_ENABLED: 'false'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });

      try {
        for (let i = 0; i < 30; i += 1) {
          try {
            const res = await fetch(`${baseUrl}/v1/health`);
            if (res.ok) break;
          } catch {
            await new Promise((r) => setTimeout(r, 150));
          }
        }
        const logs = await (await fetch(`${baseUrl}/v1/projects/default-project/logs`)).json();
        assert.equal(logs.count, 1);
        assert.equal(logs.logs[0].eventId, 'evt-sigkill-1');
      } finally {
        proc.kill('SIGKILL');
        await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('handles concurrent ingestion and cleans up orphaned evidence on incident write failure', async () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('conc');
    try {
      const config = loadBackendConfig({
        STORAGE_PROVIDER: 'sqlite',
        SQLITE_DB_PATH: dbPath,
        LOCAL_EVIDENCE_DIR: evidenceDir
      });
      const storage = createStorageProvider(config);
      const sqsRepo = createSqsRepository({ region: 'us-east-1', memoryQueue: [] });
      const aiJobPublisher = createAiJobPublisher({ sqsRepository: sqsRepo, queueUrl: '' });

      const processor = createLogProcessor({
        config,
        dynamoRepository: storage.dataRepository,
        s3Repository: storage.evidenceRepository,
        aiJobPublisher,
        logger
      });

      // Concurrent batches of the same error fingerprint
      await Promise.all([
        processor.processSqsEvent({
          Records: [
            {
              messageId: 'c1',
              body: JSON.stringify({
                events: [
                  {
                    eventId: 'evt-c1',
                    projectId: 'p-conc',
                    source: 'docker',
                    service: 'api',
                    level: 'error',
                    message: 'Redis timeout',
                    agentId: 'a1'
                  }
                ]
              })
            }
          ]
        }),
        processor.processSqsEvent({
          Records: [
            {
              messageId: 'c2',
              body: JSON.stringify({
                events: [
                  {
                    eventId: 'evt-c2',
                    projectId: 'p-conc',
                    source: 'docker',
                    service: 'api',
                    level: 'error',
                    message: 'Redis timeout',
                    agentId: 'a1'
                  }
                ]
              })
            }
          ]
        })
      ]);

      const incidents = await storage.dataRepository.queryProjectIncidents('', { projectId: 'p-conc' });
      assert.equal(incidents.length, 1);
      assert.equal(incidents[0].occurrenceCount, 2);

      // Evidence write failure / incident write failure -> no orphan evidence file left behind
      const failingRepo = {
        ...storage.dataRepository,
        async putIncident() {
          throw new Error('Simulated DB write failure');
        }
      };
      const failingProcessor = createLogProcessor({
        config,
        dynamoRepository: failingRepo,
        s3Repository: storage.evidenceRepository,
        aiJobPublisher,
        logger
      });

      const beforeKeys = await storage.evidenceRepository.listEvidenceKeys();
      const failRes = await failingProcessor.processSqsEvent({
        Records: [
          {
            messageId: 'm-fail',
            body: JSON.stringify({
              events: [
                {
                  eventId: 'evt-fail-inc',
                  projectId: 'p-conc',
                  source: 'docker',
                  service: 'billing',
                  level: 'error',
                  message: 'Unique failure',
                  agentId: 'a1'
                }
              ]
            })
          }
        ]
      });
      assert.equal(failRes.batchItemFailures.length, 1);
      const afterKeys = await storage.evidenceRepository.listEvidenceKeys();
      assert.equal(afterKeys.length, beforeKeys.length);

      storage.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('cleans up expired processed_events and logs while protecting active incident logs', () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('ret');
    try {
      const storage = createStorageProvider(
        loadBackendConfig({ STORAGE_PROVIDER: 'sqlite', SQLITE_DB_PATH: dbPath, LOCAL_EVIDENCE_DIR: evidenceDir })
      );
      const repo = storage.dataRepository;
      const nowSec = Math.floor(Date.now() / 1000);

      // Expired processed event
      storage.sqliteDb.db
        .prepare('INSERT INTO processed_events (eventId, processedAt, expiresAt) VALUES (?, ?, ?)')
        .run('pe-old', '2020-01-01T00:00:00Z', nowSec - 100);

      // Expired log NOT in active incident -> should be deleted
      repo.putLog('', {
        eventId: 'log-old-safe',
        projectId: 'p1',
        source: 'docker',
        service: 'api',
        level: 'info',
        message: 'Old info',
        timestamp: '2020-01-01T00:00:00Z',
        agentId: 'a1',
        expiresAt: nowSec - 100
      });

      // Expired log referenced by ACTIVE incident -> must be protected!
      repo.putLog('', {
        eventId: 'log-active-inc',
        projectId: 'p1',
        source: 'docker',
        service: 'api',
        level: 'error',
        message: 'Active error',
        timestamp: '2020-01-01T00:00:00Z',
        agentId: 'a1',
        expiresAt: nowSec - 100
      });
      repo.putIncident('', {
        incidentId: 'inc-active',
        projectId: 'p1',
        service: 'api',
        title: 'Active',
        severity: 'error',
        status: 'open',
        relatedEventIds: ['log-active-inc'],
        evidenceKey: 'incidents/p1/inc-active.json',
        createdAt: '2020-01-01T00:00:00Z',
        updatedAt: '2020-01-01T00:00:00Z'
      });

      const cleanup = repo.runRetentionCleanup({ nowEpochSec: nowSec });
      assert.equal(cleanup.deletedProcessedEvents, 1);
      assert.equal(cleanup.deletedLogs, 1);
      assert.equal(cleanup.protectedEventIdsCount, 1);
      assert.deepEqual(cleanup.protectedEvidenceKeys, ['incidents/p1/inc-active.json']);

      storage.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('exports and restores SQLite + evidence snapshots safely without overwriting existing DB', async () => {
    const src = makeTempPaths('bk-src');
    const dst = makeTempPaths('bk-dst');
    const snapFile = path.join(src.dir, 'snapshot.json');

    try {
      const storage1 = createStorageProvider(
        loadBackendConfig({ STORAGE_PROVIDER: 'sqlite', SQLITE_DB_PATH: src.dbPath, LOCAL_EVIDENCE_DIR: src.evidenceDir })
      );
      await storage1.dataRepository.putProject('', {
        projectId: 'p-bk',
        name: 'Backup App',
        environment: 'dev',
        createdAt: '2026-12-18T00:00:00Z',
        updatedAt: '2026-12-18T00:00:00Z'
      });
      await storage1.evidenceRepository.putEvidenceBundle('', 'incidents/p-bk/inc-1.json', { trace: 'ok' });
      storage1.close();

      const exp = await exportSnapshot({
        dbPath: src.dbPath,
        evidenceDir: src.evidenceDir,
        outPath: snapFile
      });
      assert.equal(exp.evidenceCount, 1);

      const imp = await importSnapshot({
        dbPath: dst.dbPath,
        evidenceDir: dst.evidenceDir,
        inPath: snapFile
      });
      assert.equal(imp.restoredEvidenceCount, 1);

      // Re-importing without --overwrite must refuse to overwrite
      await assert.rejects(
        () => importSnapshot({ dbPath: dst.dbPath, evidenceDir: dst.evidenceDir, inPath: snapFile }),
        /already contains/
      );

      const storage2 = createStorageProvider(
        loadBackendConfig({ STORAGE_PROVIDER: 'sqlite', SQLITE_DB_PATH: dst.dbPath, LOCAL_EVIDENCE_DIR: dst.evidenceDir })
      );
      const proj = await storage2.dataRepository.getProjectById('', 'p-bk');
      assert.equal(proj.name, 'Backup App');
      const ev = await storage2.evidenceRepository.getEvidenceBundle('', 'incidents/p-bk/inc-1.json');
      assert.deepEqual(ev, { trace: 'ok' });
      storage2.close();
    } finally {
      fs.rmSync(src.dir, { recursive: true, force: true });
      fs.rmSync(dst.dir, { recursive: true, force: true });
    }
  });

  it('maintains contract parity between SQLite and DynamoDB repositories', async () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('parity');
    try {
      const sqliteStorage = createStorageProvider(
        loadBackendConfig({ STORAGE_PROVIDER: 'sqlite', SQLITE_DB_PATH: dbPath, LOCAL_EVIDENCE_DIR: evidenceDir })
      );
      const dynamoRepo = createDynamoRepository({
        region: 'us-east-1',
        memoryState: createDynamoMemoryState()
      });

      for (const repo of [sqliteStorage.dataRepository, dynamoRepo]) {
        const c1 = await repo.claimProcessedEvent('', 'ev-p1');
        const c2 = await repo.claimProcessedEvent('', 'ev-p1');
        assert.equal(c1.claimed, true);
        assert.equal(c2.claimed, false);

        await repo.putProject('', {
          projectId: 'p-parity',
          name: 'Parity',
          environment: 'dev',
          createdAt: '2026-12-18T00:00:00Z',
          updatedAt: '2026-12-18T00:00:00Z'
        });
        const list = await repo.listProjects('');
        assert.equal(list.length, 1);

        await repo.putLog('', {
          eventId: 'ev-p1',
          projectId: 'p-parity',
          source: 'docker',
          service: 'api',
          level: 'error',
          message: 'Err',
          timestamp: '2026-12-18T00:00:01Z',
          agentId: 'a1'
        });
        const page = await repo.queryProjectLogsPaginated('', { projectId: 'p-parity', limit: 10 });
        assert.equal(page.items.length, 1);
        assert.equal(page.nextToken, null);
      }

      sqliteStorage.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });
});

function makeTempPaths(label) {
  return makeTempDir(label);
}
