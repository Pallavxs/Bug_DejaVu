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

  it('filters logs by source, container, and search query on backend and returns source facets', async () => {
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });

    await dynamoRepository.putLog('', {
      eventId: 'evt-d1',
      projectId: 'proj-src',
      source: 'docker',
      service: 'api',
      containerId: '09f35b21ed9c',
      level: 'warn',
      message: 'Redis cluster warning',
      timestamp: '2026-12-20T10:00:01.000Z',
      metadata: { containerName: 'thronet-server', stream: 'stdout' }
    });
    await dynamoRepository.putLog('', {
      eventId: 'evt-r1',
      projectId: 'proj-src',
      source: 'railway',
      service: 'terrific-youthfulness',
      level: 'error',
      message: 'Socket closed unexpectedly',
      timestamp: '2026-12-20T10:00:02.000Z',
      metadata: {
        projectName: 'refreshing-alignment',
        deploymentId: '5c99f442-b155',
        deploymentStatus: 'SUCCESS'
      }
    });

    const logsHandler = buildQueryLogsHandler({ config, logger, dynamoRepository });

    const dockerRes = await logsHandler({
      pathParameters: { projectId: 'proj-src' },
      queryStringParameters: { source: 'docker' }
    });
    const dockerBody = JSON.parse(dockerRes.body);
    assert.equal(dockerRes.statusCode, 200);
    assert.equal(dockerBody.source, 'docker');
    assert.equal(dockerBody.count, 1);
    assert.equal(dockerBody.logs[0].source, 'docker');
    assert.equal(dockerBody.logs[0].containerName, 'thronet-server');
    assert.equal(dockerBody.facets.countsBySource.all, 2);
    assert.equal(dockerBody.facets.countsBySource.docker, 1);
    assert.equal(dockerBody.facets.countsBySource.railway, 1);

    const railwayRes = await logsHandler({
      pathParameters: { projectId: 'proj-src' },
      queryStringParameters: { source: 'railway' }
    });
    const railwayBody = JSON.parse(railwayRes.body);
    assert.equal(railwayBody.count, 1);
    assert.equal(railwayBody.logs[0].source, 'railway');
    assert.equal(railwayBody.logs[0].deploymentId, '5c99f442-b155');
    assert.equal(railwayBody.logs[0].projectName, 'refreshing-alignment');

    const containerRes = await logsHandler({
      pathParameters: { projectId: 'proj-src' },
      queryStringParameters: { container: 'thronet-server' }
    });
    assert.equal(JSON.parse(containerRes.body).count, 1);

    const searchRes = await logsHandler({
      pathParameters: { projectId: 'proj-src' },
      queryStringParameters: { search: '5c99f442' }
    });
    assert.equal(JSON.parse(searchRes.body).count, 1);
    assert.equal(JSON.parse(searchRes.body).logs[0].eventId, 'evt-r1');

    const badSourceRes = await logsHandler({
      pathParameters: { projectId: 'proj-src' },
      queryStringParameters: { source: 'invalid-source' }
    });
    assert.equal(badSourceRes.statusCode, 400);
  });
});
