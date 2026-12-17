import { apiRequest } from './apiClient.js';

export function fetchProjectLogs(projectId, params = {}) {
  const qs = new URLSearchParams();
  if (params.service) qs.set('service', params.service);
  if (params.level) qs.set('level', params.level);
  if (params.incidentId) qs.set('incidentId', params.incidentId);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.nextToken) qs.set('nextToken', params.nextToken);

  const query = qs.toString();
  return apiRequest(`/v1/projects/${encodeURIComponent(projectId)}/logs${query ? `?${query}` : ''}`);
}
