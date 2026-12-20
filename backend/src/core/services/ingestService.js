export function createIngestService({
  logQueuePublisher,
  dynamoRepository,
  config,
  logger
}) {
  return {
    async ingestLogs(normalizedEvents) {
      // Partition batches by log source so Docker, Railway, and CloudWatch events
      // are queued and processed independently without cross-source head-of-line blocking.
      const bySource = new Map();
      for (const evt of normalizedEvents) {
        const source = String(evt.source || 'unknown').toLowerCase();
        if (!bySource.has(source)) bySource.set(source, []);
        bySource.get(source).push(evt);
      }

      const publishResults = [];
      for (const [source, sourceEvents] of bySource.entries()) {
        const projectId = sourceEvents[0]?.projectId || null;
        const queueResult = await logQueuePublisher.publishBatch(sourceEvents, {
          source,
          projectId
        });
        publishResults.push({ source, count: sourceEvents.length, ...queueResult });
        logger.info('Enqueued source log batch for asynchronous processing', {
          source,
          projectId,
          count: sourceEvents.length,
          messageId: queueResult.messageId,
          mode: queueResult.mode
        });
      }

      return {
        accepted: normalizedEvents.length,
        sources: [...bySource.keys()],
        messageId: publishResults[0]?.messageId || null,
        messageIds: publishResults.map((r) => r.messageId),
        mode: publishResults[0]?.mode || 'unknown',
        status: 'queued'
      };
    },

    async recordHeartbeat(heartbeat) {
      const tableName = config.useLocalMemoryFallback && !process.env.AWS_LAMBDA_FUNCTION_NAME
        ? ''
        : config.dynamoHeartbeatsTable;

      const result = await dynamoRepository.putHeartbeat(tableName, heartbeat);
      logger.info('Recorded agent heartbeat', {
        agentId: heartbeat.agentId,
        projectId: heartbeat.projectId,
        connectors: heartbeat.connectors,
        mode: result.mode
      });

      return {
        status: 'recorded',
        agentId: heartbeat.agentId,
        projectId: heartbeat.projectId,
        timestamp: result.item.timestamp,
        mode: result.mode
      };
    }
  };
}
