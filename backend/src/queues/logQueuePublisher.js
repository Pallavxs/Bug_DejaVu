export function createLogQueuePublisher({ sqsRepository, queueUrl }) {
  return {
    async publishBatch(events) {
      const payload = {
        schemaVersion: '1.0',
        batchCount: events.length,
        enqueuedAt: new Date().toISOString(),
        events
      };

      return sqsRepository.sendMessage(queueUrl, payload);
    }
  };
}
