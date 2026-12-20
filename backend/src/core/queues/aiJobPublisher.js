import crypto from 'node:crypto';
import { createAiTraceLogger, ensureCorrelationId } from '../../ai/utils/aiTraceLogger.js';

export function createAiJobPublisher({ sqsRepository, queueUrl, logger = null }) {
  const trace = createAiTraceLogger({ logger, component: 'QUEUE' });

  return {
    async publishAnalysisJob({
      incident,
      evidenceKey,
      relatedEvents = [],
      correlationId = null,
      jobId = null,
      origin = 'automatic'
    }) {
      const resolvedJobId = jobId || crypto.randomUUID();
      const resolvedCorrelationId = ensureCorrelationId(
        correlationId || incident?.correlationId || incident?.correlation?.traceIds?.[0]
      );

      const payload = {
        schemaVersion: '1.0',
        jobType: 'INCIDENT_ANALYSIS',
        jobId: resolvedJobId,
        correlationId: resolvedCorrelationId,
        origin,
        enqueuedAt: new Date().toISOString(),
        incident: {
          incidentId: incident.incidentId,
          projectId: incident.projectId,
          service: incident.service,
          source: incident.source || incident?.correlation?.source || relatedEvents[0]?.source || null,
          title: incident.title,
          severity: incident.severity,
          fingerprint: incident.fingerprint,
          firstSeenAt: incident.firstSeenAt,
          lastSeenAt: incident.lastSeenAt,
          occurrenceCount: incident.occurrenceCount
        },
        evidenceKey,
        logs: relatedEvents.slice(0, 25)
      };

      trace.info('ai.job_created', {
        correlationId: resolvedCorrelationId,
        jobId: resolvedJobId,
        incidentId: incident.incidentId,
        projectId: incident.projectId
      });

      const result = await sqsRepository.sendMessage(queueUrl, payload);

      trace.info('ai.job_queued', {
        correlationId: resolvedCorrelationId,
        jobId: resolvedJobId,
        incidentId: incident.incidentId,
        projectId: incident.projectId,
        status: queueUrl ? 'sqs_queued' : 'local_queued'
      });

      return result;
    }
  };
}
