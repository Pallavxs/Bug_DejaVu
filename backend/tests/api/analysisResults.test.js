import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { buildAnalysisResultsHandler } from '../../src/handlers/analysisResultsHandler.js';

describe('Phase 3: POST /v1/internal/incidents/:incidentId/analysis-results', () => {
  const config = loadBackendConfig({
    BTM_AGENT_API_KEY: 'agent-only-key',
    BTM_WORKER_API_KEY: 'worker-secret-key',
    USE_LOCAL_MEMORY_FALLBACK: 'true'
  });
  const logger = createLogger('test-analysis-results', 'error');

  const validBody = {
    incidentId: 'inc-1',
    summary: 'Redis connection pool exhausted during spike.',
    probableRootCause: {
      statement: 'Redis maxclients limit reached',
      confidence: 'medium',
      reasoning: 'Multiple ECONNREFUSED logs on auth-service'
    },
    evidence: [{ eventId: 'evt-1', excerpt: 'Redis ECONNREFUSED' }],
    suggestedFixes: ['Increase Redis maxclients and pool timeout'],
    relatedServices: ['auth-service', 'redis'],
    limitations: ['Redis server metrics not included'],
    model: 'qwen2.5-coder:3b',
    idempotencyKey: 'job-inc-1-v1'
  };

  it('rejects agent key and missing credentials with 401', async () => {
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1' });
    const handler = buildAnalysisResultsHandler({ config, logger, dynamoRepository });

    const missingRes = await handler({
      headers: {},
      pathParameters: { incidentId: 'inc-1' },
      body: JSON.stringify(validBody)
    });
    assert.equal(missingRes.statusCode, 401);

    const agentKeyRes = await handler({
      headers: { 'x-agent-key': 'agent-only-key' },
      pathParameters: { incidentId: 'inc-1' },
      body: JSON.stringify(validBody)
    });
    assert.equal(agentKeyRes.statusCode, 401);
  });

  it('persists analysis result idempotently and updates incident status', async () => {
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });
    await dynamoRepository.putIncident('', {
      incidentId: 'inc-1',
      projectId: 'proj-1',
      service: 'auth-service',
      title: 'Redis errors',
      severity: 'error',
      status: 'open'
    });

    const handler = buildAnalysisResultsHandler({ config, logger, dynamoRepository });

    const res1 = await handler({
      headers: { 'x-worker-key': 'worker-secret-key' },
      pathParameters: { incidentId: 'inc-1' },
      body: JSON.stringify(validBody)
    });
    const body1 = JSON.parse(res1.body);
    assert.equal(res1.statusCode, 201);
    assert.equal(body1.status, 'recorded');
    assert.equal(memoryState.incidents.get('inc-1').status, 'analyzed');
    assert.equal(memoryState.incidents.get('inc-1').aiJobStatus, 'completed');

    // Duplicate submission with same idempotencyKey returns 200 duplicate without duplicating
    const res2 = await handler({
      headers: { 'x-worker-key': 'worker-secret-key' },
      pathParameters: { incidentId: 'inc-1' },
      body: JSON.stringify(validBody)
    });
    const body2 = JSON.parse(res2.body);
    assert.equal(res2.statusCode, 200);
    assert.equal(body2.duplicate, true);
    assert.equal(memoryState.analysisResults.size, 1);

    // Public GET retrieval returns persisted analysis result
    const getRes = await handler({
      httpMethod: 'GET',
      pathParameters: { incidentId: 'inc-1' }
    });
    const getBody = JSON.parse(getRes.body);
    assert.equal(getRes.statusCode, 200);
    assert.equal(getBody.count, 1);
    assert.equal(getBody.latest.incidentId, 'inc-1');
  });
});
