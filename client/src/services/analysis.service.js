import { apiRequest } from './apiClient.js';

export function createClientCorrelationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `corr-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function logFrontendAiEvent(level, event, fields = {}) {
  if (typeof console === 'undefined') return;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    component: 'FRONTEND_AI',
    event,
    ...fields
  };
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
  fn?.(JSON.stringify(entry));
}

export function fetchProjectInvestigations(projectId, params = {}) {
  const qs = new URLSearchParams();
  if (params.service) qs.set('service', params.service);
  if (params.source && params.source !== 'all') qs.set('source', params.source);
  if (params.aiJobStatus && params.aiJobStatus !== 'all') qs.set('aiJobStatus', params.aiJobStatus);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiRequest(`/v1/projects/${encodeURIComponent(projectId)}/investigations${suffix}`);
}

export function retryIncidentAnalysis(incidentId, correlationId = createClientCorrelationId()) {
  return apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}/retry`, {
    method: 'POST',
    headers: {
      'X-Correlation-Id': correlationId
    }
  });
}

export function fetchIncidentAnalysis(incidentId) {
  return apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}/analysis-results`);
}

export async function triggerIncidentAnalysis(incidentId, correlationId = createClientCorrelationId()) {
  const startedAt = Date.now();
  logFrontendAiEvent('info', 'investigation.request_sent', {
    incidentId,
    correlationId
  });

  try {
    const res = await apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}/analyze`, {
      method: 'POST',
      timeoutMs: 35000,
      headers: {
        'X-Correlation-Id': correlationId
      }
    });
    logFrontendAiEvent('info', 'investigation.response_received', {
      incidentId,
      correlationId: res?.correlationId || correlationId,
      durationMs: Date.now() - startedAt,
      status: 'success'
    });
    return res;
  } catch (err) {
    const isTimeout = err?.code === 'TIMEOUT';
    logFrontendAiEvent(isTimeout ? 'warn' : 'error', isTimeout ? 'investigation.timeout' : 'investigation.failed', {
      incidentId,
      correlationId,
      durationMs: Date.now() - startedAt,
      errorCode: err?.code || 'REQUEST_FAILED',
      status: 'failed'
    });
    throw err;
  }
}
