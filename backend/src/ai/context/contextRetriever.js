import { createAiTraceLogger, ensureCorrelationId, sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

function extractStackTraces(logs) {
  return logs
    .filter((l) => typeof l.message === 'string' && /\bat\s+\S+|Error:|Exception:|Traceback/i.test(l.message))
    .map((l) => ({ eventId: l.eventId, service: l.service, message: l.message }))
    .slice(0, 10);
}

function collectUnique(logs, extractor) {
  const set = new Set();
  for (const log of logs) {
    const val = extractor(log);
    if (typeof val === 'string' && val.trim() !== '') {
      set.add(val.trim());
    }
  }
  return [...set];
}

/**
 * Retrieves bounded incident evidence. Never fetches unrestricted project logs.
 */
export function createContextRetriever({
  backendClient = null,
  maxLogs = 30,
  windowMinutes = 30,
  logger = null
} = {}) {
  return {
    async retrieveForJob(job) {
      const startedAt = Date.now();
      const incident = job?.incident;
      if (!incident || !incident.incidentId) {
        throw new Error('Analysis job is missing incident metadata');
      }

      const correlationId = ensureCorrelationId(job?.correlationId || incident?.correlationId);
      const trace = createAiTraceLogger({
        logger,
        component: 'CONTEXT',
        baseContext: {
          correlationId,
          incidentId: incident.incidentId,
          projectId: incident.projectId,
          jobId: job?.jobId
        }
      });

      trace.info('context.retrieval_started', { status: 'started' });

      const seedLogs = Array.isArray(job.logs) ? job.logs.slice(0, maxLogs) : [];
      const anchorTime = new Date(
        incident.lastSeenAt || incident.createdAt || seedLogs[0]?.timestamp || Date.now()
      );
      const postWindowMinutes = 5;
      const fromIso = new Date(anchorTime.getTime() - windowMinutes * 60 * 1000).toISOString();
      const toIso = new Date(anchorTime.getTime() + postWindowMinutes * 60 * 1000).toISOString();

      let earlierServiceLogs = [];
      let crossServiceLogs = [];
      let relatedIncidents = [];

      if (backendClient && incident.projectId) {
        try {
          earlierServiceLogs = await backendClient.fetchProjectLogs(incident.projectId, {
            service: incident.service,
            from: fromIso,
            to: toIso,
            limit: maxLogs
          });
        } catch (err) {
          trace.warn('context.logs_fetch_failed', {
            errorCode: err?.code || 'CONTEXT_LOG_FETCH_ERROR',
            status: 'degraded',
            reason: sanitizeErrorMessage(err)
          });
        }

        // Fetch bounded cross-service logs within the same window to capture dependent service failures
        try {
          const crossLimit = Math.min(15, maxLogs);
          crossServiceLogs = await backendClient.fetchProjectLogs(incident.projectId, {
            from: fromIso,
            to: toIso,
            limit: crossLimit
          });
        } catch (err) {
          trace.warn('context.cross_service_logs_fetch_failed', {
            errorCode: err?.code || 'CONTEXT_CROSS_LOG_FETCH_ERROR',
            status: 'degraded',
            reason: sanitizeErrorMessage(err)
          });
        }

        try {
          const history = await backendClient.fetchProjectIncidents(incident.projectId, { limit: 6 });
          relatedIncidents = history
            .filter((item) => item.incidentId !== incident.incidentId)
            .slice(0, 5);
        } catch (err) {
          trace.warn('context.incidents_fetch_failed', {
            errorCode: err?.code || 'CONTEXT_INCIDENT_FETCH_ERROR',
            status: 'degraded',
            reason: sanitizeErrorMessage(err)
          });
        }
      }

      // Deduplicate logs by eventId while respecting maxLogs bound
      // Priority: seedLogs -> same-service logs -> trace/request-correlated cross-service logs -> other cross-service logs
      const seedTraceIds = new Set(collectUnique(seedLogs, (l) => l.traceId));
      const seedRequestIds = new Set(collectUnique(seedLogs, (l) => l.requestId));
      const correlatedCrossLogs = crossServiceLogs.filter(
        (l) =>
          l.service !== incident.service &&
          ((l.traceId && seedTraceIds.has(l.traceId)) ||
            (l.requestId && seedRequestIds.has(l.requestId)))
      );
      const otherCrossLogs = crossServiceLogs.filter(
        (l) => !correlatedCrossLogs.includes(l)
      );

      const byId = new Map();
      for (const log of [
        ...seedLogs,
        ...correlatedCrossLogs,
        ...earlierServiceLogs,
        ...otherCrossLogs
      ]) {
        if (log?.eventId && !byId.has(log.eventId)) {
          byId.set(log.eventId, log);
        }
        if (byId.size >= maxLogs) break;
      }

      const boundedLogs = [...byId.values()].sort((a, b) =>
        String(a.timestamp || '').localeCompare(String(b.timestamp || ''))
      );

      const contextChars = boundedLogs.reduce((acc, l) => acc + String(l.message || '').length, 0);
      const durationMs = Date.now() - startedAt;

      if (boundedLogs.length === 0) {
        trace.warn('context.empty_detected', {
          logsRetrieved: 0,
          relatedIncidentsCount: relatedIncidents.length,
          evidenceCount: 0,
          durationMs,
          status: 'empty'
        });
      } else {
        trace.info('context.retrieval_completed', {
          logsRetrieved: boundedLogs.length,
          relatedIncidentsCount: relatedIncidents.length,
          evidenceCount: boundedLogs.length,
          contextChars,
          durationMs,
          status: 'success'
        });
      }

      return {
        incident,
        correlationId,
        evidenceKey: job.evidenceKey || null,
        timeWindow: { from: fromIso, to: toIso },
        contextLogs: boundedLogs,
        validEventIds: new Set(boundedLogs.map((l) => l.eventId)),
        stackTraces: extractStackTraces(boundedLogs),
        traceIds: collectUnique(boundedLogs, (l) => l.traceId),
        requestIds: collectUnique(boundedLogs, (l) => l.requestId),
        affectedServices: collectUnique(boundedLogs, (l) => l.service),
        errorCountInWindow: boundedLogs.filter((l) => l.level === 'error' || l.level === 'fatal').length,
        deployments: collectUnique(
          boundedLogs,
          (l) => l.metadata?.deploymentId || l.metadata?.version || l.metadata?.release
        ),
        relatedIncidents: relatedIncidents.map((r) => ({
          incidentId: r.incidentId,
          service: r.service,
          title: r.title,
          severity: r.severity,
          status: r.status
        }))
      };
    }
  };
}
