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
      const incident = job?.incident;
      if (!incident || !incident.incidentId) {
        throw new Error('Analysis job is missing incident metadata');
      }

      const seedLogs = Array.isArray(job.logs) ? job.logs.slice(0, maxLogs) : [];
      const anchorTime = new Date(
        incident.lastSeenAt || incident.createdAt || seedLogs[0]?.timestamp || Date.now()
      );
      const fromIso = new Date(anchorTime.getTime() - windowMinutes * 60 * 1000).toISOString();
      const toIso = anchorTime.toISOString();

      let earlierServiceLogs = [];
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
          logger?.warn?.('Could not fetch earlier service logs; proceeding with job logs', {
            incidentId: incident.incidentId,
            error: err.message
          });
        }

        try {
          const history = await backendClient.fetchProjectIncidents(incident.projectId, { limit: 5 });
          relatedIncidents = history
            .filter((item) => item.incidentId !== incident.incidentId)
            .slice(0, 4);
        } catch (err) {
          logger?.warn?.('Could not fetch related incident history', {
            incidentId: incident.incidentId,
            error: err.message
          });
        }
      }

      // Deduplicate logs by eventId while respecting maxLogs bound
      const byId = new Map();
      for (const log of [...seedLogs, ...earlierServiceLogs]) {
        if (log?.eventId && !byId.has(log.eventId)) {
          byId.set(log.eventId, log);
        }
        if (byId.size >= maxLogs) break;
      }

      const boundedLogs = [...byId.values()].sort((a, b) =>
        String(a.timestamp || '').localeCompare(String(b.timestamp || ''))
      );

      return {
        incident,
        evidenceKey: job.evidenceKey || null,
        timeWindow: { from: fromIso, to: toIso },
        contextLogs: boundedLogs,
        validEventIds: new Set(boundedLogs.map((l) => l.eventId)),
        stackTraces: extractStackTraces(boundedLogs),
        traceIds: collectUnique(boundedLogs, (l) => l.traceId),
        requestIds: collectUnique(boundedLogs, (l) => l.requestId),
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
