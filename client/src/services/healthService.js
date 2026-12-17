import { API_CONFIG } from '../constants/api.js';
import { apiRequest } from './apiClient.js';

export function fetchHealthStatus() {
  return apiRequest(API_CONFIG.ENDPOINTS.HEALTH);
}
