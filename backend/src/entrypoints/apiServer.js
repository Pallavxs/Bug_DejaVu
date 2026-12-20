import http from 'node:http';
import crypto from 'node:crypto';
import { loadAiWorkerConfig, loadBackendConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createAiTraceLogger, ensureCorrelationId, sanitizeErrorMessage } from '../ai/utils/aiTraceLogger.js';
import { createStorageProvider } from '../storage/index.js';
import { createSqsRepository } from '../storage/aws/sqsRepository.js';
import { buildHealthHandler } from '../handlers/healthHandler.js';
import { buildIngestLogsHandler } from '../handlers/ingestLogsHandler.js';
import { buildIngestHeartbeatHandler } from '../handlers/ingestHeartbeatHandler.js';
import { buildProjectsHandler } from '../handlers/projectsHandler.js';
import { buildQueryLogsHandler } from '../handlers/queryLogsHandler.js';
import { buildQueryIncidentsHandler } from '../handlers/queryIncidentsHandler.js';
import { buildQueryAgentsHandler } from '../handlers/queryAgentsHandler.js';
import { buildAnalysisResultsHandler } from '../handlers/analysisResultsHandler.js';
import { createAiJobPublisher } from '../core/queues/aiJobPublisher.js';
import { createDurableLocalAiQueue } from '../ai/queue/localAiQueue.js';
import { createDurableLocalLogQueue } from '../core/queues/localLogQueue.js';
import { createLogProcessor } from '../core/processors/logProcessor.js';
import { createQueryService } from '../core/services/queryService.js';
import { createLogStreamService } from '../core/services/logStreamService.js';
import { createAuditLogger } from '../utils/auditLogger.js';
import { extractUserContext } from '../api/middleware/userAuth.js';
import { handleHandlerError } from '../api/middleware/errorHandler.js';
import { jsonResponse } from '../api/httpResponse.js';

const config = loadBackendConfig({
  ...process.env,
  STORAGE_PROVIDER: process.env.STORAGE_PROVIDER || 'sqlite',
  BTM_AGENT_API_KEY: process.env.BTM_AGENT_API_KEY || 'local-dev-agent-key',
  BTM_WORKER_API_KEY: process.env.BTM_WORKER_API_KEY || 'local-dev-worker-key',
  OLLAMA_ENABLED: process.env.OLLAMA_ENABLED || 'true',
  USE_LOCAL_MEMORY_FALLBACK: 'false'
});

const logger = createLogger(config.serviceName, config.logLevel);
const auditLogger = createAuditLogger(logger);
const storage = createStorageProvider(config);
const dataRepository = storage.dataRepository;
const evidenceRepository = storage.evidenceRepository;

const aiWorkerRuntimeConfig = loadAiWorkerConfig(process.env);
const durableAiQueue = createDurableLocalAiQueue({
  dataRepository,
  runInvestigation: runLocalAiInvestigation,
  logger,
  leaseMs: aiWorkerRuntimeConfig.aiQueueLeaseMs,
  concurrency: aiWorkerRuntimeConfig.aiWorkerConcurrency,
  isEnabled: () => config.ollamaEnabled && process.env.ENABLE_LOCAL_AI_WORKER !== 'false'
});

const localAiSqsAdapter = {
  async sendMessage(_queueUrl, payload) {
    const res = durableAiQueue.enqueue(payload);
    return { messageId: res.jobId, mode: 'sqlite' };
  }
};

const aiJobPublisher = createAiJobPublisher({
  sqsRepository: localAiSqsAdapter,
  queueUrl: '',
  logger
});
const queryService = createQueryService({ dynamoRepository: dataRepository, config, auditLogger });
const logStreamService = createLogStreamService({ queryService, config, logger });
const logProcessor = createLogProcessor({
  config,
  dynamoRepository: dataRepository,
  s3Repository: evidenceRepository,
  aiJobPublisher,
  logger,
  onLogStored: (storedLog) => logStreamService.publishLog(storedLog)
});

