import { AuthenticationError, ValidationError } from '../../shared/index.js';
import { createAiTraceLogger, ensureCorrelationId, sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

function classifyQueueError(err, attempts, maxSchemaRetries = 1) {
  if (
    err instanceof AuthenticationError ||
    err?.isConfigError === true ||
    err?.code === 'NOT_FOUND'
  ) {
    return { retryable: false, failureClass: 'non_retryable_auth_or_config' };
  }
  if (err instanceof ValidationError || err?.isSchemaValidationError === true) {
    // Allow at most 1 bounded recovery attempt for deterministic schema/JSON failures, then dead-letter
    const retryable = attempts <= maxSchemaRetries;
    return { retryable, failureClass: 'invalid_structured_output' };
  }
  if (err?.isTimeout === true || err?.code === 'AI_TIMEOUT') {
    return { retryable: true, failureClass: 'provider_timeout' };
  }
  return { retryable: true, failureClass: 'transient_provider_or_network' };
}

/**
 * Durable SQLite-backed local AI investigation queue.
 * Replaces in-memory memoryAiQueue while keeping AWS SQS untouched.
 */
export function createDurableLocalAiQueue({
  dataRepository,
  runInvestigation,
  logger = null,
  leaseMs = 90000,
  leaseHeartbeatMs = null,
  concurrency = 1,
  maxAttempts = 3,
  baseDelayMs = 1000,
  maxDelayMs = 30000,
  jitterMs = 250,
  isEnabled = () => true
}) {
  const effectiveConcurrency = Math.max(1, Number(concurrency || 1));
  const effectiveHeartbeatMs =
    leaseHeartbeatMs !== null && leaseHeartbeatMs !== undefined
      ? Math.max(10, Number(leaseHeartbeatMs))
      : Math.max(5000, Math.floor(leaseMs / 3));
  const trace = createAiTraceLogger({ logger, component: 'AI_QUEUE' });
  let draining = false;
  let retryTimer = null;
  let stopped = false;

  function enqueue(payload, options = {}) {
    const correlationId = ensureCorrelationId(payload?.correlationId || options.correlationId);
    const res = dataRepository.enqueueDurableAiJob(
      { ...payload, correlationId },
      { maxAttempts, ...options, correlationId }
    );

    if (res.duplicate) {
      trace.warn('ai.queue.claim_conflict', {
        correlationId,
        jobId: res.jobId,
        incidentId: payload?.incident?.incidentId || payload?.incidentId,
        projectId: payload?.incident?.projectId || payload?.projectId,
        status: res.status
      });
    } else {
      trace.info('ai.queue.persisted', {
        correlationId,
        jobId: res.jobId,
        incidentId: payload?.incident?.incidentId || payload?.incidentId,
        projectId: payload?.incident?.projectId || payload?.projectId,
        status: 'pending'
      });
    }
    return res;
  }

  function recoverExpiredLeases() {
    const res = dataRepository.recoverExpiredLeases('ai_analysis', {
      forceAllProcessing: false,
      maxAttempts
    });
    for (const job of res.recoveredJobs || []) {
      trace.warn('ai.queue.recovered', {
        correlationId: job.correlationId,
        jobId: job.jobId,
        incidentId: job.incidentId,
        status: job.outcome
      });
    }
    return res;
  }

  function extendLease(rowId, jobMeta = {}) {
    const res = dataRepository.extendLocalJobLease(rowId, leaseMs);
    if (res.extended) {
      trace.debug('ai.queue.lease_extended', {
        correlationId: jobMeta.correlationId,
        jobId: jobMeta.jobId,
        incidentId: jobMeta.incidentId,
        leaseExpiresAt: res.leaseExpiresAt
      });
    }
    return res;
  }

  async function processNext() {
    const claimed = dataRepository.claimPendingLocalJobs('ai_analysis', 1, {
      leaseMs,
      maxAttempts
    });
    if (claimed.length === 0) return { processed: false };

    const job = claimed[0];
    const correlationId = ensureCorrelationId(job.correlationId, job.jobId);
    const jobTrace = trace.child({
      correlationId,
      jobId: job.jobId,
      incidentId: job.incidentId,
      projectId: job.projectId,
      requestId: job.requestId
    });

    jobTrace.info('ai.queue.claimed', {
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      leaseExpiresAt: job.leaseExpiresAt,
      status: 'processing'
    });

    const idempotencyKey = job.jobId ? `job-${job.jobId}` : '';

    try {
      // Crash-after-persistence idempotency guard
      if (idempotencyKey && job.incidentId) {
        const existing = await dataRepository.getAnalysisResultsByIncidentId('', job.incidentId);
        if (existing.some((r) => r.analysisId === idempotencyKey)) {
          dataRepository.completeLocalJob(job.id);
          jobTrace.info('ai.queue.completed', {
            status: 'idempotent_already_persisted',
            attempts: job.attempts
          });
          return { processed: true, status: 'completed', idempotent: true, job };
        }
      }

      if (job.projectId && job.incidentId && typeof dataRepository.updateIncidentAnalysisStatus === 'function') {
        await dataRepository.updateIncidentAnalysisStatus('', {
          projectId: job.projectId,
          incidentId: job.incidentId,
          aiJobStatus: 'investigating'
        });
      }

      let leaseTimer = null;
      if (effectiveHeartbeatMs > 0 && effectiveHeartbeatMs < leaseMs) {
        leaseTimer = setInterval(() => {
          extendLease(job.id, { correlationId, jobId: job.jobId, incidentId: job.incidentId });
        }, effectiveHeartbeatMs);
        leaseTimer.unref?.();
      }

      try {
        await runInvestigation({
          ...job.payload,
          jobId: job.jobId,
          correlationId,
          requestId: job.requestId,
          idempotencyKey,
          onStageChange: async (stage) => {
            if (job.projectId && job.incidentId && typeof dataRepository.updateIncidentAnalysisStatus === 'function') {
              await dataRepository.updateIncidentAnalysisStatus('', {
                projectId: job.projectId,
                incidentId: job.incidentId,
                aiJobStatus: stage
              });
            }
          },
          extendLease: () => extendLease(job.id, { correlationId, jobId: job.jobId, incidentId: job.incidentId })
        });
      } finally {
        if (leaseTimer) {
          clearInterval(leaseTimer);
        }
      }

      dataRepository.completeLocalJob(job.id);
      jobTrace.info('ai.queue.completed', {
        status: 'completed',
        attempts: job.attempts
      });
      return { processed: true, status: 'completed', idempotent: false, job };
    } catch (err) {
      const { retryable, failureClass } = classifyQueueError(err, job.attempts, 1);
      const outcome = dataRepository.retryOrDeadLetterLocalJob(job.id, err.message, {
        retryable,
        maxAttempts: job.maxAttempts,
        baseDelayMs,
        maxDelayMs,
        jitterMs
      });

      jobTrace.error('ai.queue.processing_failed', {
        attempts: outcome.attempts,
        maxAttempts: outcome.maxAttempts,
        errorCode: err?.code || 'AI_QUEUE_ERROR',
        failureClass,
        retryable,
        reason: sanitizeErrorMessage(err)
      });

      if (job.projectId && job.incidentId && typeof dataRepository.updateIncidentAnalysisStatus === 'function') {
        await dataRepository.updateIncidentAnalysisStatus('', {
          projectId: job.projectId,
          incidentId: job.incidentId,
          aiJobStatus: outcome.status === 'dead_letter' ? 'dead_letter' : 'failed'
        });
      }

      if (outcome.status === 'dead_letter') {
        jobTrace.error('ai.queue.dead_lettered', {
          attempts: outcome.attempts,
          maxAttempts: outcome.maxAttempts,
          status: 'dead_letter'
        });
      } else if (outcome.status === 'pending') {
        jobTrace.warn('ai.queue.retry_scheduled', {
          attempts: outcome.attempts,
          maxAttempts: outcome.maxAttempts,
          nextRetryAt: outcome.nextRetryAt,
          delayMs: outcome.delayMs,
          status: 'pending'
        });
      }

      return { processed: true, status: outcome.status, nextDelayMs: outcome.delayMs || null, job };
    }
  }

  async function drain() {
    if (stopped || draining || !isEnabled()) return;
    draining = true;
    let nextRetryDelay = null;

    try {
      const workerLoop = async () => {
        while (!stopped && isEnabled()) {
          const res = await processNext();
          if (!res.processed) break;
          if (res.nextDelayMs && (nextRetryDelay === null || res.nextDelayMs < nextRetryDelay)) {
            nextRetryDelay = res.nextDelayMs;
          }
        }
      };

      const workers = Array.from({ length: effectiveConcurrency }, () => workerLoop());
      await Promise.all(workers);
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
    return dataRepository.getLocalQueueHealth('ai_analysis');
  }

  return {
    enqueue,
    recoverExpiredLeases,
    extendLease,
    processNext,
    drain,
    stop,
    getHealth
  };
}
