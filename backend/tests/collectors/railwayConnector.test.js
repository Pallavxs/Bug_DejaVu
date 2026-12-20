import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RailwayConnector, mapRailwaySeverity } from '../../src/collectors/connectors/railway/railwayConnector.js';
import { normalizeAgentLog } from '../../src/collectors/normalizer/logNormalizer.js';
import { createLogger } from '../../src/utils/logger.js';

describe('Part 2 & 5: RailwayConnector (GraphQL, Auth, Rate Limiting, Checkpoints)', () => {
  const logger = createLogger('test-railway', 'error');

  it('maps Railway severity levels accurately', () => {
    assert.equal(mapRailwaySeverity('info', 'started'), 'info');
    assert.equal(mapRailwaySeverity('warning', 'slow'), 'warn');
    assert.equal(mapRailwaySeverity('err', 'boom'), 'error');
    assert.equal(mapRailwaySeverity('critical', 'oom'), 'fatal');
  });

  it('fails fast on 401/403 authentication errors without retrying', async () => {
    let calls = 0;
    const connector = new RailwayConnector({
      apiToken: 'bad-token',
      projectId: 'rw-proj-1',
      serviceId: 'rw-svc-1',
      maxRetries: 3,
      fetchImpl: async () => {
        calls += 1;
        return { ok: false, status: 401 };
      },
      logger
    });

    await assert.rejects(() => connector.connect(), /authentication failed: HTTP 401/);
    assert.equal(calls, 1);
  });

  it('handles HTTP 429 rate limiting with Retry-After backoff and recovers', async () => {
    let calls = 0;
    const connector = new RailwayConnector({
      apiToken: 'rw-token',
      projectId: 'rw-proj-1',
      serviceId: 'rw-svc-1',
      maxRetries: 2,
      retryBaseDelayMs: 5,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: false,
            status: 429,
            headers: { get: () => '0' }
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { project: { id: 'rw-proj-1', name: 'Demo' } } })
        };
      },
      logger
    });

    await connector.connect();
    assert.equal(calls, 2);
    assert.equal(connector.connected, true);
  });

  it('collects logs incrementally, persists checkpoint, prevents duplicates, and redacts secrets', async () => {
    const tmpCheckpoint = path.join(os.tmpdir(), `btm-rw-ckpt-${Date.now()}.json`);
    const sampleLogs = [
      {
        timestamp: '2026-12-17T18:00:01.000Z',
        severity: 'info',
        message: 'Railway app booted'
      },
      {
        timestamp: '2026-12-17T18:00:02.000Z',
        severity: 'error',
        message: 'DB failed with Bearer secret-railway-jwt and AKIA1234567890ABCDEF'
      }
    ];

    const mockFetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.query.includes('VerifyProject')) {
        return { ok: true, status: 200, json: async () => ({ data: { project: { id: 'rw-proj-1' } } }) };
      }
      if (body.query.includes('FetchDeploymentLogs')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { deployments: { edges: [{ node: { id: 'dep-99', status: 'SUCCESS' } }] } } })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { deploymentLogs: sampleLogs } })
      };
    };

    const connector = new RailwayConnector({
      apiToken: 'rw-token',
      projectId: 'rw-proj-1',
      serviceId: 'rw-svc-1',
      environmentId: 'rw-env-1',
      serviceName: 'billing-api',
      pollIntervalMs: 60000,
      checkpointFile: tmpCheckpoint,
      fetchImpl: mockFetch,
      logger
    });

    const collected = [];
    await connector.start((raw) => {
      collected.push(
        normalizeAgentLog(raw, { projectId: 'btm-proj-1', environment: 'production', agentId: 'agent-1' })
      );
    });

    // Poll again with same response -> duplicate prevention must emit 0 new events
    const secondCount = await connector.pollLogs((raw) => collected.push(raw));
    assert.equal(secondCount, 0);
    assert.equal(collected.length, 2);
    assert.equal(collected[1].level, 'error');
    assert.equal(collected[1].metadata.deploymentId, 'dep-99');
    assert.ok(!collected[1].message.includes('secret-railway-jwt'));
    assert.ok(!collected[1].message.includes('AKIA1234567890ABCDEF'));

    // Verify checkpoint persisted on disk
    assert.ok(fs.existsSync(tmpCheckpoint));
    const saved = JSON.parse(fs.readFileSync(tmpCheckpoint, 'utf8'));
    assert.equal(saved.lastTimestamp, '2026-12-17T18:00:02.000Z');

    await connector.stop();
    fs.rmSync(tmpCheckpoint, { force: true });
  });

  it('preserves nanosecond timestamps without skipping same-millisecond logs and captures deployment status & projectName', async () => {
    const tmpCheckpoint = path.join(os.tmpdir(), `btm-rw-ns-${Date.now()}.json`);
    const sampleLogs = [
      { timestamp: '2026-12-20T06:56:32.523686493Z', severity: 'info', message: 'First ns log' },
      { timestamp: '2026-12-20T06:56:32.523694482Z', severity: 'info', message: 'Second ns log' }
    ];

    const mockFetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.query.includes('VerifyProject')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              project: { id: 'rw-proj-1', name: 'refreshing-alignment' },
              service: { id: 'rw-svc-1', name: 'terrific-youthfulness' }
            }
          })
        };
      }
      if (body.query.includes('FetchDeploymentLogs')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { deployments: { edges: [{ node: { id: 'dep-99', status: 'SUCCESS' } }] } }
          })
        };
      }
      if (body.query.includes('BuildLogs')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              buildLogs: [{ timestamp: '2026-12-20T06:55:00.000000001Z', severity: 'info', message: 'Build succeeded' }]
            }
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { deploymentLogs: sampleLogs } })
      };
    };

    const connector = new RailwayConnector({
      apiToken: 'rw-token',
      projectId: 'rw-proj-1',
      serviceId: 'rw-svc-1',
      pollIntervalMs: 60000,
      checkpointFile: tmpCheckpoint,
      fetchImpl: mockFetch,
      logger
    });

    const collected = [];
    await connector.start((raw) => collected.push(raw));

    assert.equal(collected.length, 3);
    assert.equal(collected[0].service, 'terrific-youthfulness');
    assert.equal(collected[0].metadata.projectName, 'refreshing-alignment');
    assert.equal(collected[0].metadata.deploymentStatus, 'SUCCESS');
    assert.equal(collected[2].metadata.logType, 'build');

    await connector.stop();
    fs.rmSync(tmpCheckpoint, { force: true });
  });
});