const durableLogQueue = createDurableLocalLogQueue({
  dataRepository,
  logProcessor,
  ensureProject: ensureLocalProject,
  logger
});
const localLogSqsAdapter = durableLogQueue.createSqsAdapter();

async function ensureLocalProject(projectId) {
  if (!projectId) return;
  const existing = await dataRepository.getProjectById('', projectId);
  if (existing) return;
  const now = new Date().toISOString();
  await dataRepository.putProject('', {
    projectId,
    name: projectId === 'default-project' ? 'Default Project' : projectId,
    environment: config.nodeEnv,
    description: 'Auto-registered local workspace project',
    ownerId: 'local-dev-user',
    createdAt: now,
    updatedAt: now
  });
}

await ensureLocalProject('default-project');

async function runLocalAiInvestigation(job) {
  const [
    { processAnalysisJob },
    { OllamaProvider },
    { createContextRetriever },
    { createBackendClient },
    { loadAiWorkerConfig }
  ] = await Promise.all([
    import('../ai/index.js'),
    import('../ai/providers/ollamaProvider.js'),
    import('../ai/context/contextRetriever.js'),
    import('../ai/transport/backendClient.js'),
    import('../config/env.js')
  ]);

  const workerConfig = loadAiWorkerConfig({
    ...process.env,
    BTM_BACKEND_URL: `http://127.0.0.1:${config.port}`,
    BTM_WORKER_API_KEY: config.workerApiKey,
    OLLAMA_BASE_URL: config.ollamaBaseUrl,
    OLLAMA_MODEL: config.ollamaModel
  });

  const provider = new OllamaProvider({
    baseUrl: workerConfig.ollamaBaseUrl,
    model: workerConfig.ollamaModel,
    connectTimeoutMs: workerConfig.connectTimeoutMs,
    requestTimeoutMs: workerConfig.requestTimeoutMs,
    maxRetries: workerConfig.maxRetries
  });

  const backendClient = createBackendClient({
    backendUrl: workerConfig.backendUrl,
    workerApiKey: workerConfig.workerApiKey
  });

  const contextRetriever = createContextRetriever({
    backendClient,
    maxLogs: workerConfig.contextMaxLogs,
    windowMinutes: workerConfig.contextWindowMinutes,
    logger
  });

  return processAnalysisJob(job, {
    provider,
    contextRetriever,
    backendClient,
    logger
  });
}

async function drainLocalAiQueue() {
  return durableAiQueue.drain();
}

async function drainLocalLogQueue() {
  await durableLogQueue.drain();

  const aiHealth = durableAiQueue.getHealth();
  if (aiHealth.pending > 0 || aiHealth.processing > 0) {
    setImmediate(() => {
      drainLocalAiQueue().catch((err) =>
        logger.warn('Local AI queue drain error', { message: err.message })
      );
    });
  }
}

// Recover expired leases on startup without force-reclaiming valid active leases
durableLogQueue.recoverExpiredLeases();
durableAiQueue.recoverExpiredLeases();
if (typeof dataRepository.reconcileAiStatuses === 'function') {
  const reconciled = dataRepository.reconcileAiStatuses();
  logger.info('Reconciled persisted AI statuses on startup', reconciled);
}
await drainLocalLogQueue();
setImmediate(() => {
  drainLocalAiQueue().catch((err) =>
    logger.warn('Startup local AI queue drain error', { message: err.message })
  );
});

if (typeof dataRepository.runRetentionCleanup === 'function') {
  dataRepository.runRetentionCleanup();
  const retentionTimer = setInterval(() => {
    dataRepository.runRetentionCleanup();
  }, 60 * 60 * 1000);
  retentionTimer.unref?.();
}

