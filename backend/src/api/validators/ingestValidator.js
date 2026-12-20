import { ValidationError, validateHeartbeat, validateLogBatch } from '../../shared/index.js';

export function parseJsonBody(event) {
  if (!event || event.body === undefined || event.body === null || event.body === '') {
    throw new ValidationError('Request body is required');
  }

  if (typeof event.body === 'object') {
    return event.body;
  }

  try {
    return JSON.parse(event.body);
  } catch {
    throw new ValidationError('Request body must be valid JSON');
  }
}

export function validateLogsIngestRequest(event) {
  const body = parseJsonBody(event);
  const events = Array.isArray(body) ? body : body.events;
  return validateLogBatch(events);
}

export function validateHeartbeatRequest(event) {
  const body = parseJsonBody(event);
  return validateHeartbeat(body);
}
