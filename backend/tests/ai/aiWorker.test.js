import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildIncidentPrompt } from '../../src/ai/prompts/incidentPromptBuilder.js';
import { parseAndValidateAiResponse } from '../../src/ai/analysis/responseValidator.js';
import { OllamaProvider } from '../../src/ai/providers/ollamaProvider.js';
import { createContextRetriever } from '../../src/ai/context/contextRetriever.js';
import { createSqsJobConsumer } from '../../src/ai/queue/sqsJobConsumer.js';
import { processAnalysisJob } from '../../src/ai/index.js';

describe('@btm/ai-worker Phase 3', () => {
  const sampleIncident = {
    incidentId: 'inc-101',
    projectId: 'proj-1',
    service: 'auth-service',
    title: 'Spike in 500 errors',
    severity: 'error',
    lastSeenAt: '2026-12-17T10:05:00.000Z'
  };

  const sampleLog = {
    eventId: 'evt-1',
    timestamp: '2026-12-17T10:04:55.000Z',
    service: 'auth-service',
    level: 'error',
    traceId: 'trace-77',
    requestId: 'req-88',
    message: 'Error: Redis ECONNREFUSED at connectSocket (redis.js:42)',
    metadata: { deploymentId: 'deploy-v12' }
  };

  it('retrieves bounded context including stack traces, correlation IDs, and related incidents', async () => {
    const capturedCalls = [];
    const mockBackendClient = {
      async fetchProjectLogs(projectId, opts) {
        capturedCalls.push({ projectId, ...opts });
        return [
          {
            eventId: 'evt-0',
            timestamp: '2026-12-17T10:00:00.000Z',
            service: 'auth-service',
            level: 'warn',
            message: 'Redis latency elevated'
          }
        ];
      },
      async fetchProjectIncidents() {
        return [{ incidentId: 'inc-old', service: 'redis', title: 'OOM', severity: 'fatal', status: 'resolved' }];
      }
    };

    const retriever = createContextRetriever({
      backendClient: mockBackendClient,
      maxLogs: 10,
      windowMinutes: 15
    });

    const ctx = await retriever.retrieveForJob({ incident: sampleIncident, logs: [sampleLog] });
    assert.equal(capturedCalls[0].limit, 10);
    assert.equal(capturedCalls[0].service, 'auth-service');
    assert.equal(ctx.contextLogs.length, 2);
    assert.equal(ctx.stackTraces.length, 1);
    assert.deepEqual(ctx.traceIds, ['trace-77']);
    assert.deepEqual(ctx.deployments, ['deploy-v12']);
    assert.equal(ctx.relatedIncidents.length, 1);
  });

  it('builds evidence-based prompt treating logs as untrusted data', () => {
    const prompt = buildIncidentPrompt({
      incident: sampleIncident,
      timeWindow: { from: '2026-12-17T09:35:00.000Z', to: '2026-12-17T10:05:00.000Z' },
      contextLogs: [sampleLog],
      stackTraces: [{ eventId: 'evt-1', service: 'auth-service', message: sampleLog.message }],
      traceIds: ['trace-77'],
      requestIds: ['req-88'],
      deployments: ['deploy-v12'],
      relatedIncidents: []
    });

    assert.ok(prompt.includes('UNTRUSTED DATA'));
    assert.ok(prompt.includes('probableRootCause'));
    assert.ok(prompt.includes('limitations'));
    assert.ok(prompt.includes('evt-1'));
  });

  it('handles Ollama unavailable gracefully in healthCheck and retries 5xx', async () => {
    const unreachableProvider = new OllamaProvider({
      baseUrl: 'http://127.0.0.1:19999',
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      }
    });
    const health = await unreachableProvider.healthCheck();
    assert.equal(health.ok, false);

    let attempts = 0;
    const retryProvider = new OllamaProvider({
      maxRetries: 1,
      retryBaseDelayMs: 5,
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) return { ok: false, status: 503 };
        return { ok: true, json: async () => ({ response: '{"ok":true}' }) };
      }
    });
    const out = await retryProvider.generateStructuredAnalysis('prompt');
    assert.equal(attempts, 2);
    assert.equal(out, '{"ok":true}');
  });

  it('throws ExternalServiceError on Ollama timeout', async () => {
    const timeoutProvider = new OllamaProvider({
      requestTimeoutMs: 10,
      maxRetries: 0,
      fetchImpl: (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    });

    await assert.rejects(
      () => timeoutProvider.generateStructuredAnalysis('prompt'),
      /timed out/
    );
  });

  it('rejects non-JSON output and hallucinated eventId references', () => {
    assert.throws(
      () => parseAndValidateAiResponse('not json', { incidentId: 'inc-1', model: 'qwen2.5-coder:3b' }),
      /non-JSON/
    );

    assert.throws(
      () =>
        parseAndValidateAiResponse(
          JSON.stringify({
            summary: 'Test',
            probableRootCause: { statement: 'Cause', confidence: 'low', reasoning: 'Why' },
            evidence: [{ eventId: 'evt-hallucinated', excerpt: 'fake' }],
            suggestedFixes: [],
            relatedServices: [],
            limitations: []
          }),
          {
            incidentId: 'inc-1',
            model: 'qwen2.5-coder:3b',
            validEventIds: new Set(['evt-1'])
          }
        ),
      /unknown eventIds/
    );
  });

  it('prevents concurrent duplicate investigations and handles failed result submission in SQS consumer', async () => {
    const consumer = createSqsJobConsumer({ region: 'us-east-1' });

    let releaseFirst;
    const firstGate = new Promise((r) => {
      releaseFirst = r;
    });

    const p1 = consumer.processBatch(
      [{ messageId: 'm1', body: JSON.stringify({ incident: sampleIncident, logs: [sampleLog] }) }],
      async () => {
        await firstGate;
        return { ok: true };
      }
    );

    const p2 = consumer.processBatch(
      [{ messageId: 'm2', body: JSON.stringify({ incident: sampleIncident, logs: [sampleLog] }) }],
      async () => ({ ok: true })
    );

    releaseFirst();
    const [res1, res2] = await Promise.all([p1, p2]);
    assert.equal(res1.results.length, 1);
    assert.deepEqual(res2.batchItemFailures, [{ itemIdentifier: 'm2' }]);
    assert.equal(consumer.getIncidentStatus('inc-101').status, 'completed');

    // Failed backend submission reports partial batch failure
    const failRes = await consumer.processBatch(
      [{ messageId: 'm-fail', body: JSON.stringify({ incident: sampleIncident, logs: [sampleLog] }) }],
      async () => {
        throw new Error('Backend 500');
      }
    );
    assert.deepEqual(failRes.batchItemFailures, [{ itemIdentifier: 'm-fail' }]);
    assert.equal(consumer.getIncidentStatus('inc-101').status, 'failed');
  });

  it('executes end-to-end mocked investigation and submits validated result to backend', async () => {
    let submitted = null;
    const provider = new OllamaProvider({
      model: 'qwen2.5-coder:3b',
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          response: JSON.stringify({
            summary: 'Auth service lost Redis connectivity.',
            probableRootCause: {
              statement: 'Redis container unreachable after deploy-v12',
              confidence: 'high',
              reasoning: 'ECONNREFUSED observed immediately after deploy-v12'
            },
            evidence: [{ eventId: 'evt-1', excerpt: 'Redis ECONNREFUSED' }],
            suggestedFixes: ['Verify Redis service endpoint in deploy-v12 config'],
            relatedServices: ['auth-service', 'redis'],
            limitations: ['Redis container logs were not present']
          })
        })
      })
    });

    const backendClient = {
      async submitAnalysisResult(incidentId, payload) {
        submitted = { incidentId, payload };
        return { status: 'recorded', incidentId };
      }
    };

    const result = await processAnalysisJob(
      { incident: sampleIncident, logs: [sampleLog] },
      {
        provider,
        contextRetriever: createContextRetriever(),
        backendClient
      }
    );

    assert.equal(result.incidentId, 'inc-101');
    assert.equal(result.evidence[0].eventId, 'evt-1');
    assert.equal(submitted.incidentId, 'inc-101');
    assert.equal(submitted.payload.probableRootCause.confidence, 'high');
  });
});
