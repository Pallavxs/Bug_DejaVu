import { apiRequest } from './apiClient.js';

export function fetchIncidentAnalysis(incidentId) {
  return apiRequest(`/v1/incidents/${encodeURIComponent(incidentId)}/analysis-results`);
}
