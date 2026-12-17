import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';

export function createSqsJobConsumer({ region, queueUrl, sqsClient = null, logger = null } = {}) {
  const client = sqsClient || new SQSClient({ region });
  const inFlightIncidents = new Set();
  const statusByIncident = new Map();

  async function processBatch(records = [], onJob) {
    const batchItemFailures = [];
    const results = [];

    for (const record of records) {
      const messageId = record.messageId || record.MessageId;
      let incidentId = null;

      try {
        const body = record.body ?? record.Body;
        const job = typeof body === 'string' ? JSON.parse(body) : body;
        incidentId = job?.incident?.incidentId;

        if (!incidentId) {
          throw new Error('SQS job message missing incident.incidentId');
        }

        if (inFlightIncidents.has(incidentId)) {
          logger?.warn?.('Preventing concurrent duplicate investigation for incident', {
            incidentId,
            messageId
          });
          if (messageId) {
            batchItemFailures.push({ itemIdentifier: messageId });
          }
          continue;
        }

        inFlightIncidents.add(incidentId);
        statusByIncident.set(incidentId, {
          status: 'running',
          startedAt: new Date().toISOString()
        });

        const analysis = await onJob(job);

        statusByIncident.set(incidentId, {
          status: 'completed',
          completedAt: new Date().toISOString()
        });
        results.push({ messageId, incidentId, status: 'completed', analysis });
      } catch (err) {
        if (incidentId) {
          statusByIncident.set(incidentId, {
            status: 'failed',
            error: err.message,
            failedAt: new Date().toISOString()
          });
        }
        logger?.warn?.('AI analysis job failed; reporting partial batch failure', {
          messageId,
          incidentId,
          error: err.message
        });
        if (messageId) {
          batchItemFailures.push({ itemIdentifier: messageId });
        }
      } finally {
        if (incidentId) {
          inFlightIncidents.delete(incidentId);
        }
      }
    }

    return { batchItemFailures, results };
  }

  return {
    getIncidentStatus(incidentId) {
      return statusByIncident.get(incidentId) || null;
    },

    processBatch,

    async pollOnce(onJob) {
      if (!queueUrl) {
        logger?.debug?.('SQS_AI_QUEUE_URL not configured; skipping poll');
        return { received: 0, completed: 0, failed: 0 };
      }

      const response = await client.send(
        new ReceiveMessageCommand({
          QueueUrl: queueUrl,
          MaxNumberOfMessages: 5,
          WaitTimeSeconds: 10
        })
      );

      const messages = response.Messages || [];
      if (messages.length === 0) {
        return { received: 0, completed: 0, failed: 0 };
      }

      const { batchItemFailures, results } = await processBatch(messages, onJob);
      const failedIds = new Set(batchItemFailures.map((f) => f.itemIdentifier));

      // Only delete messages that succeeded validation and persistence
      for (const msg of messages) {
        if (!failedIds.has(msg.MessageId)) {
          await client.send(
            new DeleteMessageCommand({
              QueueUrl: queueUrl,
              ReceiptHandle: msg.ReceiptHandle
            })
          );
        }
      }

      return {
        received: messages.length,
        completed: results.length,
        failed: batchItemFailures.length
      };
    }
  };
}
