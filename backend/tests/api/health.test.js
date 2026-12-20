import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHealthHandler } from '../../src/handlers/healthHandler.js';
import { loadBackendConfig } from '../../src/config/env.js';

describe('GET /v1/health handler', () => {
  it('returns 200 ok even when Ollama is disabled', async () => {
    const config = loadBackendConfig({ OLLAMA_ENABLED: 'false' });
    const handler = buildHealthHandler({ config });
    const response = await handler();
    const body = JSON.parse(response.body);

    assert.equal(response.statusCode, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.subsystems.ollama.status, 'disabled');
  });

  it('returns 200 ok even when Ollama is enabled but unreachable', async () => {
    const config = loadBackendConfig({
      OLLAMA_ENABLED: 'true',
      OLLAMA_BASE_URL: 'http://127.0.0.1:19999'
    });
    const failingFetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const { createHealthService } = await import('../../src/core/services/healthService.js');
    const healthService = createHealthService({ config, fetchImpl: failingFetch });
    const handler = buildHealthHandler({ config, healthService });

    const response = await handler();
    const body = JSON.parse(response.body);

    assert.equal(response.statusCode, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.subsystems.ollama.status, 'unavailable');
  });

  it('reports local-memory-fallback even when AWS table names exist in local .env', async () => {
    const config = loadBackendConfig({
      USE_LOCAL_MEMORY_FALLBACK: 'true',
      DYNAMO_HEARTBEATS_TABLE: 'btm-heartbeats-dev',
      S3_EVIDENCE_BUCKET: 'btm-evidence-dev'
    });
    const handler = buildHealthHandler({ config });
    const response = await handler();
    const body = JSON.parse(response.body);

    assert.equal(body.persistenceAdapter, 'local-memory-fallback');
    assert.equal(body.awsStatus, 'aws-not-configured');
    assert.equal(body.subsystems.dynamoHeartbeats, 'local-memory-fallback');
    assert.equal(body.subsystems.s3EvidenceBucket, 'local-memory-fallback');
  });
});
