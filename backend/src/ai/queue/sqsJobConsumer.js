import { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';
import { createAiTraceLogger, ensureCorrelationId, sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

export function createSqsJobConsumer({ region, queueUrl, sqsClient = null, logger = null } = {}) {
  const client = sqsClient || new SQSClient({ region });
  const inFlightIncidents = new Set();
  const statusByIncident = new Map();
  const trace = createAiTraceLogger({ logger, component: 'QUEUE' });

  async function processBatch(records = [], onJob) {
    const batchItemFailures = [];
    const results = [];

    for (const record of records) {
      const messageId = record.messageId || record.MessageId;
      let incidentId = null;
      let jobId = messageId || null;
      let correlationId = ensureCorrelationId(null, messageId);
      const startedAt = Date.now();

      try {
        const body = record.body ?? record.Body;
        const job = typeof body === 'string' ? JSON.parse(body) : body;
        incidentId = job?.incident?.incidentId;
        jobId = job?.jobId || messageId || null;
        correlationId = ensureCorrelationId(job?.correlationId, messageId);

        if (!incidentId) {
          throw new Error('SQS job message missing incident.incidentId');
        }

        trace.info('ai.job_consumption_started', {
          correlationId,
          jobId,
          incidentId,
          projectId: job?.incident?.projectId,
          messageId
        });

        if (inFlightIncidents.has(incidentId)) {
          trace.warn('ai.job_duplicate_detected', {
            correlationId,
            jobId,
            incidentId,
            messageId,
            status: 'duplicate_in_flight'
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

        const analysis = await onJob({ ...job, correlationId, jobId });

        statusByIncident.set(incidentId, {
          status: 'completed',
          completedAt: new Date().toISOString()
        });
        trace.info('ai.job_completed', {
          correlationId,
          jobId,
          incidentId,
          durationMs: Date.now() - startedAt,
          status: 'success'
        });
        results.push({ messageId, incidentId, status: 'completed', analysis });
      } catch (err) {
        if (incidentId) {
          statusByIncident.set(incidentId, {
            status: 'failed',
            error: sanitizeErrorMessage(err),
            failedAt: new Date().toISOString()
          });
        }
        trace.warn('sqs.batch_record_failed', {
          correlationId,
          jobId,
          incidentId,
          messageId,
          durationMs: Date.now() - startedAt,
          errorCode: err?.code || 'JOB_PROCESSING_ERROR',
          status: 'failed',
          reason: sanitizeErrorMessage(err)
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
