import crypto from 'node:crypto';
import { INCIDENT_STATUSES } from '../constants/events.js';
import { ALLOWED_SEVERITY_LEVELS } from '../constants/severity.js';
import { ValidationError } from '../errors/AppError.js';

const ALLOWED_INCIDENT_STATUSES = Object.values(INCIDENT_STATUSES);

/**
 * Validate an incident record.
 * @param {Record<string, unknown>} incident
 */
export function validateIncident(incident) {
  if (!incident || typeof incident !== 'object' || Array.isArray(incident)) {
    throw new ValidationError('Incident must be an object');
  }

  const required = ['incidentId', 'projectId', 'service', 'title', 'severity', 'status'];
  const missing = required.filter(
    (field) => typeof incident[field] !== 'string' || incident[field].trim() === ''
  );

  if (missing.length > 0) {
    throw new ValidationError(`Missing incident fields: ${missing.join(', ')}`);
  }

  if (!ALLOWED_SEVERITY_LEVELS.includes(incident.severity)) {
    throw new ValidationError(`Invalid incident severity "${incident.severity}"`);
  }

  if (!ALLOWED_INCIDENT_STATUSES.includes(incident.status)) {
    throw new ValidationError(`Invalid incident status "${incident.status}"`);
  }

  return incident;
}

/**
 * Create a new normalized incident record.
 */
export function createIncidentRecord({
  projectId,
  service,
  title,
  severity = 'error',
  relatedEventIds = [],
  environment = 'development',
  fingerprint = null,
  occurrenceCount = 1,
  evidenceKey = null,
  correlation = null,
  aiJobStatus = 'pending'
}) {
  const now = new Date().toISOString();
  const record = {
    incidentId: crypto.randomUUID(),
    projectId,
    service,
    environment,
    title,
    severity,
    status: INCIDENT_STATUSES.OPEN,
    fingerprint,
    occurrenceCount,
    firstSeenAt: now,
    lastSeenAt: now,
    relatedEventIds,
    evidenceKey,
    correlation,
    aiJobStatus,
    createdAt: now,
    updatedAt: now
  };

  return validateIncident(record);
}
