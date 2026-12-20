import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { createLogStreamService } from '../../src/core/services/logStreamService.js';

function createMockStreamSocket() {
  const req = new EventEmitter();
  const res = new EventEmitter();
  res.chunks = [];
  res.headers = null;
  res.statusCode = null;
  res.writableEnded = false;
  res.destroyed = false;
  res.writeHead = (status, headers) => {
    res.statusCode = status;
    res.headers = headers;
  };
  res.write = (chunk) => {
    res.chunks.push(String(chunk));
    return true;
  };
  res.end = () => {
    res.writableEnded = true;
    res.emit('close');
  };
  return { req, res };
}

function parseSseFrames(chunks) {
  return chunks
    .join('')
    .split('\n\n')
    .filter((block) => block.trim() && !block.trim().startsWith(':'))
    .map((block) => {
      let event = 'message';
      let id = null;
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('id:')) id = line.slice(3).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      return { event, id, data: data ? JSON.parse(data) : null };
    });
}

describe('Backend Source Separation & SSE Live Log Streaming', () => {
  const logger = createLogger('test-sse', 'error');
  const config = loadBackendConfig({ USE_LOCAL_MEMORY_FALLBACK: 'true' });

  it('routes SSE log events cleanly per source filter (all, docker, railway)', async () => {
    const streamService = createLogStreamService({ config, logger });

    const allClient = createMockStreamSocket();
    const dockerClient = createMockStreamSocket();
    const railwayClient = createMockStreamSocket();

    await streamService.handleStreamRequest(allClient.req, allClient.res, {
      projectId: 'proj-1',
      query: {}
    });
    await streamService.handleStreamRequest(dockerClient.req, dockerClient.res, {
      projectId: 'proj-1',
      query: { source: 'docker' }
    });
    await streamService.handleStreamRequest(railwayClient.req, railwayClient.res, {
      projectId: 'proj-1',
      query: { source: 'railway', search: 'timeout' }
    });

    assert.equal(streamService.getSubscriberCount('proj-1'), 3);

    streamService.publishLog({
      eventId: 'evt-doc-1',
      projectId: 'proj-1',
      source: 'docker',
      service: 'api',
      containerId: '09f35b21ed9c',
      level: 'info',
      message: 'Container listening on port 3000',
      timestamp: '2026-12-20T10:00:00.000Z',
      metadata: { containerName: 'thronet-server', stream: 'stdout' }
    });

    streamService.publishLog({
      eventId: 'evt-rw-1',
      projectId: 'proj-1',
      source: 'railway',
      service: 'terrific-youthfulness',
      level: 'error',
      message: 'Redis socket timeout',
      timestamp: '2026-12-20T10:00:01.000Z',
      metadata: {
        projectName: 'refreshing-alignment',
        deploymentId: '5c99f442',
        deploymentStatus: 'SUCCESS'
      }
    });

    streamService.publishLog({
      eventId: 'evt-rw-2',
      projectId: 'proj-1',
      source: 'railway',
      service: 'terrific-youthfulness',
      level: 'info',
      message: 'Healthcheck OK',
      timestamp: '2026-12-20T10:00:02.000Z',
      metadata: { deploymentId: '5c99f442' }
    });

    const allFrames = parseSseFrames(allClient.res.chunks).filter((f) => f.event === 'log');
    const dockerFrames = parseSseFrames(dockerClient.res.chunks).filter((f) => f.event === 'log');
    const railwayFrames = parseSseFrames(railwayClient.res.chunks).filter((f) => f.event === 'log');

    assert.equal(allFrames.length, 3);
    assert.equal(dockerFrames.length, 1);
    assert.equal(dockerFrames[0].data.source, 'docker');
    assert.equal(dockerFrames[0].data.containerName, 'thronet-server');

    assert.equal(railwayFrames.length, 1);
    assert.equal(railwayFrames[0].data.source, 'railway');
    assert.equal(railwayFrames[0].data.deploymentId, '5c99f442');

    // Disconnect cleanup
    dockerClient.req.emit('close');
    assert.equal(streamService.getSubscriberCount('proj-1'), 2);
    streamService.closeAll();
  });

  it('supports end-to-end SQLite ingestion, duplicate prevention, source query API, and SSE stream', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-sse-e2e-'));
    const dbPath = path.join(tmpDir, 'btm.db');
    const evidenceDir = path.join(tmpDir, 'evidence');
    const port = 4198;
    const baseUrl = `http://127.0.0.1:${port}`;
    const agentKey = 'sse-test-agent-key';

    const proc = spawn(process.execPath, ['src/entrypoints/apiServer.js'], {
      cwd: path.resolve(import.meta.dirname, '..', '..'),
      env: {
        ...process.env,
        PORT: String(port),
        STORAGE_PROVIDER: 'sqlite',
        SQLITE_DB_PATH: dbPath,
        LOCAL_EVIDENCE_DIR: evidenceDir,
        BTM_AGENT_API_KEY: agentKey,
        OLLAMA_ENABLED: 'false'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    try {
      for (let i = 0; i < 40; i += 1) {
        try {
          const res = await fetch(`${baseUrl}/v1/health`);
          if (res.ok) break;
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      const ac = new AbortController();
      const streamRes = await fetch(`${baseUrl}/v1/projects/default-project/logs/stream?source=docker`, {
        signal: ac.signal
      });
      assert.equal(streamRes.status, 200);
      assert.match(streamRes.headers.get('content-type'), /text\/event-stream/);

      const reader = streamRes.body.getReader();
      const decoder = new TextDecoder();
      let receivedText = '';
      const readLoop = (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            receivedText += decoder.decode(value, { stream: true });
            if (receivedText.includes('evt-sse-doc-1')) break;
          }
        } catch {
          // Aborted cleanly after expected frame arrives
        }
      })();

      // Wait briefly so SSE subscription registers before ingestion
      await new Promise((r) => setTimeout(r, 100));

      const payload = {
        events: [
          {
            eventId: 'evt-sse-doc-1',
            projectId: 'default-project',
            source: 'docker',
            service: 'thronet-server',
            containerId: '09f35b21ed9c',
            level: 'warn',
            message: 'Cluster mode active',
            timestamp: '2026-12-20T10:15:00.000Z',
            metadata: { containerName: 'thronet-server', stream: 'stdout' },
            agentId: 'agent-1'
          },
          {
            eventId: 'evt-sse-rw-1',
            projectId: 'default-project',
            source: 'railway',
            service: 'terrific-youthfulness',
            level: 'info',
            message: 'Railway GET /health 200',
            timestamp: '2026-12-20T10:15:01.000Z',
            metadata: { projectName: 'refreshing-alignment', deploymentId: 'dep-99', deploymentStatus: 'SUCCESS' },
            agentId: 'agent-1'
          }
        ]
      };

      const ingest1 = await fetch(`${baseUrl}/v1/ingest/logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Key': agentKey },
        body: JSON.stringify(payload)
      });
      assert.equal(ingest1.status, 202);

      // Replay exact same batch -> must be deduplicated cleanly
      const ingest2 = await fetch(`${baseUrl}/v1/ingest/logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Agent-Key': agentKey },
        body: JSON.stringify(payload)
      });
      assert.equal(ingest2.status, 202);

      await Promise.race([readLoop, new Promise((r) => setTimeout(r, 2500))]);
      ac.abort();

      // Docker-only SSE stream must contain Docker event and MUST NOT contain Railway event
      assert.ok(receivedText.includes('evt-sse-doc-1'));
      assert.ok(!receivedText.includes('evt-sse-rw-1'));

      // Verify REST query separation & deduplication
      await new Promise((r) => setTimeout(r, 200));
      const allRes = await (await fetch(`${baseUrl}/v1/projects/default-project/logs`)).json();
      assert.equal(allRes.count, 2);
      assert.equal(allRes.facets.countsBySource.docker, 1);
      assert.equal(allRes.facets.countsBySource.railway, 1);

      const dockerOnly = await (await fetch(`${baseUrl}/v1/projects/default-project/logs?source=docker`)).json();
      assert.equal(dockerOnly.count, 1);
      assert.equal(dockerOnly.logs[0].containerName, 'thronet-server');

      const railwayOnly = await (await fetch(`${baseUrl}/v1/projects/default-project/logs?source=railway`)).json();
      assert.equal(railwayOnly.count, 1);
      assert.equal(railwayOnly.logs[0].deploymentId, 'dep-99');
    } finally {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });
});
