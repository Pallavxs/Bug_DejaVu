function extractDeploymentId(event) {
  const meta = event?.metadata || {};
  return meta.deploymentId || meta.version || meta.release || null;
}

/**
 * Correlate a target log event against candidate recent events using:
 * - traceId
 * - requestId
 * - service name
 * - deployment identifier
 * - timestamp proximity window (supporting evidence only, not proof of causality)
 */
export function correlateEvents(targetEvent, candidateEvents = [], { windowMs = 60000 } = {}) {
  const targetMs = new Date(targetEvent.timestamp).getTime();
  const targetDeploy = extractDeploymentId(targetEvent);
  const correlated = [];

  for (const candidate of candidateEvents) {
    if (!candidate || candidate.eventId === targetEvent.eventId) continue;

    const signals = [];
    if (targetEvent.traceId && candidate.traceId === targetEvent.traceId) {
      signals.push('traceId');
    }
    if (targetEvent.requestId && candidate.requestId === targetEvent.requestId) {
      signals.push('requestId');
    }
    if (targetEvent.service && candidate.service === targetEvent.service) {
      signals.push('service');
    }
    const candidateDeploy = extractDeploymentId(candidate);
    if (targetDeploy && candidateDeploy === targetDeploy) {
      signals.push('deploymentId');
    }

    const candidateMs = new Date(candidate.timestamp).getTime();
    const withinWindow = !Number.isNaN(candidateMs) && Math.abs(targetMs - candidateMs) <= windowMs;
    if (withinWindow) {
      signals.push('timestampWindow');
    }

    // Require at least one identity/service/deployment signal OR timestamp proximity
    const hasStrongSignal =
      signals.includes('traceId') ||
      signals.includes('requestId') ||
      signals.includes('deploymentId') ||
      signals.includes('service');

    if (hasStrongSignal || withinWindow) {
      correlated.push({
        eventId: candidate.eventId,
        service: candidate.service,
        level: candidate.level,
        timestamp: candidate.timestamp,
        signals
      });
    }
  }

  return {
    relatedEventIds: correlated.map((c) => c.eventId).slice(0, 25),
    signalsSummary: [...new Set(correlated.flatMap((c) => c.signals))],
    correlatedEvents: correlated.slice(0, 25),
    causalityNote: 'Timestamp proximity is supporting evidence only, not proof of causality.'
  };
}
