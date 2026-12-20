import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DockerConnector } from '../../src/collectors/connectors/docker/dockerConnector.js';
import { RailwayConnector } from '../../src/collectors/connectors/railway/railwayConnector.js';
import { startAgent } from '../../src/collectors/index.js';
import { createLogger } from '../../src/utils/logger.js';

function makeDockerFrame(streamCode, text) {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = streamCode;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('Phase 8: Simultaneous Docker + Railway Connectors & Isolation', () => {
  const logger = createLogger('test-multi', 'error');

  it('runs Docker and Railway simultaneously and reports per-connector health', async () => {
    const logStream = new EventEmitter();
    logStream.destroy = () => {};
    const eventStream = new EventEmitter();
    eventStream.destroy = () => {};

    const mockDocker = {
      async ping() { return 'OK'; },
      async listContainers() {
        return [{ Id: '111122223333', Names: ['/web-1'], Image: 'node:20', Labels: {} }];
      },
      getContainer() { return { async logs() { return logStream; } }; },
      async getEvents() { return eventStream; }
    };

    const mockRailwayFetch = async (_url, opts) => {
      const q = JSON.parse(opts.body).query;
      if (q.includes('VerifyProject')) {
        return { ok: true, status: 200, json: async () => ({ data: { project: { id: 'rw-p1' } } }) };
      }
      if (q.includes('FetchDeploymentLogs')) {
        return { ok: true, status: 200, json: async () => ({ data: { deployments: { edges: [{ node: { id: 'dep-1' } }] } } }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            deploymentLogs: [{ timestamp: '2026-12-18T00:00:00.000Z', severity: 'error', message: 'Railway DB error' }]
          }
        })
      };
    };

    const ingested = [];
    const heartbeats = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (url.endsWith('/v1/ingest/logs')) {
        ingested.push(...JSON.parse(opts.body).events);
        return { ok: true, json: async () => ({ accepted: 1 }) };
      }
      if (url.endsWith('/v1/ingest/heartbeat')) {
        heartbeats.push(JSON.parse(opts.body));
        return { ok: true, json: async () => ({ status: 'recorded' }) };
      }
      return { ok: true, json: async () => ({}) };
    };

    try {
      const dockerConn = new DockerConnector({ socketPath: '/var/run/docker.sock', dockerClient: mockDocker, pollIntervalMs: 60000, logger });
      const railwayConn = new RailwayConnector({
        apiToken: 'rw-tok',
        projectId: 'rw-p1',
        serviceId: 'rw-s1',
        pollIntervalMs: 60000,
        fetchImpl: mockRailwayFetch,
        logger
      });

      const agent = await startAgent(
        { BTM_PROJECT_ID: 'p1', BTM_AGENT_ID: 'a1', BTM_AGENT_API_KEY: 'k1', BTM_BATCH_SIZE: '10', BTM_FLUSH_INTERVAL_MS: '60000' },
        { connectors: [dockerConn, railwayConn], registerSignals: false, logger }
      );

      logStream.emit('data', makeDockerFrame(1, '2026-12-18T00:00:01.000Z Docker ok\n'));
      await agent.shutdown();

      assert.equal(heartbeats.length, 1);
      assert.deepEqual(heartbeats[0].connectors.sort(), ['docker', 'railway']);
      assert.equal(heartbeats[0].connectorHealth.docker.connected, true);
      assert.equal(heartbeats[0].connectorHealth.railway.connected, true);

      assert.equal(ingested.length, 2);
      assert.deepEqual(ingested.map((e) => e.source).sort(), ['docker', 'railway']);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('continues Docker collection when Railway fails authentication', async () => {
    const logStream = new EventEmitter();
    logStream.destroy = () => {};
    const eventStream = new EventEmitter();
    eventStream.destroy = () => {};

    const mockDocker = {
      async ping() { return 'OK'; },
      async listContainers() {
        return [{ Id: '111122223333', Names: ['/web-1'], Image: 'node:20', Labels: {} }];
      },
      getContainer() { return { async logs() { return logStream; } }; },
      async getEvents() { return eventStream; }
    };

    const ingested = [];
    const heartbeats = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (url.endsWith('/v1/ingest/logs')) {
        ingested.push(...JSON.parse(opts.body).events);
        return { ok: true, json: async () => ({ accepted: 1 }) };
      }
      if (url.endsWith('/v1/ingest/heartbeat')) {
        heartbeats.push(JSON.parse(opts.body));
        return { ok: true, json: async () => ({ status: 'recorded' }) };
      }
      return { ok: true, json: async () => ({}) };
    };

    try {
      const dockerConn = new DockerConnector({ socketPath: '/var/run/docker.sock', dockerClient: mockDocker, pollIntervalMs: 60000, logger });
      const badRailwayConn = new RailwayConnector({
        apiToken: '', // missing token -> fails connect()
        projectId: 'rw-p1',
        serviceId: 'rw-s1',
        logger
      });

      const agent = await startAgent(
        { BTM_PROJECT_ID: 'p1', BTM_AGENT_ID: 'a1', BTM_AGENT_API_KEY: 'k1', BTM_BATCH_SIZE: '10', BTM_FLUSH_INTERVAL_MS: '60000' },
        { connectors: [dockerConn, badRailwayConn], registerSignals: false, logger }
      );

      logStream.emit('data', makeDockerFrame(2, '2026-12-18T00:00:01.000Z Docker stderr\n'));
      await agent.shutdown();

      assert.deepEqual(heartbeats[0].connectors, ['docker']);
      assert.equal(heartbeats[0].connectorHealth.docker.connected, true);
      assert.equal(heartbeats[0].connectorHealth.railway.connected, false);
      assert.equal(ingested.length, 1);
      assert.equal(ingested[0].source, 'docker');
      assert.ok(agent.transportsBySource.get('docker'));
      assert.ok(agent.transportsBySource.get('railway'));
      assert.notEqual(
        agent.transportsBySource.get('docker'),
        agent.transportsBySource.get('railway')
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
