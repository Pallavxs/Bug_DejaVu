import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ValidationError } from '../shared/index.js';
import { loadAiWorkerConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { OllamaProvider } from './providers/ollamaProvider.js';
import { createContextRetriever } from './context/contextRetriever.js';
import { buildIncidentPrompt } from './prompts/incidentPromptBuilder.js';
import { parseAndValidateAiResponse } from './analysis/responseValidator.js';
import { createSqsJobConsumer } from './queue/sqsJobConsumer.js';
import { createBackendClient } from './transport/backendClient.js';

export function createAiProvider(config) {
  if (config.aiProvider === 'ollama') {
    return new OllamaProvider({
      baseUrl: config.ollamaBaseUrl,
      model: config.ollamaModel,
      connectTimeoutMs: config.connectTimeoutMs,
      requestTimeoutMs: config.requestTimeoutMs,
      maxRetries: config.maxRetries
    });
  }
  throw new Error(`Unsupported AI provider: ${config.aiProvider}`);
}

export async function processAnalysisJob(job, { provider, contextRetriever, backendClient, logger }) {
  const context = await contextRetriever.retrieveForJob(job);
  if (!context.contextLogs || context.contextLogs.length === 0) {
    throw new ValidationError(
      `Missing log evidence for incident "${job?.incident?.incidentId}"`
    );
  }

  const prompt = buildIncidentPrompt(context);
  const rawOutput = await provider.generateStructuredAnalysis(prompt);
  const validated = parseAndValidateAiResponse(rawOutput, {
    incidentId: job.incident.incidentId,
    model: provider.model,
    provider: provider.name,
    validEventIds: context.validEventIds
  });

  logger?.info?.('Validated AI incident analysis', {
    incidentId: job.incident.incidentId,
    evidenceCount: validated.evidence.length,
    model: provider.model
  });

  if (backendClient && job.submitResult !== false) {
    await backendClient.submitAnalysisResult(job.incident.incidentId, validated);
  }

  return validated;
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
