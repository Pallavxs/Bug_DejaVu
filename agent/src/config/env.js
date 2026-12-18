import os from 'node:os';

function defaultDockerSocketPath() {
  return process.platform === 'win32' ? '//./pipe/docker_engine' : '/var/run/docker.sock';
}

export function loadAgentConfig(env = process.env) {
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
    enableDockerConnector: env.ENABLE_DOCKER_CONNECTOR !== 'false',
    dockerSocketPath: env.DOCKER_SOCKET_PATH || defaultDockerSocketPath(),
    enableRailwayConnector: env.ENABLE_RAILWAY_CONNECTOR === 'true',
    railwayApiToken: env.RAILWAY_API_TOKEN || '',
    railwayProjectId: env.RAILWAY_PROJECT_ID || '',
    railwayServiceId: env.RAILWAY_SERVICE_ID || '',
    railwayEnvironmentId: env.RAILWAY_ENVIRONMENT_ID || '',
    railwayServiceName: env.RAILWAY_SERVICE_NAME || 'railway-service',
    railwayPollIntervalMs: Number(env.RAILWAY_POLL_INTERVAL_MS || 5000),
    railwayCheckpointFile: env.RAILWAY_CHECKPOINT_FILE || '',
    enableCloudWatchConnector: env.ENABLE_CLOUDWATCH_CONNECTOR === 'true'
  };
}