const healthHandler = buildHealthHandler({ config, logger, sqliteDb: storage.sqliteDb || null });
const ingestLogsHandler = buildIngestLogsHandler({ config, logger, sqsRepository: localLogSqsAdapter, dynamoRepository: dataRepository });
const ingestHeartbeatHandler = buildIngestHeartbeatHandler({ config, logger, sqsRepository: localLogSqsAdapter, dynamoRepository: dataRepository });
const projectsHandler = buildProjectsHandler({ config, logger, dynamoRepository: dataRepository });
const queryLogsHandler = buildQueryLogsHandler({ config, logger, dynamoRepository: dataRepository, queryService });
const queryIncidentsHandler = buildQueryIncidentsHandler({ config, logger, dynamoRepository: dataRepository, queryService });
const queryAgentsHandler = buildQueryAgentsHandler({ config, logger, dynamoRepository: dataRepository, queryService });
const analysisResultsHandler = buildAnalysisResultsHandler({ config, logger, dynamoRepository: dataRepository });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${config.port}`);

  if (req.method === 'OPTIONS') {
    const preflight = jsonResponse(204, null);
    res.writeHead(preflight.statusCode, preflight.headers);
    res.end();
    return;
  }

  const body = req.method === 'POST' ? await readBody(req) : undefined;
  const queryStringParameters = Object.fromEntries(url.searchParams.entries());
  const lambdaEvent = {
    headers: req.headers,
    body,
    rawPath: url.pathname,
    httpMethod: req.method,
    queryStringParameters,
    pathParameters: {}
  };

  const projectLogsStreamMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/logs\/stream$/);
  const projectLogsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/logs$/);
  const projectIncidentsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/incidents$/);
  const projectOverviewMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/overview$/);
  const projectInvestigationsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/investigations$/);
  const projectAgentsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/agents$/);
  const incidentDetailMatch = url.pathname.match(/^\/v1\/incidents\/([^/]+)$/);
  const incidentAnalyzeMatch = url.pathname.match(/^\/v1\/incidents\/([^/]+)\/analyze$/);
  const incidentRetryMatch = url.pathname.match(/^\/v1\/incidents\/([^/]+)\/retry$/);
  const publicAnalysisMatch = url.pathname.match(/^\/v1\/incidents\/([^/]+)\/analysis-results$/);
  const internalAnalysisMatch = url.pathname.match(
    /^\/v1\/internal\/incidents\/([^/]+)\/analysis-results$/
  );

  if (req.method === 'GET' && projectLogsStreamMatch) {
    try {
      const userContext = extractUserContext(lambdaEvent, { requireUserAuth: config.requireUserAuth });
      const projectId = decodeURIComponent(projectLogsStreamMatch[1]);
      await logStreamService.handleStreamRequest(req, res, {
        projectId,
        query: queryStringParameters,
        userContext
      });
    } catch (err) {
      const errRes = handleHandlerError(err, logger);
      res.writeHead(errRes.statusCode, errRes.headers);
      res.end(errRes.body);
    }
    return;
  }

  let result;
  if (req.method === 'GET' && url.pathname === '/v1/health') {
    result = await healthHandler(lambdaEvent);
  } else if (req.method === 'POST' && url.pathname === '/v1/ingest/logs') {
    result = await ingestLogsHandler(lambdaEvent);
    if (result.statusCode === 202 && process.env.ENABLE_LOCAL_ASYNC_PIPELINE !== 'false') {
      setImmediate(() => {
        drainLocalLogQueue().catch((err) =>
          logger.error('Local async log processor error', { message: err.message })
        );
      });
    }
  } else if (req.method === 'POST' && url.pathname === '/v1/ingest/heartbeat') {
    result = await ingestHeartbeatHandler(lambdaEvent);
    if (result.statusCode === 200) {
      try {
        const hbBody = JSON.parse(body || '{}');
        await ensureLocalProject(hbBody.projectId);
        logStreamService.publishSourceStatus(hbBody);
      } catch {
        // Ignore parse error
      }
    }
  } else if ((req.method === 'GET' || req.method === 'POST') && url.pathname === '/v1/projects') {
    result = await projectsHandler(lambdaEvent);
  } else if (req.method === 'GET' && projectLogsMatch) {
    lambdaEvent.pathParameters = { projectId: decodeURIComponent(projectLogsMatch[1]) };
    result = await queryLogsHandler(lambdaEvent);
  } else if (req.method === 'GET' && projectIncidentsMatch) {
    lambdaEvent.pathParameters = { projectId: decodeURIComponent(projectIncidentsMatch[1]) };
    result = await queryIncidentsHandler(lambdaEvent);
  } else if (req.method === 'GET' && projectOverviewMatch) {
    try {
      const userContext = extractUserContext(lambdaEvent, { requireUserAuth: config.requireUserAuth });
      const projectId = decodeURIComponent(projectOverviewMatch[1]);
      const data = await queryService.getProjectOverview(projectId, userContext);
      result = jsonResponse(200, data);
    } catch (err) {
      result = handleHandlerError(err, logger);
    }
  } else if (req.method === 'GET' && projectInvestigationsMatch) {
    try {
      const userContext = extractUserContext(lambdaEvent, { requireUserAuth: config.requireUserAuth });
      const projectId = decodeURIComponent(projectInvestigationsMatch[1]);
      const data = await queryService.getProjectInvestigations(
        projectId,
        queryStringParameters,
        userContext
      );
      result = jsonResponse(200, data);
    } catch (err) {
      result = handleHandlerError(err, logger);
    }
  } else if (req.method === 'GET' && projectAgentsMatch) {
    lambdaEvent.pathParameters = { projectId: decodeURIComponent(projectAgentsMatch[1]) };
    result = await queryAgentsHandler(lambdaEvent);
  } else if (req.method === 'GET' && incidentDetailMatch) {
    lambdaEvent.pathParameters = { incidentId: decodeURIComponent(incidentDetailMatch[1]) };
    result = await queryIncidentsHandler(lambdaEvent);
  } else if (req.method === 'POST' && incidentAnalyzeMatch) {
    const targetIncidentId = decodeURIComponent(incidentAnalyzeMatch[1]);
    const correlationId = ensureCorrelationId(
      req.headers['x-correlation-id'],
      crypto.randomUUID()
    );
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    const jobId = `ondemand-${crypto.randomUUID().slice(0, 12)}`;
    const startedAt = Date.now();
    const apiTrace = createAiTraceLogger({
      logger,
      component: 'API',
      baseContext: { correlationId, requestId, incidentId: targetIncidentId, jobId }
    });

    apiTrace.info('investigation.request_received', { status: 'started' });

    const incident = await dataRepository.getIncidentById('', targetIncidentId);
    if (!incident) {
      apiTrace.warn('investigation.validation_failed', {
        durationMs: Date.now() - startedAt,
        errorCode: 'NOT_FOUND',
        status: 'failed'
      });
      result = jsonResponse(404, {
        error: { code: 'NOT_FOUND', message: `Incident "${targetIncidentId}" not found` }
      });
    } else if (!config.ollamaEnabled) {
      apiTrace.warn('investigation.rejected', {
        projectId: incident.projectId,
        durationMs: Date.now() - startedAt,
        errorCode: 'OLLAMA_DISABLED',
        status: 'failed'
      });
      result = jsonResponse(503, {
        error: { code: 'OLLAMA_DISABLED', message: 'Local Ollama investigation is disabled' }
      });
    } else {
      const activeJob = storage.sqliteDb?.db
        ?.prepare(
          "SELECT jobId, correlationId FROM local_queue_jobs WHERE queueType = 'ai_analysis' AND incidentId = ? AND status IN ('pending', 'processing') ORDER BY id DESC LIMIT 1"
        )
        .get(targetIncidentId);

      if (activeJob) {
        apiTrace.info('investigation.duplicate_active_job', {
          projectId: incident.projectId,
          existingJobId: activeJob.jobId
        });
        result = jsonResponse(202, {
          incidentId: targetIncidentId,
          jobId: activeJob.jobId,
          correlationId: activeJob.correlationId || correlationId,
          status: 'queued',
          duplicate: true
        });
      } else {
        if (typeof dataRepository.updateIncidentAnalysisStatus === 'function') {
          await dataRepository.updateIncidentAnalysisStatus('', {
            projectId: incident.projectId,
            incidentId: incident.incidentId,
            aiJobStatus: 'queued'
          });
        }
        const enqueued = durableAiQueue.enqueue({
          schemaVersion: '1.0',
          jobType: 'INCIDENT_ANALYSIS',
          jobId,
          correlationId,
          requestId,
          origin: 'manual',
          enqueuedAt: new Date().toISOString(),
          incident,
          evidenceKey: incident.evidenceKey,
          logs: []
        });
        setImmediate(() => {
          drainLocalAiQueue().catch((err) =>
            logger.warn('Manual local AI queue drain error', { message: err.message })
          );
        });
        apiTrace.info('investigation.enqueued', {
          projectId: incident.projectId,
          durationMs: Date.now() - startedAt,
          status: 'queued'
        });
        result = jsonResponse(202, {
          incidentId: targetIncidentId,
          jobId: enqueued.jobId || jobId,
          correlationId,
          status: 'queued',
          duplicate: Boolean(enqueued.duplicate)
        });
      }
    }
  } else if (req.method === 'POST' && incidentRetryMatch) {
    const targetIncidentId = decodeURIComponent(incidentRetryMatch[1]);
    const correlationId = ensureCorrelationId(
      req.headers['x-correlation-id'],
      crypto.randomUUID()
    );
    const incident = await dataRepository.getIncidentById('', targetIncidentId);
    if (!incident) {
      result = jsonResponse(404, {
        error: { code: 'NOT_FOUND', message: `Incident "${targetIncidentId}" not found` }
      });
    } else {
      const retryJobId = `retry-${crypto.randomUUID().slice(0, 12)}`;
      if (typeof dataRepository.updateIncidentAnalysisStatus === 'function') {
        await dataRepository.updateIncidentAnalysisStatus('', {
          projectId: incident.projectId,
          incidentId: incident.incidentId,
          aiJobStatus: 'queued'
        });
      }
      const enqueued = durableAiQueue.enqueue({
        schemaVersion: '1.0',
        jobType: 'INCIDENT_ANALYSIS',
        jobId: retryJobId,
        correlationId,
        origin: 'manual',
        enqueuedAt: new Date().toISOString(),
        incident,
        evidenceKey: incident.evidenceKey,
        logs: []
      });
      setImmediate(() => {
        drainLocalAiQueue().catch((err) =>
          logger.warn('Retry local AI queue drain error', { message: err.message })
        );
      });
      result = jsonResponse(202, {
        incidentId: targetIncidentId,
        jobId: enqueued.jobId || retryJobId,
        correlationId,
        status: 'queued'
      });
    }
  } else if (req.method === 'GET' && publicAnalysisMatch) {
    lambdaEvent.pathParameters = { incidentId: decodeURIComponent(publicAnalysisMatch[1]) };
    result = await analysisResultsHandler(lambdaEvent);
  } else if (req.method === 'POST' && internalAnalysisMatch) {
    lambdaEvent.pathParameters = { incidentId: decodeURIComponent(internalAnalysisMatch[1]) };
    result = await analysisResultsHandler(lambdaEvent);
  } else {
    result = jsonResponse(404, {
      error: { code: 'NOT_FOUND', message: `Route ${req.method} ${url.pathname} not found` }
    });
  }

  res.writeHead(result.statusCode, result.headers);
  res.end(result.body);
});

server.listen(config.port, () => {
  logger.info('Backend local dev server listening', {
    port: config.port,
    storageProvider: storage.provider,
    sqliteDbPath: config.storageProvider === 'sqlite' ? config.sqliteDbPath : undefined
  });
});

function shutdown() {
  logger.info('Shutting down local backend server');
  durableLogQueue.stop();
  durableAiQueue.stop();
  logStreamService.closeAll();
  server.close(() => {
    storage.close();
    process.exit(0);
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
