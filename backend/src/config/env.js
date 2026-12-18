/**
 * Centralized backend environment configuration.
 * Enforces strict fail-fast validation in production/AWS Lambda runtimes.
 */
export function isProductionRuntime(env = process.env) {
  return Boolean(env.AWS_LAMBDA_FUNCTION_NAME) || env.NODE_ENV === 'production' || env.NODE_ENV === 'prod';
}

export function loadBackendConfig(env = process.env) {
  const prod = isProductionRuntime(env);
  const storageProvider = (env.STORAGE_PROVIDER || (prod ? 'aws' : 'sqlite')).toLowerCase();

  return {
    nodeEnv: env.NODE_ENV || 'development',
    isProduction: prod,
    storageProvider,
    sqliteDbPath: env.SQLITE_DB_PATH || 'data/btm-local.db',
    localEvidenceDir: env.LOCAL_EVIDENCE_DIR || 'data/evidence',
    port: Number(env.PORT || 4000),
    serviceName: env.SERVICE_NAME || 'btm-backend',
    logLevel: env.LOG_LEVEL || 'info',
    awsRegion: env.AWS_REGION || 'us-east-1',
    sqsLogQueueUrl: env.SQS_LOG_QUEUE_URL || '',
    sqsAiQueueUrl: env.SQS_AI_QUEUE_URL || '',
    dynamoProjectsTable: env.DYNAMO_PROJECTS_TABLE || '',
    dynamoLogsTable: env.DYNAMO_LOGS_TABLE || '',
    dynamoProcessedEventsTable: env.DYNAMO_PROCESSED_EVENTS_TABLE || '',
    dynamoIncidentsTable: env.DYNAMO_INCIDENTS_TABLE || '',
    dynamoHeartbeatsTable: env.DYNAMO_HEARTBEATS_TABLE || '',
    dynamoAnalysisResultsTable: env.DYNAMO_ANALYSIS_RESULTS_TABLE || '',
    s3EvidenceBucket: env.S3_EVIDENCE_BUCKET || '',
    logRetentionDays: Number(env.LOG_TTL_DAYS || 30),
    incidentBurstThreshold: Number(env.INCIDENT_BURST_THRESHOLD || 3),
    incidentBurstWindowMs: Number(env.INCIDENT_BURST_WINDOW_MS || 60000),
    s3EvidenceThresholdBytes: Number(env.S3_EVIDENCE_THRESHOLD_BYTES || 4096),
    agentApiKey: env.BTM_AGENT_API_KEY || '',
    workerApiKey: env.BTM_WORKER_API_KEY || '',
    agentApiKeySecretArn: env.AGENT_API_KEY_SECRET_ARN || '',
    workerApiKeySecretArn: env.WORKER_API_KEY_SECRET_ARN || '',
    requireUserAuth: env.REQUIRE_USER_AUTH === 'true' || prod,
    corsAllowOrigin: env.CORS_ALLOW_ORIGIN || (prod ? '' : '*'),
    ollamaEnabled: env.OLLAMA_ENABLED === 'true',
    ollamaBaseUrl: env.OLLAMA_BASE_URL || 'http://localhost:11434',
    useLocalMemoryFallback: env.USE_LOCAL_MEMORY_FALLBACK === 'true'
  };
}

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
