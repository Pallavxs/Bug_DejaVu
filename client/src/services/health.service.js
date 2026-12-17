import { apiRequest } from './apiClient.js';

export function fetchHealthStatus() {
  return apiRequest('/v1/health');
}
