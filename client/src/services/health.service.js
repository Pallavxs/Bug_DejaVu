import { apiRequest } from './apiClient.js';

export function fetchHealthStatus({ deep = false } = {}) {
  return apiRequest(deep ? '/v1/health?deep=true' : '/v1/health');
}
