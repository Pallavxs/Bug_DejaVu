import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ValidationError } from '../shared/index.js';
import { loadAiWorkerConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createAiProviderByName } from './providers/providerManager.js';
import { createContextRetriever } from './context/contextRetriever.js';
import { buildIncidentPrompt } from './prompts/incidentPromptBuilder.js';
import { parseAndValidateAiResponse } from './analysis/responseValidator.js';
import { createSqsJobConsumer } from './queue/sqsJobConsumer.js';
import { createBackendClient } from './transport/backendClient.js';
import { createAiTraceLogger, ensureCorrelationId } from './utils/aiTraceLogger.js';

export function createAiProvider(config) {
  return createAiProviderByName(config.aiProvider || 'ollama', config);
}

export async function processAnalysisJob(job, { provider, contextRetriever, backendClient, logger }) {
  const correlationId = ensureCorrelationId(job?.correlationId || job?.incident?.correlationId);
  const jobId = job?.jobId || null;
  const incidentId = job?.incident?.incidentId;
  const projectId = job?.incident?.projectId;
  const trace = createAiTraceLogger({
    logger,
    component: 'AI_WORKER',
    baseContext: { correlationId, incidentId, projectId, jobId, provider: provider?.name, model: provider?.model }
  });

  const enrichedJob = { ...job, correlationId };
  await job?.onStageChange?.('collecting_context');
  const context = await contextRetriever.retrieveForJob(enrichedJob);
  if (!context.contextLogs || context.contextLogs.length === 0) {
    throw new ValidationError(
      `Missing log evidence for incident "${incidentId}"`
    );
  }

  await job?.onStageChange?.('investigating');
  const prompt = buildIncidentPrompt(context);
  const providerTrace = trace.child({ component: 'PROVIDER' });
  const providerRes =
    typeof provider.generateWithMeta === 'function'
      ? await provider.generateWithMeta(prompt, providerTrace)
      : { text: await provider.generateStructuredAnalysis(prompt, providerTrace), httpStatus: null };

  const validated = parseAndValidateAiResponse(providerRes.text, {
    incidentId,
    model: provider.model,
    provider: provider.name,
    validEventIds: context.validEventIds,
    httpStatus: providerRes.httpStatus || null,
    logger,
    correlationId,
    jobId
  });

  const payloadWithTrace = {
    ...validated,
    correlationId,
    ...(jobId ? { jobId } : {}),
    ...(job?.idempotencyKey ? { idempotencyKey: job.idempotencyKey } : {})
  };

  if (backendClient && job.submitResult !== false) {
    await backendClient.submitAnalysisResult(incidentId, payloadWithTrace);
  }

  trace.info('investigation.completed', {
    evidenceCount: validated.evidence.length,
    status: 'success'
  });

  return payloadWithTrace;
}

export async function startAiWorker(env = process.env, deps = {}) {
  const config = loadAiWorkerConfig(env);
  const logger = deps.logger || createLogger('btm-ai-worker', config.logLevel);
  const provider = deps.provider || createAiProvider(config);
  const backendClient =
    deps.backendClient ||
    createBackendClient({
      backendUrl: config.backendUrl,
      workerApiKey: config.workerApiKey
    });
  const contextRetriever =
    deps.contextRetriever ||
    createContextRetriever({
      backendClient,
      maxLogs: config.contextMaxLogs,
      windowMinutes: config.contextWindowMinutes,
      logger
    });
  const consumer =
    deps.consumer ||
    createSqsJobConsumer({
      region: config.awsRegion,
      queueUrl: config.sqsAiQueueUrl,
      logger
    });

  const health = await provider.healthCheck();
  logger.info('AI worker initialized', {
    workerId: config.workerId,
    provider: provider.name,
    model: provider.model,
    queueConfigured: Boolean(config.sqsAiQueueUrl),
    pollIntervalMs: config.pollIntervalMs,
    health
  });

  let shuttingDown = false;
  let pollTimer = null;

  const runPollCycle = async () => {
    if (shuttingDown) return;
    try {
      await consumer.pollOnce((job) =>
        processAnalysisJob(job, { provider, contextRetriever, backendClient, logger })
      );
    } catch (err) {
      logger.warn('AI worker poll failed', { error: err.message });
    } finally {
      if (!shuttingDown && deps.startPolling !== false) {
        pollTimer = setTimeout(runPollCycle, config.pollIntervalMs);
      }
    }
  };

  if (deps.startPolling !== false) {
    pollTimer = setTimeout(runPollCycle, config.pollIntervalMs);
  }

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down BTM AI worker', { workerId: config.workerId });
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  if (deps.registerSignals !== false) {
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }

  return { config, provider, contextRetriever, backendClient, consumer, logger, shutdown };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startAiWorker();
}
