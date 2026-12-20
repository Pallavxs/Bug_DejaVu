import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig, validateProductionConfig } from '../../src/config/env.js';
import {
  createFilesystemEvidenceRepository,
  createSqliteRepository,
  createStorageProvider,
  openSqliteDatabase,
  runSqliteMigrations
} from '../../src/storage/index.js';
import { ValidationError } from '../../src/shared/index.js';

function makeTempPaths(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `btm-${label}-`));
  return {
    dir,
    dbPath: path.join(dir, 'nested', 'btm-test.db'),
    evidenceDir: path.join(dir, 'evidence')
  };
}

describe('Dual Storage: SQLite, Migrations, Transactions & Filesystem Evidence', () => {
  it('initializes SQLite with WAL mode, foreign keys, and idempotent migrations', () => {
    const { dir, dbPath } = makeTempPaths('init');
    try {
      const sqliteDb = openSqliteDatabase(dbPath);
      const m1 = runSqliteMigrations(sqliteDb);
      const m2 = runSqliteMigrations(sqliteDb);

      assert.equal(m1.currentVersion, 5);
      assert.deepEqual(m1.newlyApplied, [1, 2, 3, 4, 5]);
      assert.deepEqual(m2.newlyApplied, []);

      const journal = sqliteDb.db.prepare('PRAGMA journal_mode').get();
      const fk = sqliteDb.db.prepare('PRAGMA foreign_keys').get();
      assert.equal(journal.journal_mode.toLowerCase(), 'wal');
      assert.equal(fk.foreign_keys, 1);

      sqliteDb.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('rolls back transactions on error', () => {
    const { dir, dbPath } = makeTempPaths('tx');
    try {
      const sqliteDb = openSqliteDatabase(dbPath);
      runSqliteMigrations(sqliteDb);
      const repo = createSqliteRepository({ sqliteDb });

      assert.throws(() => {
        sqliteDb.runInTransaction((db) => {
          db.prepare(
            'INSERT INTO projects (projectId, name, environment, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)'
          ).run('p-tx', 'TX', 'dev', '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z');
          throw new Error('Simulated failure');
        });
      }, /Simulated failure/);

      const rows = sqliteDb.db.prepare('SELECT * FROM projects WHERE projectId = ?').all('p-tx');
      assert.equal(rows.length, 0);
      assert.ok(repo);
      sqliteDb.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('supports idempotent ingestion, cursor pagination, deduplication, and atomic occurrenceCount', async () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('crud');
    try {
      const config = loadBackendConfig({
        STORAGE_PROVIDER: 'sqlite',
        SQLITE_DB_PATH: dbPath,
        LOCAL_EVIDENCE_DIR: evidenceDir
      });
      const storage = createStorageProvider(config);
      const repo = storage.dataRepository;

      const claim1 = await repo.claimProcessedEvent('', 'evt-1');
      const claim2 = await repo.claimProcessedEvent('', 'evt-1');
      assert.equal(claim1.claimed, true);
      assert.equal(claim2.claimed, false);

      await repo.putLog('', {
        eventId: 'evt-1',
        projectId: 'p1',
        source: 'docker',
        service: 'api',
        level: 'error',
        message: 'Err 1',
        timestamp: '2026-12-18T00:00:01.000Z',
        agentId: 'a1'
      });
      await repo.putLog('', {
        eventId: 'evt-2',
        projectId: 'p1',
        source: 'railway',
        service: 'api',
        level: 'info',
        message: 'Info 2',
        timestamp: '2026-12-18T00:00:02.000Z',
        agentId: 'a1'
      });

      const page1 = await repo.queryProjectLogsPaginated('', { projectId: 'p1', limit: 1 });
      assert.equal(page1.items.length, 1);
      assert.equal(page1.items[0].eventId, 'evt-2');
      assert.ok(page1.nextToken);

      const page2 = await repo.queryProjectLogsPaginated('', {
        projectId: 'p1',
        limit: 1,
        nextToken: page1.nextToken
      });
      assert.equal(page2.items.length, 1);
      assert.equal(page2.items[0].eventId, 'evt-1');

      await repo.putIncident('', {
        incidentId: 'inc-1',
        projectId: 'p1',
        service: 'api',
        title: 'api: Err 1',
        severity: 'error',
        status: 'open',
        fingerprint: 'fp-1',
        occurrenceCount: 1,
        createdAt: '2026-12-18T00:00:01.000Z',
        updatedAt: '2026-12-18T00:00:01.000Z'
      });

      // Concurrent occurrenceCount updates
      await Promise.all([
        repo.updateIncidentOccurrence('', {
          projectId: 'p1',
          incidentId: 'inc-1',
          severity: 'fatal',
          lastSeenAt: '2026-12-18T00:00:05.000Z',
          relatedEventIds: ['evt-1'],
          burstTimestamps: ['2026-12-18T00:00:05.000Z']
        }),
        repo.updateIncidentOccurrence('', {
          projectId: 'p1',
          incidentId: 'inc-1',
          severity: 'fatal',
          lastSeenAt: '2026-12-18T00:00:06.000Z',
          relatedEventIds: ['evt-1'],
          burstTimestamps: ['2026-12-18T00:00:06.000Z']
        })
      ]);

      const updated = await repo.getIncidentById('', 'inc-1');
      assert.equal(updated.occurrenceCount, 3);

      storage.close();
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('prevents path traversal in filesystem evidence repository and supports CRUD', async () => {
    const { dir, evidenceDir } = makeTempPaths('fs');
    try {
      const evidenceRepo = createFilesystemEvidenceRepository({ baseDir: evidenceDir });

      await assert.rejects(
        () => evidenceRepo.putEvidenceBundle('', '../secret.json', { bad: true }),
        ValidationError
      );
      await assert.rejects(
        () => evidenceRepo.putEvidenceBundle('', 'C:\\Windows\\System32\\x.json', { bad: true }),
        ValidationError
      );
      await assert.rejects(
        () => evidenceRepo.getEvidenceBundle('', 'bad\0key'),
        ValidationError
      );

      const saved = await evidenceRepo.putEvidenceBundle('', 'incidents/p1/inc-1.json', { ok: true });
      assert.equal(saved.mode, 'filesystem');
      const loaded = await evidenceRepo.getEvidenceBundle('', 'incidents/p1/inc-1.json');
      assert.deepEqual(loaded, { ok: true });

      const del = await evidenceRepo.deleteEvidenceBundle('', 'incidents/p1/inc-1.json');
      assert.equal(del.deleted, true);
      assert.equal(await evidenceRepo.getEvidenceBundle('', 'incidents/p1/inc-1.json'), null);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('rejects sqlite in production and selects aws provider when configured', () => {
    const prodSqlite = loadBackendConfig({ NODE_ENV: 'production', STORAGE_PROVIDER: 'sqlite' });
    assert.throws(() => validateProductionConfig(prodSqlite, []), /must be "aws"/);
    assert.throws(() => createStorageProvider(prodSqlite), /forbidden in production/);

    const awsConfig = loadBackendConfig({ STORAGE_PROVIDER: 'aws', USE_LOCAL_MEMORY_FALLBACK: 'false' });
    const awsStorage = createStorageProvider(awsConfig);
    assert.equal(awsStorage.provider, 'aws');
  });

  it('persists Docker/Railway logs, incidents, heartbeats, and AI analysis across backend restarts', async () => {
    const { dir, dbPath, evidenceDir } = makeTempPaths('restart');
    const port = 4199;
    const baseUrl = `http://127.0.0.1:${port}`;
    const agentKey = 'test-agent-key';
    const workerKey = 'test-worker-key';

    async function startBackendProcess() {
      const proc = spawn('node', ['src/entrypoints/apiServer.js'], {
        cwd: path.resolve(import.meta.dirname, '..', '..'),
        env: {
          ...process.env,
          PORT: String(port),
          STORAGE_PROVIDER: 'sqlite',
          SQLITE_DB_PATH: dbPath,
          LOCAL_EVIDENCE_DIR: evidenceDir,
          BTM_AGENT_API_KEY: agentKey,
          BTM_WORKER_API_KEY: workerKey,
          OLLAMA_ENABLED: 'false'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      });

      for (let i = 0; i < 30; i += 1) {
        try {
          const res = await fetch(`${baseUrl}/v1/health`);
          if (res.ok) return proc;
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      proc.kill('SIGTERM');
      throw new Error('Temp backend failed to start');
    }

    try {
      // 1. Start Backend #1 and ingest Docker + Railway logs + heartbeat + AI analysis
      let proc1 = await startBackendProcess();
      try {
        const hbRes = await fetch(`${baseUrl}/v1/ingest/heartbeat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Agent-Key': agentKey },
          body: JSON.stringify({
            agentId: 'agent-persist-1',
            projectId: 'persist-proj',
            status: 'healthy',
            connectors: ['docker', 'railway']
          })
        });
        assert.equal(hbRes.status, 200);

        const ingestRes = await fetch(`${baseUrl}/v1/ingest/logs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Agent-Key': agentKey },
          body: JSON.stringify({
            events: [
              {
                eventId: 'evt-persist-docker',
                projectId: 'persist-proj',
                source: 'docker',
                service: 'api',
                level: 'error',
                message: 'DB connection lost',
                agentId: 'agent-persist-1'
              },
              {
                eventId: 'evt-persist-railway',
                projectId: 'persist-proj',
                source: 'railway',
                service: 'worker',
                level: 'info',
                message: 'Railway job ok',
                agentId: 'agent-persist-1'
              }
            ]
          })
        });
        assert.equal(ingestRes.status, 202);

        await new Promise((r) => setTimeout(r, 350));

        const incList = await (await fetch(`${baseUrl}/v1/projects/persist-proj/incidents`)).json();
        assert.equal(incList.count, 1);
        const incidentId = incList.incidents[0].incidentId;

        const aiRes = await fetch(`${baseUrl}/v1/internal/incidents/${incidentId}/analysis-results`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Worker-Key': workerKey },
          body: JSON.stringify({
            incidentId,
            summary: 'DB connection lost in api.',
            probableRootCause: {
              statement: 'Postgres restarted',
              confidence: 'medium',
              reasoning: 'Observed DB connection lost'
            },
            evidence: [{ eventId: 'evt-persist-docker', excerpt: 'DB connection lost' }],
            suggestedFixes: ['Check DB health'],
            relatedServices: ['api'],
            limitations: ['No DB metrics'],
            model: 'qwen2.5-coder:3b'
          })
        });
        assert.equal(aiRes.status, 201);
      } finally {
        proc1.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 300));
      }

      // 2. Start Backend #2 pointing at same SQLite DB & verify all records survived!
      let proc2 = await startBackendProcess();
      try {
        const health = await (await fetch(`${baseUrl}/v1/health`)).json();
        assert.equal(health.persistenceAdapter, 'sqlite+filesystem');

        const logs = await (await fetch(`${baseUrl}/v1/projects/persist-proj/logs`)).json();
        assert.equal(logs.count, 2);
        assert.deepEqual(logs.logs.map((l) => l.source).sort(), ['docker', 'railway']);

        const agents = await (await fetch(`${baseUrl}/v1/projects/persist-proj/agents`)).json();
        assert.equal(agents.count, 1);

        const incidents = await (await fetch(`${baseUrl}/v1/projects/persist-proj/incidents`)).json();
        assert.equal(incidents.count, 1);
        assert.equal(incidents.incidents[0].status, 'analyzed');

        const analysis = await (
          await fetch(`${baseUrl}/v1/incidents/${incidents.incidents[0].incidentId}/analysis-results`)
        ).json();
        assert.equal(analysis.count, 1);
        assert.equal(analysis.latest.summary, 'DB connection lost in api.');
      } finally {
        proc2.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });
});
