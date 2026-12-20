import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  DockerConnector,
  demuxDockerFrames,
  parseDockerLogLine
} from '../../src/collectors/connectors/docker/dockerConnector.js';
import { createBatchTransport } from '../../src/collectors/transport/batchTransport.js';
import { startAgent } from '../../src/collectors/index.js';
import { createLogger } from '../../src/utils/logger.js';

function makeDockerFrame(streamCode, text) {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = streamCode;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('Phase 5: DockerConnector, Reliability & Bounded Buffering', () => {
  const logger = createLogger('test-docker', 'error');

  it('demultiplexes Docker stdout/stderr frames and parses timestamps', () => {
    const chunk = Buffer.concat([
      makeDockerFrame(1, '2026-12-17T10:00:00.000Z INFO Server started\n'),
      makeDockerFrame(2, '2026-12-17T10:00:01.000Z ERROR Database timeout\n')
    ]);

    const frames = demuxDockerFrames(chunk);
    assert.equal(frames.length, 2);
    assert.equal(frames[0].stream, 'stdout');
    assert.equal(frames[1].stream, 'stderr');

    const parsed = parseDockerLogLine(frames[1].text, frames[1].stream);
    assert.equal(parsed.timestamp, '2026-12-17T10:00:01.000Z');
    assert.equal(parsed.message, 'ERROR Database timeout');
    assert.equal(parsed.stream, 'stderr');
  });

  it('collects from multiple containers and isolates per-container failures', async () => {
    const streamA = new EventEmitter();
    streamA.destroy = () => {};
    const eventStream = new EventEmitter();
    eventStream.destroy = () => {};

    const mockDocker = {
      async ping() { return 'OK'; },
      async listContainers() {
        return [
          { Id: 'aaaaaaaaaaaa1111', Names: ['/api-1'], Image: 'node:20', Labels: { 'com.docker.compose.service': 'api' } },
          { Id: 'bbbbbbbbbbbb2222', Names: ['/broken-1'], Image: 'node:20', Labels: {} }
        ];
      },
      getContainer(id) {
        return {
          async logs() {
            if (id.startsWith('bbbb')) throw new Error('Container vanished');
            return streamA;
          }
        };
      },
      async getEvents() { return eventStream; }
    };

    const connector = new DockerConnector({
      socketPath: '/var/run/docker.sock',
      dockerClient: mockDocker,
      pollIntervalMs: 60000,
      logger
    });

    const received = [];
    await connector.start((rec) => received.push(rec));

    streamA.emit('data', makeDockerFrame(1, '2026-12-17T10:00:00.000Z Request ok\n'));
    assert.equal(received.length, 1);
    assert.equal(received[0].service, 'api');
    assert.equal(received[0].metadata.image, 'node:20');
    assert.equal(received[0].metadata.Env, undefined);

    await connector.stop();
  });

  it('handles container restart/stop lifecycle events and daemon reconnection without crashing agent', async () => {
    const stream1 = new EventEmitter();
    stream1.destroy = () => { stream1.destroyed = true; };
    const eventStream = new EventEmitter();
    eventStream.destroy = () => {};

    let pingFail = false;
    const mockDocker = {
      async ping() {
        if (pingFail) throw new Error('ENOENT docker daemon');
        return 'OK';
      },
      async listContainers() {
        return [{ Id: 'cccccccccccc3333', Names: ['/worker'], Image: 'node:20', Labels: {} }];
      },
      getContainer() {
        return { async logs() { return stream1; } };
      },
      async getEvents() { return eventStream; }
    };

    const connector = new DockerConnector({
      socketPath: '/var/run/docker.sock',
      dockerClient: mockDocker,
      pollIntervalMs: 60000,
      reconnectIntervalMs: 20,
      logger
    });

    await connector.start(() => {});
    assert.equal(connector.getStatus().attachedContainers, 1);

    eventStream.emit('data', Buffer.from(JSON.stringify({ Action: 'stop', Actor: { ID: 'cccccccccccc3333' } }) + '\n'));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(connector.getStatus().attachedContainers, 0);

    // Simulate daemon error; agent should remain alive with degraded connector
    pingFail = true;
    const agent = await startAgent(
      { BTM_PROJECT_ID: 'p1', BTM_AGENT_ID: 'a1', BTM_AGENT_API_KEY: 'k1' },
      {
        connectors: [connector],
        registerSignals: false,
        logger,
        transport: createBatchTransport({ backendUrl: 'http://localhost:4000', agentApiKey: 'k1', fetchImpl: async () => ({ ok: true, json: async () => ({}) }), logger }),
        heartbeat: { start() {}, stop() {} }
      }
    );

    assert.ok(agent.connectors.length === 1);
    await agent.shutdown();
  });

  it('enforces bounded buffer with backpressure and flushes on graceful shutdown', async () => {
    const delivered = [];
    const transport = createBatchTransport({
      backendUrl: 'http://localhost:4000',
      agentApiKey: 'key',
      batchSize: 10,
      maxBufferSize: 3,
      flushIntervalMs: 60000,
      fetchImpl: async (_url, opts) => {
        delivered.push(...JSON.parse(opts.body).events);
        return { ok: true, json: async () => ({ accepted: 1 }) };
      },
      logger
    });

    transport.enqueue({ id: 1 });
    transport.enqueue({ id: 2 });
    transport.enqueue({ id: 3 });
    transport.enqueue({ id: 4 }); // drops id: 1

    const stats = transport.getStats();
    assert.equal(stats.buffered, 3);
    assert.equal(stats.droppedCount, 1);

    await transport.stop();
    assert.deepEqual(delivered.map((e) => e.id), [2, 3, 4]);
  });

  it('decodes split frames/lines, preserves container metadata, and prevents duplicate logs on reconnect', async () => {
    const stream1 = new EventEmitter();
    stream1.destroy = () => {};
    const stream2 = new EventEmitter();
    stream2.destroy = () => {};
    const eventStream = new EventEmitter();
    eventStream.destroy = () => {};

    let attachCall = 0;
    const seenLogOptions = [];
    const mockDocker = {
      async ping() { return 'OK'; },
      async listContainers() {
        return [{ Id: 'abcdef1234567890', Names: ['/thronet-server'], Image: 'node:20', Labels: {} }];
      },
      getContainer() {
        return {
          async logs(opts) {
            attachCall += 1;
            seenLogOptions.push(opts);
            return attachCall === 1 ? stream1 : stream2;
          }
        };
      },
      async getEvents() { return eventStream; }
    };

    const connector = new DockerConnector({
      socketPath: '/var/run/docker.sock',
      dockerClient: mockDocker,
      pollIntervalMs: 60000,
      logger
    });

    const received = [];
    await connector.start((rec) => received.push(rec));

    const frame = makeDockerFrame(1, '2026-12-20T10:00:00.123456789Z Hello Docker\n');
    // Split single multiplexed frame across two chunks
    stream1.emit('data', frame.subarray(0, 5));
    stream1.emit('data', frame.subarray(5));

    assert.equal(received.length, 1);
    assert.equal(received[0].containerId, 'abcdef123456');
    assert.equal(received[0].metadata.containerName, 'thronet-server');
    assert.equal(received[0].metadata.stream, 'stdout');
    assert.ok(received[0].eventId);

    // Simulate stream end and re-attach returning same line + new line
    stream1.emit('end');
    await connector.discoverContainers();
    assert.ok(typeof seenLogOptions[1].since === 'number');

    stream2.emit('data', makeDockerFrame(1, '2026-12-20T10:00:00.123456789Z Hello Docker\n'));
    stream2.emit('data', makeDockerFrame(2, '2026-12-20T10:00:01.000000000Z stderr boom\n'));

    assert.equal(received.length, 2);
    assert.equal(received[1].level, 'error');
    assert.equal(received[1].metadata.stream, 'stderr');

    await connector.stop();
  });

  it('requeues failed transient batches in batchTransport instead of dropping logs on startup', async () => {
    let attempts = 0;
    const delivered = [];
    const transport = createBatchTransport({
      source: 'docker',
      backendUrl: 'http://localhost:4000',
      agentApiKey: 'key',
      batchSize: 5,
      maxBufferSize: 10,
      flushIntervalMs: 60000,
      retryBaseDelayMs: 1,
      fetchImpl: async (_url, opts) => {
        attempts += 1;
        if (attempts <= 3) {
          throw new Error('ECONNREFUSED');
        }
        delivered.push(...JSON.parse(opts.body).events);
        return { ok: true, json: async () => ({ accepted: 1 }) };
      },
      logger
    });

    transport.enqueue({ id: 'd-1' });
    await assert.rejects(() => transport.flush(), /ECONNREFUSED/);
    assert.equal(transport.getStats().buffered, 1);

    await transport.flush();
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].id, 'd-1');
  });
});
