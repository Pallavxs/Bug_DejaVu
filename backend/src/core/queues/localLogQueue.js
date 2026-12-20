import { sanitizeErrorMessage } from '../../ai/utils/aiTraceLogger.js';

/**
 * Durable SQLite-backed local log ingestion queue (`queueType = 'log_ingestion'`).
 * Persists batches before HTTP 202 acknowledgement and uses lease-based atomic claiming.
 */
export function createDurableLocalLogQueue({
  dataRepository,
  logProcessor,
  ensureProject = null,
  logger = null,
  leaseMs = 60000,
  maxAttempts = 3,
  baseDelayMs = 500,
  maxDelayMs = 15000,
  jitterMs = 150
}) {
  let draining = false;
  let drainPending = false;
  let retryTimer = null;
  let stopped = false;

  async function enqueueBatch(payload) {
    if (typeof ensureProject === 'function') {
      const seenProjects = new Set();
      for (const evt of payload?.events || []) {
        if (evt?.projectId && !seenProjects.has(evt.projectId)) {
          seenProjects.add(evt.projectId);
          await ensureProject(evt.projectId);
        }
      }
    }

    const res = dataRepository.enqueueDurableLogBatch(payload, { maxAttempts });
    return {
      messageId: res.jobId,
      mode: 'sqlite',
      duplicate: res.duplicate
    };
  }

  function createSqsAdapter() {
    return {
      async sendMessage(_queueUrl, payload) {
        return enqueueBatch(payload);
      }
    };
  }

  function recoverExpiredLeases() {
    return dataRepository.recoverExpiredLeases('log_ingestion', {
      forceAllProcessing: false,
      maxAttempts
    });
  }

  async function processNextBatch() {
    const jobs = dataRepository.claimPendingLocalJobs('log_ingestion', 25, {
      leaseMs,
      maxAttempts
    });
    if (jobs.length === 0) return { claimed: 0, nextDelayMs: null };

    let nextDelayMs = null;

    for (const job of jobs) {
      try {
        const { batchItemFailures } = await logProcessor.processSqsEvent({
          Records: [
            {
              messageId: job.jobId || `sqlite-job-${job.id}`,
              body: JSON.stringify(job.payload)
            }
          ]
        });

        if (batchItemFailures.length > 0) {
          const outcome = dataRepository.retryOrDeadLetterLocalJob(
            job.id,
            'Partial batch failure during log processing',
            { retryable: true, maxAttempts: job.maxAttempts, baseDelayMs, maxDelayMs, jitterMs }
          );
          if (outcome.delayMs && (nextDelayMs === null || outcome.delayMs < nextDelayMs)) {
            nextDelayMs = outcome.delayMs;
          }
        } else {
          dataRepository.completeLocalJob(job.id);
        }
      } catch (err) {
        const outcome = dataRepository.retryOrDeadLetterLocalJob(job.id, err.message, {
          retryable: true,
          maxAttempts: job.maxAttempts,
          baseDelayMs,
          maxDelayMs,
          jitterMs
        });
        if (outcome.delayMs && (nextDelayMs === null || outcome.delayMs < nextDelayMs)) {
          nextDelayMs = outcome.delayMs;
        }
        logger?.error?.('Local SQLite log queue job failed', {
          jobId: job.jobId || job.id,
          correlationId: job.correlationId,
          status: outcome.status,
          attempts: outcome.attempts,
          message: sanitizeErrorMessage(err)
        });
      }
    }

    return { claimed: jobs.length, nextDelayMs };
  }

  async function drain() {
    if (stopped) return;
    if (draining) {
      drainPending = true;
      return;
    }
    draining = true;
    let nextRetryDelay = null;

    try {
      do {
        drainPending = false;
        while (!stopped) {
          const { claimed, nextDelayMs } = await processNextBatch();
          if (nextDelayMs && (nextRetryDelay === null || nextDelayMs < nextRetryDelay)) {
            nextRetryDelay = nextDelayMs;
          }
          if (claimed === 0) break;
        }
      } while (drainPending && !stopped);
    } finally {
      draining = false;
    }

    if (!stopped && nextRetryDelay !== null && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        drain().catch(() => {});
      }, Math.max(nextRetryDelay, 50));
      retryTimer.unref?.();
    }
  }

  function stop() {
    stopped = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function getHealth() {
    return dataRepository.getLocalQueueHealth('log_ingestion');
  }

  return {
    enqueueBatch,
    createSqsAdapter,
    recoverExpiredLeases,
    processNextBatch,
    drain,
    stop,
    getHealth
  };
}
