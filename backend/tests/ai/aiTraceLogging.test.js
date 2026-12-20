import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildAiAnalysisHandler } from '../../src/handlers/aiAnalysisHandler.js';
import { OllamaProvider } from '../../src/ai/providers/ollamaProvider.js';
import { createAiTraceLogger, sanitizeErrorMessage } from '../../src/ai/utils/aiTraceLogger.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { createStorageProvider } from '../../src/storage/index.js';
import { createAnalysisResultService } from '../../src/core/services/analysisResultService.js';
import { loadAiWorkerConfig, loadBackendConfig } from '../../src/config/env.js';

function createMemoryLogger() {
  const entries = [];
  const push = (level, message, context = {}) => {
    entries.push({ level, message, ...context });
  };
  return {
    entries,
    debug: (m, c) => push('debug', m, c),
    info: (m, c) => push('info', m, c),
    warn: (m, c) => push('warn', m, c),
    error: (m, c) => push('error', m, c)
  };
}

function makeValidPayload(incidentId, eventId) {
  return JSON.stringify({
    incidentId,
    summary: 'Simulated DB pool exhaustion.',
    probableRootCause: {
      statement: 'Pool saturated',
      confidence: 'high',
      reasoning: 'Timeout in logs'
    },
    evidence: [{ eventId, excerpt: 'Pool timeout' }],
    suggestedFixes: ['Increase pool size'],
    relatedServices: ['api'],
    limitations: ['None']
  });
}

function setupBase(overrides = {}) {
  const state = createDynamoMemoryState();
  const dynamoRepository = createDynamoRepository({ memoryState: state });
  const logger = createMemoryLogger();
  const config = loadBackendConfig({
    NODE_ENV: 'test',
    USE_LOCAL_MEMORY_FALLBACK: 'true',
    OLLAMA_ENABLED: 'false'
  });
  const aiConfig = loadAiWorkerConfig({
    AI_PROVIDER: 'gemini',
    AI_FALLBACK_PROVIDER: 'deepseek',
    GEMINI_MODEL: 'gemini-2.5-flash',
    DEEPSEEK_MODEL: 'deepseek-chat',
    GEMINI_API_KEY: 'super-secret-gemini-key-xyz',
    DEEPSEEK_API_KEY: 'super-secret-deepseek-key-abc',
    AI_REQUEST_TIMEOUT_MS: '500',
    AI_MAX_RETRIES: '1',
    ...overrides
  });

  state.incidents.set('inc-trace', {
    incidentId: 'inc-trace',
    projectId: 'proj-trace',
    service: 'api',
    title: 'DB timeout',
    severity: 'error',
    status: 'open',
    firstSeenAt: '2026-12-20T08:00:00.000Z',
    lastSeenAt: '2026-12-20T08:05:00.000Z',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:05:00.000Z'
  });
  state.logs.push({
    eventId: 'evt-trace-1',
    projectId: 'proj-trace',
    service: 'api',
    level: 'error',
    message: 'DB connection failed with Bearer secret-jwt-token-999 and postgres://user:topsecret@db:5432/app',
    timestamp: '2026-12-20T08:04:00.000Z'
  });

  return { state, dynamoRepository, logger, config, aiConfig };
}

