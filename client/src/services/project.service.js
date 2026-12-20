import { apiRequest } from './apiClient.js';

export function fetchProjects() {
  return apiRequest('/v1/projects');
}

export function createProject(payload) {
  return apiRequest('/v1/projects', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function fetchProjectOverview(projectId) {
  return apiRequest(`/v1/projects/${encodeURIComponent(projectId)}/overview`);
}
