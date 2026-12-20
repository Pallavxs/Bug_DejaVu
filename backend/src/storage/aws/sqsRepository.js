import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';

export function createSqsRepository({ region, sqsClient = null, memoryQueue = [] } = {}) {
  const client = sqsClient || new SQSClient({ region });

  return {
    async sendMessage(queueUrl, payload, messageAttributes = {}) {
      if (!queueUrl) {
        memoryQueue.push({ payload, messageAttributes, enqueuedAt: new Date().toISOString() });
        return { messageId: `local-${memoryQueue.length}`, mode: 'memory-fallback' };
      }

      const command = new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify(payload),
        MessageAttributes: messageAttributes
      });

      const response = await client.send(command);
      return { messageId: response.MessageId, mode: 'sqs' };
    },
    getLocalQueueSnapshot() {
      return [...memoryQueue];
    }
  };
}
