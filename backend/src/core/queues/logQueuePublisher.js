import crypto from 'node:crypto';

export function createLogQueuePublisher({ sqsRepository, queueUrl }) {
  return {
    async publishBatch(events, meta = {}) {
      const source = meta.source || events[0]?.source || 'unknown';
      const projectId = meta.projectId || events[0]?.projectId || null;
      const correlationId = meta.correlationId || crypto.randomUUID();
      const payload = {
        schemaVersion: '1.0',
        source,
        ...(projectId ? { projectId } : {}),
        correlationId,
        batchCount: events.length,
        enqueuedAt: new Date().toISOString(),
        events
      };

      return sqsRepository.sendMessage(queueUrl, payload);
    }
  };
}
