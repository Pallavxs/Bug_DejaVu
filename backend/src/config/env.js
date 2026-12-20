import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// backend/src/config/env.js -> repository root (3 levels up from backend/src/config)
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

export function resolveRepoDataPath(value, defaultRelativePath) {
  const raw = value && String(value).trim() ? String(value).trim() : defaultRelativePath;
  if (raw === ':memory:') return ':memory:';
  if (path.isAbsolute(raw)) return raw;
  return path.resolve(REPO_ROOT, raw);
}

/**
 * Centralized backend environment configuration.
 * Enforces strict fail-fast validation in production/AWS Lambda runtimes.
 */
export function isProductionRuntime(env = process.env) {
  return Boolean(env.AWS_LAMBDA_FUNCTION_NAME) || env.NODE_ENV === 'production' || env.NODE_ENV === 'prod';
}

export function loadStorageConfig(env = process.env) {
  const prod = isProductionRuntime(env);
  const storageProvider = (env.STORAGE_PROVIDER || (prod ? 'aws' : 'sqlite')).toLowerCase();

  return {
    storageProvider,
    sqliteDbPath: resolveRepoDataPath(env.SQLITE_DB_PATH, 'data/btm-local.db'),
    localEvidenceDir: resolveRepoDataPath(env.LOCAL_EVIDENCE_DIR, 'data/evidence'),
    awsRegion: env.AWS_REGION || 'us-east-1',
    dynamoProjectsTable: env.DYNAMO_PROJECTS_TABLE || '',
    dynamoLogsTable: env.DYNAMO_LOGS_TABLE || '',
    dynamoProcessedEventsTable: env.DYNAMO_PROCESSED_EVENTS_TABLE || '',
    dynamoIncidentsTable: env.DYNAMO_INCIDENTS_TABLE || '',
    dynamoHeartbeatsTable: env.DYNAMO_HEARTBEATS_TABLE || '',
    dynamoAnalysisResultsTable: env.DYNAMO_ANALYSIS_RESULTS_TABLE || '',
    s3EvidenceBucket: env.S3_EVIDENCE_BUCKET || '',
    logRetentionDays: Number(env.LOG_TTL_DAYS || 30),
    s3EvidenceThresholdBytes: Number(env.S3_EVIDENCE_THRESHOLD_BYTES || 4096),
    useLocalMemoryFallback: env.USE_LOCAL_MEMORY_FALLBACK === 'true'
  };
}

export function loadBackendConfig(env = process.env) {
  const prod = isProductionRuntime(env);
  const storage = loadStorageConfig(env);

  return {
    nodeEnv: env.NODE_ENV || 'development',
    isProduction: prod,
    ...storage,
    port: Number(env.PORT || 4000),
    serviceName: env.SERVICE_NAME || 'btm-backend',
    logLevel: env.LOG_LEVEL || 'info',
    sqsLogQueueUrl: env.SQS_LOG_QUEUE_URL || '',
    sqsAiQueueUrl: env.SQS_AI_QUEUE_URL || '',
    incidentBurstThreshold: Number(env.INCIDENT_BURST_THRESHOLD || 3),
    incidentBurstWindowMs: Number(env.INCIDENT_BURST_WINDOW_MS || 60000),
    aiReinvestigateCooldownMs: Number(env.AI_REINVESTIGATE_COOLDOWN_MS || 600000),
    aiContextWindowMinutes: Number(env.AI_CONTEXT_WINDOW_MINUTES || 30),
    aiContextMaxLogs: Number(env.AI_CONTEXT_MAX_LOGS || 40),
    agentApiKey: env.BTM_AGENT_API_KEY || '',
    workerApiKey: env.BTM_WORKER_API_KEY || '',
    agentApiKeySecretArn: env.AGENT_API_KEY_SECRET_ARN || '',
    workerApiKeySecretArn: env.WORKER_API_KEY_SECRET_ARN || '',
    geminiApiKeySecretArn: env.GEMINI_API_KEY_SECRET_ARN || '',
    deepseekApiKeySecretArn: env.DEEPSEEK_API_KEY_SECRET_ARN || '',
    requireUserAuth: env.REQUIRE_USER_AUTH === 'true' || prod,
    corsAllowOrigin: env.CORS_ALLOW_ORIGIN || (prod ? '' : '*'),
    ollamaEnabled: env.OLLAMA_ENABLED === 'true',
    ollamaBaseUrl: env.OLLAMA_BASE_URL || 'http://localhost:11434'
  };
}

export const loadApiConfig = loadBackendConfig;

/**
 * Validate that production/Lambda deployments never fall back to in-memory storage
 * and have all required AWS resource identifiers configured.
 * @param {ReturnType<typeof loadBackendConfig>} config
 * @param {string[]} requiredKeys
 */
export function validateProductionConfig(config, requiredKeys = []) {
  if (!['sqlite', 'aws'].includes(config.storageProvider)) {
    throw new Error(`FATAL: Unsupported STORAGE_PROVIDER "${config.storageProvider}". Must be "sqlite" or "aws".`);
  }

  if (!config.isProduction) return;

  if (config.storageProvider !== 'aws') {
    throw new Error(`FATAL: STORAGE_PROVIDER="${config.storageProvider}" is forbidden in production/Lambda runtime; must be "aws"`);
  }

  if (config.useLocalMemoryFallback) {
    throw new Error('FATAL: USE_LOCAL_MEMORY_FALLBACK=true is forbidden in production/Lambda runtime');
  }

  const missing = requiredKeys.filter((key) => !config[key]);
  if (missing.length > 0) {
    throw new Error(`FATAL: Missing required production configuration: ${missing.join(', ')}`);
  }
}

