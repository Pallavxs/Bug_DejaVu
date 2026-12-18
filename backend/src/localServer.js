import http from 'node:http';
import { loadBackendConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { createStorageProvider } from './storage/index.js';
import { createSqsRepository } from './repositories/sqsRepository.js';
import { buildHealthHandler } from './handlers/healthHandler.js';
import { buildIngestLogsHandler } from './handlers/ingestLogsHandler.js';
import { buildIngestHeartbeatHandler } from './handlers/ingestHeartbeatHandler.js';
import { buildProjectsHandler } from './handlers/projectsHandler.js';
import { buildQueryLogsHandler } from './handlers/queryLogsHandler.js';
import { buildQueryIncidentsHandler } from './handlers/queryIncidentsHandler.js';
import { buildQueryAgentsHandler } from './handlers/queryAgentsHandler.js';
import { buildAnalysisResultsHandler } from './handlers/analysisResultsHandler.js';
import { createAiJobPublisher } from './queues/aiJobPublisher.js';
import { createLogProcessor } from './processors/logProcessor.js';
import { jsonResponse } from './shared/httpResponse.js';

const config = loadBackendConfig({
  ...process.env,
  STORAGE_PROVIDER: process.env.STORAGE_PROVIDER || 'sqlite',
  BTM_AGENT_API_KEY: process.env.BTM_AGENT_API_KEY || 'local-dev-agent-key',
  BTM_WORKER_API_KEY: process.env.BTM_WORKER_API_KEY || 'local-dev-worker-key',
  OLLAMA_ENABLED: process.env.OLLAMA_ENABLED || 'true',
  USE_LOCAL_MEMORY_FALLBACK: 'false'
});

const logger = createLogger(config.serviceName, config.logLevel);
const storage = createStorageProvider(config);
const dataRepository = storage.dataRepository;
const evidenceRepository = storage.evidenceRepository;

const memoryLogQueue = [];
const memoryAiQueue = [];
const sqsRepository = createSqsRepository({ region: config.awsRegion, memoryQueue: memoryLogQueue });
const aiSqsRepository = createSqsRepository({ region: config.awsRegion, memoryQueue: memoryAiQueue });
const aiJobPublisher = createAiJobPublisher({ sqsRepository: aiSqsRepository, queueUrl: '' });
const logProcessor = createLogProcessor({
  config,
  dynamoRepository: dataRepository,
  s3Repository: evidenceRepository,
  aiJobPublisher,
  logger
});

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

async function drainLocalLogQueue() {
  if (typeof dataRepository.claimPendingLocalJobs !== 'function') return;
  const jobs = dataRepository.claimPendingLocalJobs('log_ingestion', 25);
  for (const job of jobs) {
    try {
      const { batchItemFailures } = await logProcessor.processSqsEvent({
        Records: [{ messageId: `sqlite-job-${job.id}`, body: JSON.stringify(job.payload) }]
      });
      if (batchItemFailures.length > 0) {
        dataRepository.failLocalJob(job.id, 'Partial batch failure during log processing');
      } else {
        dataRepository.completeLocalJob(job.id);
      }
    } catch (err) {
      dataRepository.failLocalJob(job.id, err.message);
      logger.error('Local SQLite queue job failed', { jobId: job.id, message: err.message });
    }
  }
}

// Recover any processing or pending local queue jobs from an interrupted run
if (typeof dataRepository.recoverExpiredLeases === 'function') {
  dataRepository.recoverExpiredLeases('log_ingestion', { forceAllProcessing: true });
}
await drainLocalLogQueue();

if (typeof dataRepository.runRetentionCleanup === 'function') {
  dataRepository.runRetentionCleanup();
  const retentionTimer = setInterval(() => {
    dataRepository.runRetentionCleanup();
  }, 60 * 60 * 1000);
  retentionTimer.unref?.();
}

const healthHandler = buildHealthHandler({ config, logger });
const ingestLogsHandler = buildIngestLogsHandler({ config, logger, sqsRepository, dynamoRepository: dataRepository });
const ingestHeartbeatHandler = buildIngestHeartbeatHandler({ config, logger, sqsRepository, dynamoRepository: dataRepository });
const projectsHandler = buildProjectsHandler({ config, logger, dynamoRepository: dataRepository });
const queryLogsHandler = buildQueryLogsHandler({ config, logger, dynamoRepository: dataRepository });
const queryIncidentsHandler = buildQueryIncidentsHandler({ config, logger, dynamoRepository: dataRepository });
const queryAgentsHandler = buildQueryAgentsHandler({ config, logger, dynamoRepository: dataRepository });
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

  let result;
  const projectLogsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/logs$/);
  const projectIncidentsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/incidents$/);
  const projectAgentsMatch = url.pathname.match(/^\/v1\/projects\/([^/]+)\/agents$/);
  const incidentDetailMatch = url.pathname.match(/^\/v1\/incidents\/([^/]+)$/);
  const publicAnalysisMatch = url.pathname.match(/^\/v1\/incidents\/([^/]+)\/analysis-results$/);
  const internalAnalysisMatch = url.pathname.match(
    /^\/v1\/internal\/incidents\/([^/]+)\/analysis-results$/
  );

  if (req.method === 'GET' && url.pathname === '/v1/health') {
    result = await healthHandler(lambdaEvent);
  } else if (req.method === 'POST' && url.pathname === '/v1/ingest/logs') {
    result = await ingestLogsHandler(lambdaEvent);
    if (result.statusCode === 202 && process.env.ENABLE_LOCAL_ASYNC_PIPELINE !== 'false') {
      const queued = memoryLogQueue.splice(0, memoryLogQueue.length);
      for (const q of queued) {
        for (const evt of q.payload?.events || []) {
          await ensureLocalProject(evt.projectId);
        }
        if (typeof dataRepository.enqueueLocalJob === 'function') {
          dataRepository.enqueueLocalJob('log_ingestion', q.payload);
        }
      }
      if (queued.length > 0) {
        setImmediate(() => {
          drainLocalLogQueue().catch((err) =>
            logger.error('Local async log processor error', { message: err.message })
          );
        });
      }
    }
  } else if (req.method === 'POST' && url.pathname === '/v1/ingest/heartbeat') {
    result = await ingestHeartbeatHandler(lambdaEvent);
    if (result.statusCode === 200) {
      try {
        const hbBody = JSON.parse(body || '{}');
        await ensureLocalProject(hbBody.projectId);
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
  } else if (req.method === 'GET' && projectAgentsMatch) {
    lambdaEvent.pathParameters = { projectId: decodeURIComponent(projectAgentsMatch[1]) };
    result = await queryAgentsHandler(lambdaEvent);
  } else if (req.method === 'GET' && incidentDetailMatch) {
    lambdaEvent.pathParameters = { incidentId: decodeURIComponent(incidentDetailMatch[1]) };
    result = await queryIncidentsHandler(lambdaEvent);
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
  server.close(() => {
    storage.close();
    process.exit(0);
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
