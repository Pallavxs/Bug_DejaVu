import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildAiAnalysisHandler } from '../../src/handlers/aiAnalysisHandler.js';
import { createDynamoMemoryState, createDynamoRepository } from '../../src/storage/aws/dynamoRepository.js';
import { loadAiWorkerConfig, loadBackendConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/utils/logger.js';

function makeValidAiPayload(incidentId, eventId, overrides = {}) {
  return JSON.stringify({
    incidentId,
    summary: 'Database pool exhausted under burst load.',
    probableRootCause: {
      statement: 'Connection pool limit reached',
      confidence: 'high',
      reasoning: 'Log event confirms pool timeout'
    },
    evidence: [{ eventId, excerpt: 'Pool timeout' }],
    suggestedFixes: ['Increase pool max connections'],
    relatedServices: ['orders-api'],
    limitations: ['No DB CPU metrics available'],
    ...overrides
  });
}

function setupMemoryEnv() {
  const state = createDynamoMemoryState();
  const dynamoRepository = createDynamoRepository({ memoryState: state });
  const logger = createLogger('test-ai-lambda', 'error');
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
    AI_REQUEST_TIMEOUT_MS: '500',
    AI_MAX_RETRIES: '1'
  });

  const incident = {
    incidentId: 'inc-1',
    projectId: 'proj-1',
    service: 'orders-api',
    title: 'DB pool exhausted',
    severity: 'error',
    status: 'open',
    firstSeenAt: '2026-12-20T08:00:00.000Z',
    lastSeenAt: '2026-12-20T08:05:00.000Z',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:05:00.000Z'
  };
  state.incidents.set('inc-1', incident);
  state.logs.push({
    eventId: 'evt-1',
    projectId: 'proj-1',
    service: 'orders-api',
    level: 'error',
    message: 'DB Pool timeout with Bearer secret-token-123',
    timestamp: '2026-12-20T08:04:00.000Z'
  });

  return { state, dynamoRepository, logger, config, aiConfig };
}

function makeSecretsMock(values = { gemini: 'gem-key', deepseek: 'ds-key' }) {
  return {
    async getSecretString(arn, fallback) {
      if (arn && arn.includes('gemini')) return values.gemini;
      if (arn && arn.includes('deepseek')) return values.deepseek;
      return fallback || values.gemini;
    }
  };
}

