import { API_ENDPOINTS } from '../shared/index.js';
import { jsonResponse } from '../api/httpResponse.js';

function notImplemented(method, endpoint, description) {
  return async function placeholderHandler() {
    return jsonResponse(501, {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: `${method} ${endpoint} is scheduled for a post-Phase-2 release`,
        contract: { method, endpoint, description }
      }
    });
  };
}

export const analyzeIncidentHandler = notImplemented('POST', API_ENDPOINTS.INCIDENT_ANALYZE, 'Trigger AI investigation job');
export const resolveIncidentHandler = notImplemented('POST', API_ENDPOINTS.INCIDENT_RESOLVE, 'Mark an incident as resolved');
