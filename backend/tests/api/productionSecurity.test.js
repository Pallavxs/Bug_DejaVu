import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadBackendConfig, validateProductionConfig } from '../../src/config/env.js';
import { createSecretsProvider } from '../../src/config/secrets.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { buildProjectsHandler } from '../../src/handlers/projectsHandler.js';
import { buildQueryLogsHandler } from '../../src/handlers/queryLogsHandler.js';
import { buildAnalysisResultsHandler } from '../../src/handlers/analysisResultsHandler.js';
import { createLogger } from '../../src/utils/logger.js';

describe('Phase 6: Production Config, Secrets Manager & Project Ownership Isolation', () => {
  const logger = createLogger('test-sec', 'error');

  it('fails fast in production if USE_LOCAL_MEMORY_FALLBACK=true or required AWS vars are missing', () => {
    const fallbackProd = loadBackendConfig({
      NODE_ENV: 'production',
      USE_LOCAL_MEMORY_FALLBACK: 'true',
      SQS_LOG_QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/123/q'
    });
    assert.throws(() => validateProductionConfig(fallbackProd, ['sqsLogQueueUrl']), /forbidden in production/);

    const missingVarProd = loadBackendConfig({
      NODE_ENV: 'production',
      USE_LOCAL_MEMORY_FALLBACK: 'false'
    });
    assert.throws(() => validateProductionConfig(missingVarProd, ['sqsLogQueueUrl']), /Missing required production/);
  });

  it('loads and caches secrets from Secrets Manager with TTL', async () => {
    let smCalls = 0;
    const mockSmClient = {
      async send() {
        smCalls += 1;
        return { SecretString: JSON.stringify({ apiKey: `rotated-key-${smCalls}` }) };
      }
    };

    const provider = createSecretsProvider({
      region: 'us-east-1',
      smClient: mockSmClient,
      cacheTtlMs: 5000
    });

    const first = await provider.getSecretString('arn:aws:secretsmanager:us-east-1:123:secret:agent');
    const second = await provider.getSecretString('arn:aws:secretsmanager:us-east-1:123:secret:agent');
    assert.equal(first, 'rotated-key-1');
    assert.equal(second, 'rotated-key-1');
    assert.equal(smCalls, 1);

    provider.clearCache();
    const rotated = await provider.getSecretString('arn:aws:secretsmanager:us-east-1:123:secret:agent');
    assert.equal(rotated, 'rotated-key-2');
    assert.equal(smCalls, 2);
  });

  it('enforces Cognito JWT auth and blocks cross-project access by other users (403)', async () => {
    const config = loadBackendConfig({
      NODE_ENV: 'development',
      USE_LOCAL_MEMORY_FALLBACK: 'true',
      REQUIRE_USER_AUTH: 'true'
    });
    const memoryState = createDynamoMemoryState();
    const dynamoRepository = createDynamoRepository({ region: 'us-east-1', memoryState });

    const projectsHandler = buildProjectsHandler({ config, logger, dynamoRepository });
    const logsHandler = buildQueryLogsHandler({ config, logger, dynamoRepository });
    const analysisHandler = buildAnalysisResultsHandler({ config, logger, dynamoRepository });

    // Unauthenticated request fails closed (401)
    const unauthRes = await projectsHandler({ httpMethod: 'GET' });
    assert.equal(unauthRes.statusCode, 401);

    // User A creates project
    const createRes = await projectsHandler({
      httpMethod: 'POST',
      requestContext: { authorizer: { jwt: { claims: { sub: 'user-a' } } } },
      body: JSON.stringify({ projectId: 'proj-a', name: 'User A App' })
    });
    assert.equal(createRes.statusCode, 201);

    await dynamoRepository.putIncident('', {
      incidentId: 'inc-a',
      projectId: 'proj-a',
      service: 'api',
      title: 'Err',
      severity: 'error',
      status: 'open'
    });

    // User B tries to access User A's logs -> 403 Forbidden
    const crossLogsRes = await logsHandler({
      requestContext: { authorizer: { jwt: { claims: { sub: 'user-b' } } } },
      pathParameters: { projectId: 'proj-a' },
      queryStringParameters: {}
    });
    assert.equal(crossLogsRes.statusCode, 403);

    // User B tries to access User A's analysis results -> 403 Forbidden
    const crossAnalysisRes = await analysisHandler({
      httpMethod: 'GET',
      requestContext: { authorizer: { jwt: { claims: { sub: 'user-b' } } } },
      pathParameters: { incidentId: 'inc-a' }
    });
    assert.equal(crossAnalysisRes.statusCode, 403);

    // User A can access own logs -> 200 OK
    const ownerLogsRes = await logsHandler({
      requestContext: { authorizer: { jwt: { claims: { sub: 'user-a' } } } },
      pathParameters: { projectId: 'proj-a' },
      queryStringParameters: {}
    });
    assert.equal(ownerLogsRes.statusCode, 200);
  });
});
