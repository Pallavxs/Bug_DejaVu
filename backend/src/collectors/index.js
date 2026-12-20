import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAgentConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { DockerConnector } from './connectors/docker/dockerConnector.js';
import { RailwayConnector } from './connectors/railway/railwayConnector.js';
import { CloudWatchConnector } from './connectors/cloudwatch/cloudwatchConnector.js';
import { normalizeAgentLog } from './normalizer/logNormalizer.js';
import { createBatchTransport } from './transport/batchTransport.js';
import { createHeartbeatReporter } from './heartbeat/heartbeatReporter.js';

export async function startAgent(env = process.env, deps = {}) {
  const config = loadAgentConfig(env);
  const logger = deps.logger || createLogger('btm-agent', config.logLevel);

  const connectors = deps.connectors || [];
  if (!deps.connectors) {
    if (config.enableDockerConnector) {
      connectors.push(
        new DockerConnector({
          socketPath: config.dockerSocketPath,
          pollIntervalMs: config.dockerPollIntervalMs,
          reconnectIntervalMs: config.dockerReconnectIntervalMs,
          initialTail: config.dockerInitialTail,
          checkpointFile: config.dockerCheckpointFile,
          logger
        })
      );
    }
    if (config.enableRailwayConnector) {
      connectors.push(
        new RailwayConnector({
          apiToken: config.railwayApiToken,
          projectId: config.railwayProjectId,
          serviceId: config.railwayServiceId,
          environmentId: config.railwayEnvironmentId,
          serviceName: config.railwayServiceName,
          pollIntervalMs: config.railwayPollIntervalMs,
          checkpointFile: config.railwayCheckpointFile,
          logger
        })
      );
    }
    if (config.enableCloudWatchConnector) {
      connectors.push(new CloudWatchConnector({ logger }));
    }
  }

  // Separate ingestion transport per source so backpressure or connection errors in one
  // source never block, evict, or stop logs from another source.
  const transportsBySource = new Map();
  const uniqueTransports = new Set();

  for (const connector of connectors) {
    const sourceTransport =
      deps.transport ||
      createBatchTransport({
        source: connector.source,
        backendUrl: config.backendUrl,
        agentApiKey: config.agentApiKey,
        batchSize: config.batchSize,
        maxBufferSize: config.maxBufferSize,
        flushIntervalMs: config.flushIntervalMs,
        logger
      });
    transportsBySource.set(connector.source, sourceTransport);
    uniqueTransports.add(sourceTransport);
  }

  const primaryTransport = deps.transport || [...uniqueTransports][0] || null;
  const heartbeat =
    deps.heartbeat ||
    createHeartbeatReporter({
      config,
      connectors,
      transport: primaryTransport,
      transportsBySource,
      logger
    });

  for (const transport of uniqueTransports) {
    transport.start();
  }

  await Promise.allSettled(
    connectors.map(async (connector) => {
      const sourceTransport = transportsBySource.get(connector.source);
      const handleLog = (rawRecord) => {
        try {
          const normalized = normalizeAgentLog(rawRecord, config);
          sourceTransport.enqueue(normalized);
        } catch (err) {
          logger.warn('Failed to normalize log record (isolated)', {
            source: connector.source,
            message: err.message
          });
        }
      };

      try {
        await connector.connect();
        await connector.start(handleLog);
      } catch (err) {
        logger.warn('Connector failed to start; agent continues with remaining connectors', {
          source: connector.source,
          message: err.message
        });
        if (typeof connector.scheduleReconnect === 'function') {
          connector.scheduleReconnect(1);
        }
      }
    })
  );

  heartbeat.start();

  const keepAlive = deps.keepAlive ?? deps.registerSignals !== false;
  const keepAliveTimer = keepAlive ? setInterval(() => {}, 60_000) : null;

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down BTM agent');
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
    }
    heartbeat.stop();
    await Promise.allSettled(connectors.map((c) => c.stop()));
    await Promise.allSettled([...uniqueTransports].map((t) => t.stop()));
  };

  if (deps.registerSignals !== false) {
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }

  logger.info('BTM agent started', {
    agentId: config.agentId,
    projectId: config.projectId,
    connectors: connectors.map((c) => c.source)
  });

  return {
    config,
    connectors,
    transport: primaryTransport,
    transportsBySource,
    heartbeat,
    shutdown
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startAgent();
}
