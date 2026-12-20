import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildIngestLogsHandler } from '../../src/handlers/ingestLogsHandler.js';
import { buildIngestHeartbeatHandler } from '../../src/handlers/ingestHeartbeatHandler.js';
import { createSqsRepository } from '../../src/storage/aws/sqsRepository.js';
import { createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { loadBackendConfig } from '../../src/config/env.js';

describe('POST /v1/ingest/logs handler', () => {
  const config = loadBackendConfig({
    BTM_AGENT_API_KEY: 'secret-test-key',
    USE_LOCAL_MEMORY_FALLBACK: 'true'
  });

  it('rejects unauthenticated requests with 401', async () => {
    const handler = buildIngestLogsHandler({ config });
    const res = await handler({
      headers: {},
      body: JSON.stringify({ events: [] })
    });
    assert.equal(res.statusCode, 401);
  });

  it('validates and enqueues valid log events asynchronously (202)', async () => {
    const memoryQueue = [];
    const sqsRepository = createSqsRepository({ region: 'us-east-1', memoryQueue });
    const handler = buildIngestLogsHandler({ config, sqsRepository });

    const res = await handler({
      headers: { 'x-agent-key': 'secret-test-key' },
      body: JSON.stringify({
        events: [
          {
            projectId: 'proj-1',
            source: 'docker',
            service: 'payments',
            level: 'error',
            message: 'Timeout calling Stripe',
            agentId: 'agent-1'
          }
        ]
      })
    });

    const body = JSON.parse(res.body);
    assert.equal(res.statusCode, 202);
    assert.equal(body.accepted, 1);
    assert.equal(body.status, 'queued');
    assert.equal(memoryQueue.length, 1);
    assert.equal(memoryQueue[0].payload.events[0].service, 'payments');
  });

  it('returns 400 for invalid log payloads', async () => {
    const handler = buildIngestLogsHandler({ config });
    const res = await handler({
      headers: { 'x-agent-key': 'secret-test-key' },
      body: JSON.stringify({
        events: [{ projectId: 'proj-1', source: 'invalid-source' }]
      })
    });
    assert.equal(res.statusCode, 400);
  });
});

describe('POST /v1/ingest/heartbeat handler', () => {
  it('records valid agent heartbeat', async () => {
    const config = loadBackendConfig({
      BTM_AGENT_API_KEY: 'secret-test-key',
      USE_LOCAL_MEMORY_FALLBACK: 'true'
    });
    const memoryStore = new Map();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryStore });
    const handler = buildIngestHeartbeatHandler({ config, dynamoRepository });

    const res = await handler({
      headers: { authorization: 'Bearer secret-test-key' },
      body: JSON.stringify({
        agentId: 'agent-1',
        projectId: 'proj-1',
        connectors: ['docker']
      })
    });

    const body = JSON.parse(res.body);
    assert.equal(res.statusCode, 200);
    assert.equal(body.status, 'recorded');
    assert.equal(memoryStore.size, 1);
  });
});
