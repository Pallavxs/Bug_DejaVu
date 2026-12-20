import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildHealthHandler } from '../../src/handlers/healthHandler.js';
import { createHealthService } from '../../src/core/services/healthService.js';
import { loadBackendConfig } from '../../src/config/env.js';
import { createStorageProvider } from '../../src/storage/index.js';

describe('GET /v1/health handler', () => {
  it('returns 200 ok even when Ollama is disabled', async () => {
    const config = loadBackendConfig({ OLLAMA_ENABLED: 'false' });
    const handler = buildHealthHandler({ config });
    const response = await handler();
    const body = JSON.parse(response.body);

    assert.equal(response.statusCode, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.subsystems.ollama.status, 'disabled');
    assert.equal(body.services.ollama.connectionStatus, 'disabled');
  });

  it('returns 200 ok even when Ollama is enabled but unreachable', async () => {
    const config = loadBackendConfig({
      OLLAMA_ENABLED: 'true',
      OLLAMA_BASE_URL: 'http://127.0.0.1:19999'
    });
    const failingFetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const healthService = createHealthService({ config, fetchImpl: failingFetch, env: {} });
    const handler = buildHealthHandler({ config, healthService });

    const response = await handler();
    const body = JSON.parse(response.body);

    assert.equal(response.statusCode, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.subsystems.ollama.status, 'unavailable');
    assert.equal(body.services.ollama.connectionStatus, 'disconnected');
    assert.equal(body.services.ollama.healthStatus, 'unavailable');
    assert.match(body.services.ollama.error, /ECONNREFUSED/);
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

  it('probes live SQLite database, runtime stats, AI model availability, and honors Not Configured defaults', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-health-sqlite-'));
    const dbPath = path.join(tmpDir, 'btm.db');
    const evidenceDir = path.join(tmpDir, 'evidence');
    const env = {
      STORAGE_PROVIDER: 'sqlite',
      SQLITE_DB_PATH: dbPath,
      LOCAL_EVIDENCE_DIR: evidenceDir,
      OLLAMA_ENABLED: 'true',
      OLLAMA_MODEL: 'qwen2.5-coder:3b',
      LOG_LEVEL: 'info',
      LOG_TTL_DAYS: '30',
      BTM_AGENT_API_KEY: 'super-secret-agent-token',
      BTM_WORKER_API_KEY: 'super-secret-worker-token'
    };

    const config = loadBackendConfig(env);
    const storage = createStorageProvider(config);

    try {
      await storage.dataRepository.putProject('', {
        projectId: 'p-h1',
        name: 'Health Test App',
        environment: 'dev',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z'
      });
      await storage.dataRepository.putLog('', {
        eventId: 'evt-h1',
        projectId: 'p-h1',
        source: 'docker',
        service: 'api',
        level: 'info',
        message: 'Booted',
        timestamp: '2026-12-20T10:00:01.000Z',
        agentId: 'a1'
      });

      const mockFetch = async (url) => {
        if (url.endsWith('/api/tags')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ models: [{ name: 'qwen2.5-coder:3b' }] })
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      };

      const healthService = createHealthService({
        config,
        fetchImpl: mockFetch,
        sqliteDb: storage.sqliteDb,
        env
      });
      const handler = buildHealthHandler({ config, healthService });
      const res = await handler({ queryStringParameters: {} });
      const body = JSON.parse(res.body);

      assert.equal(res.statusCode, 200);
      assert.equal(body.services.database.connectionStatus, 'connected');
      assert.equal(body.services.database.healthStatus, 'healthy');
      assert.equal(typeof body.services.database.responseTimeMs, 'number');
      assert.equal(body.logging.storageStats.totalLogs, 1);
      assert.equal(body.logging.storageStats.totalProjects, 1);

      // Ollama model confirmed available
      assert.equal(body.services.ollama.connectionStatus, 'connected');
      assert.equal(body.services.ollama.healthStatus, 'healthy');
      assert.equal(body.ai.ollama.modelAvailable, true);

      // Unconfigured services never report Connected or Healthy
      assert.equal(body.services.aws.connectionStatus, 'not_configured');
      assert.equal(body.services.redis.connectionStatus, 'not_configured');
      assert.equal(body.services.mongodb.connectionStatus, 'not_configured');
      assert.equal(body.services.gemini.connectionStatus, 'not_configured');
      assert.equal(body.services.deepseek.connectionStatus, 'not_configured');

      // System & logging diagnostics populated with real runtime data
      assert.equal(body.system.nodeVersion, process.version);
      assert.ok(body.system.memory.rssBytes > 0);
      assert.ok(body.system.cpu.cores >= 1);
      assert.equal(body.logging.retentionDays, 30);

      // No secret values leaked anywhere in payload
      const rawJson = JSON.stringify(body);
      assert.ok(!rawJson.includes('super-secret-agent-token'));
      assert.ok(!rawJson.includes('super-secret-worker-token'));
    } finally {
      storage.close();
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    }
  });

  it('probes Gemini and DeepSeek on deep=true, reports failures honestly, and redacts leaked secrets in error messages', async () => {
    const env = {
      STORAGE_PROVIDER: 'aws',
      AWS_REGION: 'us-east-1',
      DYNAMO_LOGS_TABLE: 'btm-logs',
      DYNAMO_HEARTBEATS_TABLE: 'btm-heartbeats',
      SQS_LOG_QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/123/logs',
      S3_EVIDENCE_BUCKET: 'btm-ev',
      OLLAMA_ENABLED: 'false',
      GEMINI_API_KEY: 'gemini-secret-xyz',
      GEMINI_MODEL: 'gemini-2.5-flash',
      DEEPSEEK_API_KEY: 'deepseek-secret-xyz',
      DEEPSEEK_MODEL: 'deepseek-chat'
    };
    const config = loadBackendConfig(env);

    const failingAwsClient = {
      async send() {
        throw new Error('AccessDenied with Bearer secret-aws-token');
      }
    };

    const mockFetch = async (url) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ name: 'models/gemini-2.5-flash' }) };
      }
      if (url.includes('api.deepseek.com')) {
        return { ok: false, status: 401, json: async () => ({}) };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    };

    const healthService = createHealthService({
      config,
      fetchImpl: mockFetch,
      env,
      dynamoClient: failingAwsClient,
      sqsClient: failingAwsClient,
      s3Client: failingAwsClient
    });
    const handler = buildHealthHandler({ config, healthService });
    const res = await handler({ queryStringParameters: { deep: 'true' } });
    const body = JSON.parse(res.body);

    assert.equal(body.probeMode, 'deep');
    assert.equal(body.status, 'degraded');
    assert.equal(body.services.database.healthStatus, 'unavailable');
    assert.equal(body.services.aws.healthStatus, 'degraded');
    assert.equal(body.services.gemini.connectionStatus, 'connected');
    assert.equal(body.services.gemini.healthStatus, 'healthy');
    assert.equal(body.services.deepseek.connectionStatus, 'disconnected');
    assert.equal(body.services.deepseek.healthStatus, 'unavailable');

    const rawJson = JSON.stringify(body);
    assert.ok(!rawJson.includes('gemini-secret-xyz'));
    assert.ok(!rawJson.includes('deepseek-secret-xyz'));
    assert.ok(!rawJson.includes('secret-aws-token'));
  });
});
