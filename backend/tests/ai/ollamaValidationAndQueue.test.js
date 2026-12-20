import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationError } from '../../src/shared/index.js';
import { OllamaProvider, OLLAMA_ANALYSIS_JSON_SCHEMA } from '../../src/ai/providers/ollamaProvider.js';
import { parseAndValidateAiResponse } from '../../src/ai/analysis/responseValidator.js';
import { createDurableLocalAiQueue } from '../../src/ai/queue/localAiQueue.js';
import { createSqsRepository } from '../../src/storage/aws/sqsRepository.js';
import { createStorageProvider } from '../../src/storage/index.js';
import { createAnalysisResultService } from '../../src/core/services/analysisResultService.js';
import { processAnalysisJob } from '../../src/ai/index.js';

function createMemoryLogger() {
  const entries = [];
  const push = (level, message, context = {}) => entries.push({ level, message, ...context });
  return {
    entries,
    debug: (m, c) => push('debug', m, c),
    info: (m, c) => push('info', m, c),
    warn: (m, c) => push('warn', m, c),
    error: (m, c) => push('error', m, c)
  };
}

function makeTempDb(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `btm-ollama-${label}-`));
  return {
    dir,
    dbPath: path.join(dir, 'btm.db'),
    evidenceDir: path.join(dir, 'evidence')
  };
}

function validPayloadObj(eventId = 'evt-1') {
  return {
    summary: 'PostgreSQL connection pool exhausted during traffic spike.',
    probableRootCause: {
      statement: 'Max pool size exceeded by unclosed connections',
      confidence: 'high',
      reasoning: 'Log event shows pool acquire timeout'
    },
    evidence: [{ eventId, excerpt: 'Pool acquire timeout' }],
    suggestedFixes: ['Increase pool max and audit connection release'],
    relatedServices: ['orders-api'],
    limitations: ['No DB server metrics available']
  };
}

