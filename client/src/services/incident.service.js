import { apiRequest } from './apiClient.js';

export function fetchProjectIncidents(projectId, params = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return apiRequest(
    `/v1/projects/${encodeURIComponent(projectId)}/incidents${query ? `?${query}` : ''}`
  );
}

export function fetchIncidentById(incidentId) {
  return apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}`);
}
