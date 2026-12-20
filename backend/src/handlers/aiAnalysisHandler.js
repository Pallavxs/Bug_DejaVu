import { ValidationError } from '../shared/index.js';
import { loadAiWorkerConfig, loadBackendConfig, validateProductionConfig } from '../config/env.js';
import { createSecretsProvider } from '../config/secrets.js';
import { createLogger } from '../utils/logger.js';
import { createDynamoRepository } from '../storage/aws/dynamoRepository.js';
import { createAnalysisResultService } from '../core/services/analysisResultService.js';
import { createContextRetriever } from '../ai/context/contextRetriever.js';
import { buildIncidentPrompt } from '../ai/prompts/incidentPromptBuilder.js';
import { parseAndValidateAiResponse } from '../ai/analysis/responseValidator.js';
import { createAiProviderByName, createProviderManager } from '../ai/providers/providerManager.js';
import { createAiTraceLogger, ensureCorrelationId, sanitizeErrorMessage } from '../ai/utils/aiTraceLogger.js';

const SECRET_PATTERNS = [
  { pattern: /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, replacement: '$1[REDACTED]' },
  { pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[REDACTED_AWS_KEY]' },
  {
    pattern: /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,
    replacement: '$1[REDACTED]'
  },
  {
    pattern: /((?:postgres|postgresql|mysql|mongodb|redis|amqps?):\/\/[^:\s]+:)[^@\s]+(@)/gi,
    replacement: '$1[REDACTED]$2'
  }
];

function redactForExternalAi(text) {
  if (typeof text !== 'string') return '';
  let out = text;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function parseSqsAnalysisRecord(record) {
  if (!record || typeof record.body !== 'string' || record.body.trim() === '') {
    throw new ValidationError('SQS record missing JSON body');
  }
  let parsed;
  try {
    parsed = JSON.parse(record.body);
  } catch {
    throw new ValidationError('SQS record body is not valid JSON');
  }

  const incidentId = parsed?.incidentId || parsed?.incident?.incidentId;
  const projectId = parsed?.projectId || parsed?.incident?.projectId;
  const jobId = parsed?.jobId || record.messageId || '';
  const correlationId = parsed?.correlationId || parsed?.incident?.correlationId || null;

  if (typeof incidentId !== 'string' || incidentId.trim() === '') {
    throw new ValidationError('SQS analysis job requires incidentId');
  }
  if (typeof projectId !== 'string' || projectId.trim() === '') {
    throw new ValidationError('SQS analysis job requires projectId');
  }

  return {
    incidentId: incidentId.trim(),
    projectId: projectId.trim(),
    jobId: String(jobId).trim(),
    correlationId,
    rawPayload: parsed
  };
}

export function buildAiAnalysisHandler(deps = {}) {
  const backendConfig = deps.config || loadBackendConfig();
  const aiConfig = deps.aiConfig || loadAiWorkerConfig();

  if (!deps.skipProductionValidation) {
    validateProductionConfig(backendConfig, [
      'dynamoProjectsTable',
      'dynamoLogsTable',
      'dynamoIncidentsTable',
      'dynamoAnalysisResultsTable'
    ]);
  }

  const logger = deps.logger || createLogger(backendConfig.serviceName, backendConfig.logLevel);
  const secretsProvider =
    deps.secretsProvider || createSecretsProvider({ region: backendConfig.awsRegion });
  const dynamoRepository =
    deps.dynamoRepository || createDynamoRepository({ region: backendConfig.awsRegion });
  const analysisResultService =
    deps.analysisResultService ||
    createAnalysisResultService({ dynamoRepository, config: backendConfig, logger });

  const useMemory = backendConfig.useLocalMemoryFallback && !backendConfig.isProduction;
  const logsTable = useMemory ? '' : backendConfig.dynamoLogsTable;
  const incidentsTable = useMemory ? '' : backendConfig.dynamoIncidentsTable;
  const resultsTable = useMemory ? '' : backendConfig.dynamoAnalysisResultsTable;

  async function resolveProviderManager() {
    if (deps.providerManager) return deps.providerManager;

    const geminiApiKey = await secretsProvider.getSecretString(
      backendConfig.geminiApiKeySecretArn || aiConfig.geminiApiKeySecretArn,
      aiConfig.geminiApiKey
    );
    const deepseekApiKey = await secretsProvider.getSecretString(
      backendConfig.deepseekApiKeySecretArn || aiConfig.deepseekApiKeySecretArn,
      aiConfig.deepseekApiKey
    );

    const runtimeAiConfig = {
      ...aiConfig,
      geminiApiKey,
      deepseekApiKey
    };

    const primaryProvider =
      deps.primaryProvider ||
      createAiProviderByName(runtimeAiConfig.aiProvider, runtimeAiConfig, {
        fetchImpl: deps.fetchImpl || fetch
      });

    const fallbackName = runtimeAiConfig.aiFallbackProvider;
    const fallbackProvider =
      deps.fallbackProvider ||
      (fallbackName && fallbackName !== runtimeAiConfig.aiProvider
        ? createAiProviderByName(fallbackName, runtimeAiConfig, {
            fetchImpl: deps.fetchImpl || fetch
          })
        : null);

    return createProviderManager({
      primaryProvider,
      fallbackProvider,
      maxRetries: runtimeAiConfig.maxRetries,
      retryBaseDelayMs: deps.retryBaseDelayMs ?? 200,
      logger
    });
  }

  return async function aiAnalysisHandler(event, lambdaContext = null) {
    const records = Array.isArray(event?.Records) ? event.Records : [];
    const batchItemFailures = [];
    const awsRequestId = lambdaContext?.awsRequestId || null;

    for (const record of records) {
      const messageId = record?.messageId;
      const startedAt = Date.now();
      let trace = createAiTraceLogger({
        logger,
        component: 'LAMBDA_AI',
        baseContext: { requestId: awsRequestId, messageId }
      });

      try {
        const job = parseSqsAnalysisRecord(record);
        const correlationId = ensureCorrelationId(job.correlationId, messageId);
        const idempotencyKey = job.jobId ? `job-${job.jobId}` : '';

        trace = trace.child({
          correlationId,
          incidentId: job.incidentId,
          projectId: job.projectId,
          jobId: job.jobId
        });

        trace.info('ai.job_consumption_started', { status: 'started' });

        // Idempotency check before invoking external AI providers
        if (idempotencyKey) {
          const existingResults = await dynamoRepository.getAnalysisResultsByIncidentId(
            resultsTable,
            job.incidentId
          );
          if (existingResults.some((r) => r.analysisId === idempotencyKey)) {
            trace.info('ai.job_duplicate_detected', {
              durationMs: Date.now() - startedAt,
              status: 'duplicate'
            });
            continue;
          }
        }

        const incident = await dynamoRepository.getIncidentById(incidentsTable, job.incidentId);
        if (!incident) {
          throw new ValidationError(`Incident "${job.incidentId}" not found for analysis`);
        }

        const contextReader = {
          async fetchProjectLogs(projectId, opts) {
            const logs = await dynamoRepository.queryProjectLogs(logsTable, {
              projectId,
              ...opts
            });
            return logs.map((l) => ({
              ...l,
              message: redactForExternalAi(l.message)
            }));
          },
          async fetchProjectIncidents(projectId, opts) {
            return dynamoRepository.queryProjectIncidents(incidentsTable, {
              projectId,
              ...opts
            });
          }
        };

        const contextRetriever =
          deps.contextRetriever ||
          createContextRetriever({
            backendClient: contextReader,
            maxLogs: aiConfig.contextMaxLogs,
            windowMinutes: aiConfig.contextWindowMinutes,
            logger
          });

        const context = await contextRetriever.retrieveForJob({
          incident,
          correlationId,
          jobId: job.jobId,
          logs: Array.isArray(job.rawPayload?.logs)
            ? job.rawPayload.logs.map((l) => ({
                ...l,
                message: redactForExternalAi(l.message)
              }))
            : []
        });

        if (!context.contextLogs || context.contextLogs.length === 0) {
          throw new ValidationError(`Missing log evidence for incident "${job.incidentId}"`);
        }

        const prompt = buildIncidentPrompt(context);
        const providerManager = await resolveProviderManager();

        const aiResult = await providerManager.analyze(
          prompt,
          (rawText, meta) =>
            parseAndValidateAiResponse(rawText, {
              incidentId: job.incidentId,
              model: meta.model,
              provider: meta.provider,
              validEventIds: context.validEventIds,
              logger,
              correlationId,
              jobId: job.jobId
            }),
          {
            correlationId,
            requestId: awsRequestId,
            incidentId: job.incidentId,
            projectId: job.projectId,
            jobId: job.jobId
          }
        );

        await analysisResultService.submitAnalysisResult(job.incidentId, {
          ...aiResult.validated,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          jobId: job.jobId,
          correlationId,
          latencyMs: aiResult.latencyMs,
          retryCount: aiResult.retryCount,
          fallbackUsed: aiResult.fallbackUsed,
          ...(aiResult.tokenUsage ? { tokenUsage: aiResult.tokenUsage } : {})
        });

        trace.info('investigation.completed', {
          provider: aiResult.provider,
          model: aiResult.model,
          durationMs: Date.now() - startedAt,
          status: 'success'
        });
      } catch (err) {
        trace.error('sqs.batch_record_failed', {
          durationMs: Date.now() - startedAt,
          errorCode: err?.code || 'AI_HANDLER_ERROR',
          status: 'failed',
          reason: sanitizeErrorMessage(err)
        });
        if (messageId) {
          batchItemFailures.push({ itemIdentifier: messageId });
        }
      }
    }

    return { batchItemFailures };
  };
}

export const handler = buildAiAnalysisHandler();