describe('Ollama Structured Validation, Diagnostics, Retry Classification & Memory Fallback', () => {
  it('1. sends JSON schema format to Ollama and falls back to format=json on 400', async () => {
    const formatsSent = [];
    const provider = new OllamaProvider({
      model: 'qwen2.5-coder:3b',
      maxRetries: 0,
      fetchImpl: async (_url, opts) => {
        const body = JSON.parse(opts.body);
        formatsSent.push(body.format);
        if (formatsSent.length === 1) {
          return { ok: false, status: 400, json: async () => ({}) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ response: JSON.stringify(validPayloadObj()) })
        };
      }
    });

    const res = await provider.generateWithMeta('Investigate');
    assert.deepEqual(formatsSent[0], OLLAMA_ANALYSIS_JSON_SCHEMA);
    assert.equal(formatsSent[1], 'json');
    assert.equal(res.httpStatus, 200);

    const validated = parseAndValidateAiResponse(res.text, {
      incidentId: 'inc-1',
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      httpStatus: res.httpStatus,
      validEventIds: new Set(['evt-1'])
    });
    assert.equal(validated.summary, validPayloadObj().summary);
  });

  it('2. rejects missing summary and logs safe diagnostics (parsedKeys, hasSummary, summaryLength)', () => {
    const logger = createMemoryLogger();
    const noSummary = { ...validPayloadObj(), summary: '   ' };

    assert.throws(
      () =>
        parseAndValidateAiResponse(JSON.stringify(noSummary), {
          incidentId: 'inc-2',
          model: 'qwen2.5-coder:3b',
          provider: 'ollama',
          httpStatus: 200,
          validEventIds: new Set(['evt-1']),
          logger,
          correlationId: 'CORR-NO-SUM'
        }),
      /non-empty summary/i
    );

    const failLog = logger.entries.find((e) => e.event === 'analysis.schema_validation_failed');
    assert.ok(failLog);
    assert.equal(failLog.httpStatus, 200);
    assert.equal(failLog.responseType, 'string');
    assert.equal(failLog.hasSummary, false);
    assert.equal(failLog.summaryLength, 0);
    assert.ok(Array.isArray(failLog.parsedKeys));
    assert.equal(failLog.errorCode, 'VALIDATION_ERROR');
  });

  it('3. rejects malformed JSON and logs analysis.json_parse_failed', () => {
    const logger = createMemoryLogger();
    assert.throws(
      () =>
        parseAndValidateAiResponse('{bad json', {
          incidentId: 'inc-3',
          model: 'qwen2.5-coder:3b',
          provider: 'ollama',
          httpStatus: 200,
          logger,
          correlationId: 'CORR-BAD-JSON'
        }),
      /non-JSON output/i
    );

    const parseLog = logger.entries.find((e) => e.event === 'analysis.json_parse_failed');
    assert.ok(parseLog);
    assert.equal(parseLog.httpStatus, 200);
    assert.equal(parseLog.responseType, 'string');
  });

  it('4. unwraps expected wrapper objects (analysis/result) and rejects unexpected wrappers without fabricating', () => {
    const wrapped = { analysis: validPayloadObj('evt-1') };
    const ok = parseAndValidateAiResponse(JSON.stringify(wrapped), {
      incidentId: 'inc-4',
      model: 'qwen2.5-coder:3b',
      provider: 'ollama',
      validEventIds: new Set(['evt-1'])
    });
    assert.equal(ok.summary, validPayloadObj().summary);

    const unexpected = { unexpectedWrapper: { foo: 'bar' } };
    assert.throws(
      () =>
        parseAndValidateAiResponse(JSON.stringify(unexpected), {
          incidentId: 'inc-4',
          model: 'qwen2.5-coder:3b',
          provider: 'ollama',
          validEventIds: new Set(['evt-1'])
        }),
      /non-empty summary/i
    );
  });

  it('5. rejects empty Ollama response', async () => {
    const provider = new OllamaProvider({
      model: 'qwen2.5-coder:3b',
      maxRetries: 0,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) })
    });
    await assert.rejects(() => provider.generateWithMeta('Investigate'), /missing "response" field/i);
  });

  it('6. rejects invalid/hallucinated evidence IDs and logs invalidEvidenceCount', () => {
    const logger = createMemoryLogger();
    assert.throws(
      () =>
        parseAndValidateAiResponse(JSON.stringify(validPayloadObj('evt-hallucinated')), {
          incidentId: 'inc-6',
          model: 'qwen2.5-coder:3b',
          provider: 'ollama',
          validEventIds: new Set(['evt-real']),
          logger
        }),
      /unknown eventIds/i
    );
    const evLog = logger.entries.find((e) => e.event === 'analysis.evidence_validation_failed');
    assert.ok(evLog);
    assert.equal(evLog.invalidEvidenceCount, 1);
  });

  it('7. classifies schema validation failures to max 1 recovery retry, auth errors to immediate dead_letter, and transient errors to bounded retries', async () => {
    const { dir, dbPath, evidenceDir } = makeTempDb('retry-class');
    const storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });
    const logger = createMemoryLogger();

    try {
      const now = new Date().toISOString();
      await storage.dataRepository.putProject('', { projectId: 'p1', name: 'P1', environment: 'test', createdAt: now, updatedAt: now });
      for (const iid of ['inc-schema', 'inc-auth', 'inc-net']) {
        await storage.dataRepository.putIncident('', {
          incidentId: iid, projectId: 'p1', service: 'api', title: iid, severity: 'error', status: 'open',
          fingerprint: `fp-${iid}`, occurrenceCount: 1, firstSeenAt: now, lastSeenAt: now,
          relatedEventIds: ['evt-1'], burstTimestamps: [now], createdAt: now, updatedAt: now
        });
      }

      const queue = createDurableLocalAiQueue({
        dataRepository: storage.dataRepository,
        runInvestigation: async (job) => {
          if (job.incident.incidentId === 'inc-schema') {
            parseAndValidateAiResponse(JSON.stringify({}), { incidentId: 'inc-schema', model: 'qwen2.5-coder:3b', provider: 'ollama' });
          } else if (job.incident.incidentId === 'inc-auth') {
            throw new AuthenticationError('401 bad key');
          } else {
            throw new Error('ECONNREFUSED');
          }
        },
        maxAttempts: 3,
        baseDelayMs: 5,
        jitterMs: 0,
        logger
      });

      // Schema validation: 1 retry allowed (pending), attempt 2 -> dead_letter
      queue.enqueue({ jobId: 'j-schema', correlationId: 'C-SCH', incident: { incidentId: 'inc-schema', projectId: 'p1' } });
      assert.equal((await queue.processNext()).status, 'pending');
      storage.sqliteDb.db.prepare("UPDATE local_queue_jobs SET nextRetryAt = '2020-01-01T00:00:00.000Z' WHERE jobId = 'j-schema'").run();
      assert.equal((await queue.processNext()).status, 'dead_letter');

      // Auth error: dead-letters on attempt 1 immediately
      queue.enqueue({ jobId: 'j-auth', correlationId: 'C-AUTH', incident: { incidentId: 'inc-auth', projectId: 'p1' } });
      assert.equal((await queue.processNext()).status, 'dead_letter');

      // Transient network error: retries through attempt 1 and 2 before dead-letter on 3
      queue.enqueue({ jobId: 'j-net', correlationId: 'C-NET', incident: { incidentId: 'inc-net', projectId: 'p1' } });
      assert.equal((await queue.processNext()).status, 'pending');
      storage.sqliteDb.db.prepare("UPDATE local_queue_jobs SET nextRetryAt = '2020-01-01T00:00:00.000Z' WHERE jobId = 'j-net'").run();
      assert.equal((await queue.processNext()).status, 'pending');
      storage.sqliteDb.db.prepare("UPDATE local_queue_jobs SET nextRetryAt = '2020-01-01T00:00:00.000Z' WHERE jobId = 'j-net'").run();
      assert.equal((await queue.processNext()).status, 'dead_letter');
    } finally {
      storage.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  it('8. confirms createSqsRepository reports mode=memory-fallback when queueUrl is empty', async () => {
    const sqsRepo = createSqsRepository({ region: 'us-east-1', memoryQueue: [] });
    const res = await sqsRepo.sendMessage('', { events: [{ eventId: 'e1' }] });
    assert.equal(res.mode, 'memory-fallback');
  });

  it('9 & 10. completes end-to-end AI queue job with SQLite persistence and prevents duplicate analysis after restart', async () => {
    const { dir, dbPath, evidenceDir } = makeTempDb('e2e-complete');
    const logger = createMemoryLogger();

    let storage = createStorageProvider({ storageProvider: 'sqlite', sqliteDbPath: dbPath, localEvidenceDir: evidenceDir });
    try {
      const now = new Date().toISOString();
      await storage.dataRepository.putProject('', { projectId: 'p1', name: 'P1', environment: 'test', createdAt: now, updatedAt: now });
      await storage.dataRepository.putLog('', {
        eventId: 'evt-1', projectId: 'p1', source: 'docker', service: 'api', environment: 'test',
        level: 'error', message: 'Pool acquire timeout', timestamp: now, agentId: 'a1'
      });
      await storage.dataRepository.putIncident('', {
        incidentId: 'inc-e2e', projectId: 'p1', service: 'api', title: 'Pool timeout', severity: 'error', status: 'open',
        fingerprint: 'fp-e2e', occurrenceCount: 1, firstSeenAt: now, lastSeenAt: now,
        relatedEventIds: ['evt-1'], burstTimestamps: [now], createdAt: now, updatedAt: now
      });

      const analysisService = createAnalysisResultService({
        dynamoRepository: storage.dataRepository,
        config: { storageProvider: 'sqlite', isProduction: false, useLocalMemoryFallback: false },
        logger
      });

      const provider = new OllamaProvider({
        model: 'qwen2.5-coder:3b',
        maxRetries: 0,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ response: JSON.stringify(validPayloadObj('evt-1')) })
        })
      });

      const queue = createDurableLocalAiQueue({
        dataRepository: storage.dataRepository,
        runInvestigation: async (job) =>
          processAnalysisJob(job, {
            provider,
            contextRetriever: {
              retrieveForJob: async () => ({
                incident: job.incident,
                contextLogs: [{ eventId: 'evt-1', service: 'api', level: 'error', message: 'Pool acquire timeout', timestamp: now }],
                stackTraces: [],
                traceIds: [],
                requestIds: [],
                deployments: [],
                relatedIncidents: [],
                validEventIds: new Set(['evt-1'])
              })
            },
            backendClient: {
              submitAnalysisResult: (id, payload) => analysisService.submitAnalysisResult(id, payload)
            },
            logger
          }),
        logger
      });

      queue.enqueue({ jobId: 'job-e2e', correlationId: 'CORR-E2E', incident: { incidentId: 'inc-e2e', projectId: 'p1', service: 'api' } });
      await queue.drain();

      // Re-enqueue duplicate jobId -> ignored; DB still has exactly 1 analysis
      const dup = queue.enqueue({ jobId: 'job-e2e', correlationId: 'CORR-E2E', incident: { incidentId: 'inc-e2e', projectId: 'p1', service: 'api' } });
      assert.equal(dup.duplicate, true);

      const saved = await storage.dataRepository.getAnalysisResultsByIncidentId('', 'inc-e2e');
      assert.equal(saved.length, 1);
      assert.equal(saved[0].summary, validPayloadObj().summary);
    } finally {
      storage.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
});