describe('AWS AI Analysis Lambda Handler (SQS -> Gemini/DeepSeek -> DynamoDB)', () => {
  it('1 & 3 & 10 & 15. processes valid SQS message with Gemini, redacts secrets, persists metadata, and works without Ollama', async () => {
    const { state, dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    let capturedPrompt = '';

    const fetchMock = async (url, opts) => {
      assert.ok(url.includes('generativelanguage.googleapis.com'));
      assert.equal(opts.headers['x-goog-api-key'], 'gem-key');
      capturedPrompt = JSON.parse(opts.body).contents[0].parts[0].text;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: makeValidAiPayload('inc-1', 'evt-1') }] } }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 }
        })
      };
    };

    const handler = buildAiAnalysisHandler({
      config: { ...config, geminiApiKeySecretArn: 'arn:aws:secretsmanager:us-east-1:1:secret:gemini' },
      aiConfig,
      dynamoRepository,
      secretsProvider: makeSecretsMock(),
      fetchImpl: fetchMock,
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [
        {
          messageId: 'msg-1',
          body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-1', correlationId: 'corr-1' })
        }
      ]
    });

    assert.deepEqual(res.batchItemFailures, []);
    assert.ok(!capturedPrompt.includes('secret-token-123'));
    assert.ok(capturedPrompt.includes('[REDACTED]'));

    const saved = await dynamoRepository.getAnalysisResultsByIncidentId('', 'inc-1');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].provider, 'gemini');
    assert.equal(saved[0].model, 'gemini-2.5-flash');
    assert.equal(saved[0].fallbackUsed, false);
    assert.deepEqual(saved[0].tokenUsage, { inputTokens: 100, outputTokens: 50, totalTokens: 150 });
    assert.equal(state.incidents.get('inc-1').aiJobStatus, 'completed');
  });

  it('2. returns batchItemFailures for invalid SQS payload', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      secretsProvider: makeSecretsMock(),
      skipProductionValidation: true,
      logger
    });

    const res = await handler({
      Records: [
        { messageId: 'msg-bad-json', body: '{not-json' },
        { messageId: 'msg-no-id', body: JSON.stringify({ projectId: 'proj-1' }) }
      ]
    });

    assert.deepEqual(res.batchItemFailures, [
      { itemIdentifier: 'msg-bad-json' },
      { itemIdentifier: 'msg-no-id' }
    ]);
  });

  it('4. falls back to DeepSeek when Gemini times out', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    let geminiCalls = 0;
    let deepseekCalls = 0;

    const fetchMock = async (url) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        geminiCalls += 1;
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      deepseekCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: makeValidAiPayload('inc-1', 'evt-1') } }],
          usage: { prompt_tokens: 90, completion_tokens: 40, total_tokens: 130 }
        })
      };
    };

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      secretsProvider: makeSecretsMock(),
      fetchImpl: fetchMock,
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-fb', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-fb' }) }]
    });

    assert.deepEqual(res.batchItemFailures, []);
    assert.equal(geminiCalls, 2); // 1 initial + 1 retry
    assert.equal(deepseekCalls, 1);

    const saved = await dynamoRepository.getAnalysisResultsByIncidentId('', 'inc-1');
    assert.equal(saved[0].provider, 'deepseek');
    assert.equal(saved[0].model, 'deepseek-chat');
    assert.equal(saved[0].fallbackUsed, true);
    assert.equal(saved[0].retryCount, 1);
  });

  it('5. fails fast on Gemini authentication failure without retrying or falling back', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    let geminiCalls = 0;
    let deepseekCalls = 0;

    const fetchMock = async (url) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        geminiCalls += 1;
        return { ok: false, status: 401, json: async () => ({}) };
      }
      deepseekCalls += 1;
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      secretsProvider: makeSecretsMock(),
      fetchImpl: fetchMock,
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-auth', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-auth' }) }]
    });

    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-auth' }]);
    assert.equal(geminiCalls, 1);
    assert.equal(deepseekCalls, 0);
  });

  it('6 & 7 & 8 & 9. rejects DeepSeek failure, malformed JSON, empty summary, and hallucinated evidence', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    const responses = [
      // Malformed JSON from Gemini, then 500 from DeepSeek (twice)
      { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'not-json' }] } }] }) },
      { ok: false, status: 500, json: async () => ({}) },
      { ok: false, status: 500, json: async () => ({}) },
      // Empty summary from Gemini, then hallucinated eventId from DeepSeek
      { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: makeValidAiPayload('inc-1', 'evt-1', { summary: '   ' }) }] } }] }) },
      { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: makeValidAiPayload('inc-1', 'evt-hallucinated') } }] }) }
    ];
    let idx = 0;

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      secretsProvider: makeSecretsMock(),
      fetchImpl: async () => responses[idx++],
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res1 = await handler({
      Records: [{ messageId: 'msg-malformed', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-m' }) }]
    });
    assert.deepEqual(res1.batchItemFailures, [{ itemIdentifier: 'msg-malformed' }]);

    const res2 = await handler({
      Records: [{ messageId: 'msg-hallucinated', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-h' }) }]
    });
    assert.deepEqual(res2.batchItemFailures, [{ itemIdentifier: 'msg-hallucinated' }]);

    const saved = await dynamoRepository.getAnalysisResultsByIncidentId('', 'inc-1');
    assert.equal(saved.length, 0);
  });

  it('11. retries SQS message when persistence fails', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    const failingRepo = {
      ...dynamoRepository,
      async putAnalysisResultIdempotent() {
        throw new Error('DynamoDB ProvisionedThroughputExceededException');
      }
    };

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository: failingRepo,
      secretsProvider: makeSecretsMock(),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: makeValidAiPayload('inc-1', 'evt-1') }] } }] })
      }),
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [{ messageId: 'msg-db-err', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-db' }) }]
    });

    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-db-err' }]);
  });

  it('12 & 13 & 14. handles duplicate deliveries idempotently and returns partial batch failures for mixed records', async () => {
    const { dynamoRepository, logger, config, aiConfig } = setupMemoryEnv();
    let providerCalls = 0;

    const handler = buildAiAnalysisHandler({
      config,
      aiConfig,
      dynamoRepository,
      secretsProvider: makeSecretsMock(),
      fetchImpl: async () => {
        providerCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: makeValidAiPayload('inc-1', 'evt-1') }] } }] })
        };
      },
      skipProductionValidation: true,
      retryBaseDelayMs: 5,
      logger
    });

    const res = await handler({
      Records: [
        { messageId: 'msg-ok', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-same' }) },
        { messageId: 'msg-dup', body: JSON.stringify({ projectId: 'proj-1', incidentId: 'inc-1', jobId: 'job-same' }) },
        { messageId: 'msg-invalid', body: JSON.stringify({ projectId: 'proj-1' }) }
      ]
    });

    assert.equal(providerCalls, 1);
    assert.deepEqual(res.batchItemFailures, [{ itemIdentifier: 'msg-invalid' }]);
  });
});