describe('Centralized AI Pipeline Diagnostic Logging & Correlation', () => {
  it('1 & 2 & 12 & 13. propagates correlationId end-to-end for Gemini success without logging secrets, prompts, or raw AI responses', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupBase();
    const rawAiText = makeValidPayload('inc-trace', 'evt-trace-1');

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: rawAiText }] } }]
        })
      }),
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    await handler(
      {
        Records: [
          {
            messageId: 'msg-100',
            body: JSON.stringify({
              projectId: 'proj-trace',
              incidentId: 'inc-trace',
              jobId: 'job-100',
              correlationId: 'TRACE-001'
            })
          }
        ]
      },
      { awsRequestId: 'aws-req-99' }
    );

    const events = logger.entries.map((e) => e.event);
    for (const expected of [
      'ai.job_consumption_started',
      'context.retrieval_started',
      'context.retrieval_completed',
      'provider.selected',
      'provider.invocation_started',
      'provider.request_started',
      'provider.response_received',
      'analysis.validation_started',
      'analysis.validation_completed',
      'analysis.persistence_started',
      'analysis.persisted',
      'investigation.completed'
    ]) {
      assert.ok(events.includes(expected), `Expected log event ${expected}`);
    }

    // Every emitted trace event shares correlationId=TRACE-001
    const traced = logger.entries.filter((e) => e.event);
    assert.ok(traced.every((e) => e.correlationId === 'TRACE-001'));

    // Secrets, prompts, and raw AI response content never appear in logs
    const serialized = JSON.stringify(logger.entries);
    assert.ok(!serialized.includes('super-secret-gemini-key-xyz'));
    assert.ok(!serialized.includes('super-secret-deepseek-key-abc'));
    assert.ok(!serialized.includes('secret-jwt-token-999'));
    assert.ok(!serialized.includes('topsecret'));
    assert.ok(!serialized.includes('Simulated DB pool exhaustion.'));
    assert.ok(!serialized.includes('UNTRUSTED LOG EVIDENCE'));
  });

  it('3. logs Gemini authentication failure without fallback', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupBase();
    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-auth', body: JSON.stringify({ projectId: 'proj-trace', incidentId: 'inc-trace', correlationId: 'TRACE-AUTH' }) }]
    });

    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-auth' }]);
    const events = logger.entries.map((e) => e.event);
    assert.ok(events.includes('provider.auth_failed'));
    assert.ok(events.includes('provider.non_retryable_failure'));
    assert.ok(!events.includes('provider.fallback_activated'));
  });

  it('4 & 5. logs Gemini timeout and DeepSeek fallback activation', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupBase();
    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      fetchImpl: async (url) => {
        if (url.includes('generativelanguage.googleapis.com')) {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          throw err;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: makeValidPayload('inc-trace', 'evt-trace-1') } }]
          })
        };
      },
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-fb', body: JSON.stringify({ projectId: 'proj-trace', incidentId: 'inc-trace', correlationId: 'TRACE-FB' }) }]
    });

    assert.deepEqual(res.batchItemFailures, []);
    const events = logger.entries.map((e) => e.event);
    assert.ok(events.includes('provider.timeout'));
    assert.ok(events.includes('provider.retry_scheduled'));
    assert.ok(events.includes('provider.fallback_activated'));
    assert.ok(events.includes('provider.final_selected'));
  });

  it('6. logs Ollama connection failure cleanly', async () => {
    const logger = createMemoryLogger();
    const trace = createAiTraceLogger({
      logger,
      component: 'PROVIDER',
      baseContext: { correlationId: 'TRACE-OLLAMA' }
    });
    const ollama = new OllamaProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5-coder:3b',
      maxRetries: 0,
      fetchImpl: async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
      }
    });

    await assert.rejects(() => ollama.generateWithMeta('prompt', trace));
    const netLog = logger.entries.find((e) => e.event === 'provider.network_error');
    assert.ok(netLog);
    assert.equal(netLog.correlationId, 'TRACE-OLLAMA');
  });

  it('7. logs context retrieval failure and empty context detection', async () => {
    const { logger, config, aiConfig } = setupBase();
    const failingRepo = {
      async getAnalysisResultsByIncidentId() { return []; },
      async getIncidentById() { return { incidentId: 'inc-trace', projectId: 'proj-trace', service: 'api' }; },
      async queryProjectLogs() { throw new Error('DB read error'); },
      async queryProjectIncidents() { return []; }
    };

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository: failingRepo,
      skipProductionValidation: true,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-ctx', body: JSON.stringify({ projectId: 'proj-trace', incidentId: 'inc-trace', correlationId: 'TRACE-CTX' }) }]
    });

    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-ctx' }]);
    const events = logger.entries.map((e) => e.event);
    assert.ok(events.includes('context.logs_fetch_failed'));
    assert.ok(events.includes('context.empty_detected'));
  });

  it('8 & 9 & 11. logs invalid JSON, hallucinated evidence IDs, and SQS partial batch failure', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupBase();
    let call = 0;
    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      fetchImpl: async () => {
        call += 1;
        if (call === 1) {
          return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'not-json' }] } }] }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: makeValidPayload('inc-trace', 'evt-fake-id') } }]
          })
        };
      },
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-val', body: JSON.stringify({ projectId: 'proj-trace', incidentId: 'inc-trace', correlationId: 'TRACE-VAL' }) }]
    });

    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-val' }]);
    const events = logger.entries.map((e) => e.event);
    assert.ok(events.includes('analysis.json_parse_failed'));
    assert.ok(events.includes('analysis.evidence_validation_failed'));
    assert.ok(events.includes('sqs.batch_record_failed'));
  });

  it('10. logs SQLite persistence failure cleanly', async () => {
    const logger = createMemoryLogger();
    const storage = createStorageProvider({
      storageProvider: 'sqlite',
      sqliteDbPath: ':memory:',
      localEvidenceDir: ''
    });
    const service = createAnalysisResultService({
      dynamoRepository: storage.dataRepository,
      config: { storageProvider: 'sqlite', isProduction: false, useLocalMemoryFallback: false },
      logger
    });

    // Incident does not exist in DB -> NotFoundError logged as analysis.persistence_failed
    await assert.rejects(() =>
      service.submitAnalysisResult('missing-inc', {
        incidentId: 'missing-inc',
        correlationId: 'TRACE-SQLITE',
        summary: 'Summary',
        probableRootCause: { statement: 'Root', confidence: 'medium', reasoning: 'Why' },
        evidence: [{ eventId: 'e1', excerpt: 'err' }],
        suggestedFixes: ['Fix'],
        relatedServices: ['api'],
        limitations: ['None'],
        model: 'qwen2.5-coder:3b',
        provider: 'ollama'
      })
    );

    const failLog = logger.entries.find((e) => e.event === 'analysis.persistence_failed');
    assert.ok(failLog);
    assert.equal(failLog.correlationId, 'TRACE-SQLITE');
    assert.equal(failLog.storage, 'sqlite');
    storage.close();
  });

  it('12. sanitizeErrorMessage strips Bearer, x-goog-api-key, AWS keys, and DB URLs', () => {
    const raw =
      'Failed with Bearer abc.def.ghi x-goog-api-key=AIzaSySecret123 AKIAIOSFODNN7EXAMPLE postgres://admin:pw123@host:5432/db';
    const clean = sanitizeErrorMessage(raw);
    assert.ok(!clean.includes('abc.def.ghi'));
    assert.ok(!clean.includes('AIzaSySecret123'));
    assert.ok(!clean.includes('AKIAIOSFODNN7EXAMPLE'));
    assert.ok(!clean.includes('pw123'));
  });
});
