import { apiRequest } from './apiClient.js';

export function fetchIncidentAnalysis(incidentId) {
  return apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}/analysis-results`);
}

export function triggerIncidentAnalysis(incidentId) {
  return apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}/analyze`, {
    method: 'POST'
  });
}
