export function createIngestService({
  logQueuePublisher,
  dynamoRepository,
  config,
  logger
}) {
  return {
    async ingestLogs(normalizedEvents) {
      const queueResult = await logQueuePublisher.publishBatch(normalizedEvents);
      logger.info('Enqueued log batch for asynchronous processing', {
        count: normalizedEvents.length,
        messageId: queueResult.messageId,
        mode: queueResult.mode
      });

      return {
        accepted: normalizedEvents.length,
        messageId: queueResult.messageId,
        mode: queueResult.mode,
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
