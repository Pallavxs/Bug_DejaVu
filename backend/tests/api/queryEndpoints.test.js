import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { buildProjectsHandler } from '../../src/handlers/projectsHandler.js';
import { buildQueryLogsHandler } from '../../src/handlers/queryLogsHandler.js';
import { buildQueryIncidentsHandler } from '../../src/handlers/queryIncidentsHandler.js';
import { buildQueryAgentsHandler } from '../../src/handlers/queryAgentsHandler.js';

describe('Phase 2: Project, Log, and Incident Query API Endpoints', () => {
  const config = loadBackendConfig({ USE_LOCAL_MEMORY_FALLBACK: 'true' });
  const logger = createLogger('test-api', 'error');

  it('creates and lists projects via POST/GET /v1/projects', async () => {
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });
    const projectsHandler = buildProjectsHandler({ config, logger, dynamoRepository });

    const createRes = await projectsHandler({
      httpMethod: 'POST',
      body: JSON.stringify({ projectId: 'proj-alpha', name: 'Alpha Service', environment: 'prod' })
    });
    assert.equal(createRes.statusCode, 201);

    const listRes = await projectsHandler({ httpMethod: 'GET' });
    const listBody = JSON.parse(listRes.body);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listBody.count, 1);
    assert.equal(listBody.projects[0].projectId, 'proj-alpha');
  });

  it('queries project logs and incidents and fetches incident by ID', async () => {
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });

    await dynamoRepository.putLog('', {
      eventId: 'evt-1',
      projectId: 'proj-1',
      service: 'api',
      level: 'error',
      message: 'Boom',
      timestamp: '2026-12-17T10:00:00.000Z'
    });
    await dynamoRepository.putIncident('', {
      incidentId: 'inc-1',
      projectId: 'proj-1',
      service: 'api',
      title: 'api: Boom',
      severity: 'error',
      status: 'open',
      fingerprint: 'fp-1',
      updatedAt: '2026-12-17T10:00:00.000Z'
    });

    const logsHandler = buildQueryLogsHandler({ config, logger, dynamoRepository });
    const logsRes = await logsHandler({
      pathParameters: { projectId: 'proj-1' },
      queryStringParameters: { service: 'api' }
    });
    assert.equal(logsRes.statusCode, 200);
    assert.equal(JSON.parse(logsRes.body).count, 1);

    const incidentsHandler = buildQueryIncidentsHandler({ config, logger, dynamoRepository });
    const projIncRes = await incidentsHandler({
      pathParameters: { projectId: 'proj-1' },
      queryStringParameters: {}
    });
    assert.equal(projIncRes.statusCode, 200);
    assert.equal(JSON.parse(projIncRes.body).count, 1);

    const detailRes = await incidentsHandler({
      pathParameters: { incidentId: 'inc-1' }
    });
    assert.equal(detailRes.statusCode, 200);
    assert.equal(JSON.parse(detailRes.body).incidentId, 'inc-1');

    const missingRes = await incidentsHandler({
      pathParameters: { incidentId: 'does-not-exist' }
    });
    assert.equal(missingRes.statusCode, 404);
  });

  it('supports paginated log queries, level filter, and GET /v1/projects/:projectId/agents', async () => {
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });

    await dynamoRepository.putLog('', {
      eventId: 'e1',
      projectId: 'proj-1',
      service: 'api',
      level: 'error',
      message: 'Err 1',
      timestamp: '2026-12-17T10:00:01.000Z'
    });
    await dynamoRepository.putLog('', {
      eventId: 'e2',
      projectId: 'proj-1',
      service: 'api',
      level: 'info',
      message: 'Info 1',
      timestamp: '2026-12-17T10:00:02.000Z'
    });
    await dynamoRepository.putHeartbeat('', {
      agentId: 'agent-1',
      projectId: 'proj-1',
      status: 'healthy',
      connectors: ['docker'],
      timestamp: '2026-12-17T10:00:03.000Z'
    });

    const logsHandler = buildQueryLogsHandler({ config, logger, dynamoRepository });
    const page1 = await logsHandler({
      pathParameters: { projectId: 'proj-1' },
      queryStringParameters: { limit: '1' }
    });
    const body1 = JSON.parse(page1.body);
    assert.equal(body1.count, 1);
    assert.ok(body1.nextToken);

    const errOnly = await logsHandler({
      pathParameters: { projectId: 'proj-1' },
      queryStringParameters: { level: 'error' }
    });
    assert.equal(JSON.parse(errOnly.body).count, 1);

    const agentsHandler = buildQueryAgentsHandler({ config, logger, dynamoRepository });
    const agentsRes = await agentsHandler({ pathParameters: { projectId: 'proj-1' } });
    const agentsBody = JSON.parse(agentsRes.body);
    assert.equal(agentsRes.statusCode, 200);
    assert.equal(agentsBody.count, 1);
    assert.equal(agentsBody.agents[0].agentId, 'agent-1');
  });
});