export function loadAiWorkerConfig(env = process.env) {
  return {
    nodeEnv: env.NODE_ENV || 'development',
    logLevel: env.LOG_LEVEL || 'info',
    workerId: env.BTM_WORKER_ID || `ai-worker-${os.hostname()}`,
    aiProvider: (env.AI_PROVIDER || 'ollama').toLowerCase(),
    aiFallbackProvider: (env.AI_FALLBACK_PROVIDER || '').toLowerCase(),
    ollamaBaseUrl: (env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/$/, ''),
    ollamaModel: env.OLLAMA_MODEL || 'qwen2.5-coder:3b',
    geminiApiKey: env.GEMINI_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || '',
    geminiApiKeySecretArn: env.GEMINI_API_KEY_SECRET_ARN || '',
    deepseekApiKey: env.DEEPSEEK_API_KEY || '',
    deepseekModel: env.DEEPSEEK_MODEL || '',
    deepseekApiKeySecretArn: env.DEEPSEEK_API_KEY_SECRET_ARN || '',
    connectTimeoutMs: Number(env.AI_CONNECT_TIMEOUT_MS || 5000),
    requestTimeoutMs: Number(env.OLLAMA_TIMEOUT_MS || env.AI_REQUEST_TIMEOUT_MS || 60000),
    maxRetries: Number(env.AI_MAX_RETRIES || 2),
    aiWorkerConcurrency: Math.max(1, Number(env.AI_WORKER_CONCURRENCY || 1)),
    aiQueueLeaseMs: Math.max(
      Number(env.AI_QUEUE_LEASE_MS || 0),
      Number(env.OLLAMA_TIMEOUT_MS || env.AI_REQUEST_TIMEOUT_MS || 60000) + 30000,
      90000
    ),
    contextMaxLogs: Number(env.CONTEXT_MAX_LOGS || 30),
    contextWindowMinutes: Number(env.CONTEXT_WINDOW_MINUTES || 30),
    awsRegion: env.AWS_REGION || 'us-east-1',
    sqsAiQueueUrl: env.SQS_AI_QUEUE_URL || '',
    pollIntervalMs: Number(env.POLL_INTERVAL_MS || 5000),
    backendUrl: (env.BTM_BACKEND_URL || 'http://localhost:4000').replace(/\/$/, ''),
    workerApiKey: env.BTM_WORKER_API_KEY || ''
  };
}

function defaultDockerSocketPath() {
  return process.platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock';
}

export function loadCollectorConfig(env = process.env) {
  return {
    nodeEnv: env.NODE_ENV || 'development',
    logLevel: env.LOG_LEVEL || 'info',
    agentId: env.BTM_AGENT_ID || `agent-${os.hostname()}`,
    projectId: env.BTM_PROJECT_ID || 'default-project',
    environment: env.BTM_ENVIRONMENT || 'development',
    backendUrl: (env.BTM_BACKEND_URL || 'http://localhost:4000').replace(/\/$/, ''),
    agentApiKey: env.BTM_AGENT_API_KEY || '',
    batchSize: Number(env.BTM_BATCH_SIZE || 25),
    maxBufferSize: Number(env.BTM_MAX_BUFFER_SIZE || 500),
    flushIntervalMs: Number(env.BTM_FLUSH_INTERVAL_MS || 5000),
    heartbeatIntervalMs: Number(env.BTM_HEARTBEAT_INTERVAL_MS || 30000),
    dockerPollIntervalMs: Number(env.DOCKER_POLL_INTERVAL_MS || 15000),
    dockerReconnectIntervalMs: Number(env.DOCKER_RECONNECT_INTERVAL_MS || 3000),
    dockerInitialTail: Number(env.DOCKER_INITIAL_TAIL || 50),
    dockerCheckpointFile: resolveRepoDataPath(env.DOCKER_CHECKPOINT_FILE, 'data/.docker-checkpoint.json'),
    enableDockerConnector: env.ENABLE_DOCKER_CONNECTOR !== 'false',
    dockerSocketPath: env.DOCKER_SOCKET_PATH || defaultDockerSocketPath(),
    enableRailwayConnector: env.ENABLE_RAILWAY_CONNECTOR === 'true',
    railwayApiToken: env.RAILWAY_API_TOKEN || '',
    railwayProjectId: env.RAILWAY_PROJECT_ID || '',
    railwayServiceId: env.RAILWAY_SERVICE_ID || '',
    railwayEnvironmentId: env.RAILWAY_ENVIRONMENT_ID || '',
    railwayServiceName: env.RAILWAY_SERVICE_NAME || 'railway-service',
    railwayPollIntervalMs: Number(env.RAILWAY_POLL_INTERVAL_MS || 5000),
    railwayCheckpointFile: resolveRepoDataPath(env.RAILWAY_CHECKPOINT_FILE, 'data/.railway-checkpoint.json'),
    enableCloudWatchConnector: env.ENABLE_CLOUDWATCH_CONNECTOR === 'true'
  };
}

export const loadAgentConfig = loadCollectorConfig;
