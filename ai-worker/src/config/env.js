import os from 'node:os';

export function loadAiWorkerConfig(env = process.env) {
  return {
    nodeEnv: env.NODE_ENV || 'development',
    logLevel: env.LOG_LEVEL || 'info',
    workerId: env.BTM_WORKER_ID || `ai-worker-${os.hostname()}`,
    aiProvider: env.AI_PROVIDER || 'ollama',
    ollamaBaseUrl: (env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/$/, ''),
    ollamaModel: env.OLLAMA_MODEL || 'qwen2.5-coder:3b',
    connectTimeoutMs: Number(env.AI_CONNECT_TIMEOUT_MS || 5000),
    requestTimeoutMs: Number(env.AI_REQUEST_TIMEOUT_MS || 30000),
    maxRetries: Number(env.AI_MAX_RETRIES || 2),
    contextMaxLogs: Number(env.CONTEXT_MAX_LOGS || 30),
    contextWindowMinutes: Number(env.CONTEXT_WINDOW_MINUTES || 30),
    awsRegion: env.AWS_REGION || 'us-east-1',
    sqsAiQueueUrl: env.SQS_AI_QUEUE_URL || '',
    pollIntervalMs: Number(env.POLL_INTERVAL_MS || 5000),
    backendUrl: (env.BTM_BACKEND_URL || 'http://localhost:4000').replace(/\/$/, ''),
    workerApiKey: env.BTM_WORKER_API_KEY || ''
  };
}
