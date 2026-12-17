import { apiRequest } from './apiClient.js';

export function fetchProjectAgents(projectId) {
  return apiRequest(`/v1/projects/${encodeURIComponent(projectId)}/agents`);
}
