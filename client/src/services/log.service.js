import { API_CONFIG } from '../constants/api.js';
import { apiRequest } from './apiClient.js';

function buildLogQueryString(params = {}) {
  const qs = new URLSearchParams();
  if (params.source) qs.set('source', params.source);
  if (params.service) qs.set('service', params.service);
  if (params.container) qs.set('container', params.container);
  if (params.level) qs.set('level', params.level);
  if (params.search) qs.set('search', params.search);
  if (params.incidentId) qs.set('incidentId', params.incidentId);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.nextToken) qs.set('nextToken', params.nextToken);
  return qs.toString();
}

export function fetchProjectLogs(projectId, params = {}) {
  const query = buildLogQueryString(params);
  return apiRequest(`/v1/projects/${encodeURIComponent(projectId)}/logs${query ? `?${query}` : ''}`);
}

export function buildLogStreamUrl(projectId, params = {}) {
  const query = buildLogQueryString({
    source: params.source,
    service: params.service,
    container: params.container,
    level: params.level,
    search: params.search
  });
  return `${API_CONFIG.BASE_URL}/v1/projects/${encodeURIComponent(projectId)}/logs/stream${
    query ? `?${query}` : ''
  }`;
}

export function subscribeToLogStream(
  projectId,
  params = {},
  { onConnected, onLog, onSourceStatus, onError } = {}
) {
  const EventSourceCtor = typeof globalThis !== 'undefined' ? globalThis.EventSource : undefined;
  if (typeof EventSourceCtor !== 'function') {
    return null;
  }

  const url = buildLogStreamUrl(projectId, params);
  const es = new EventSourceCtor(url);

  es.addEventListener('connected', (event) => {
    try {
      onConnected?.(JSON.parse(event.data));
    } catch {
      onConnected?.({});
    }
  });

  es.addEventListener('log', (event) => {
    try {
      const parsed = JSON.parse(event.data);
      onLog?.(parsed);
    } catch {
      // Ignore malformed SSE frame
    }
  });

  es.addEventListener('source_status', (event) => {
    try {
      const parsed = JSON.parse(event.data);
      onSourceStatus?.(parsed);
    } catch {
      // Ignore malformed status frame
    }
  });

  es.onerror = (err) => {
    onError?.(err);
  };

  return {
    close() {
      es.close();
    }
  };
}
