import crypto from 'node:crypto';
import { ALLOWED_LOG_SOURCES } from '../constants/sources.js';
import { ALLOWED_SEVERITY_LEVELS } from '../constants/severity.js';
import { EVENT_LIMITS } from '../constants/events.js';
import { PayloadTooLargeError, ValidationError } from '../errors/AppError.js';

/**
 * Strip dangerous control characters from untrusted log text while preserving
 * printable characters, tabs, and newlines.
 */
function sanitizeUntrustedText(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeTimestampUtc(timestamp) {
  if (timestamp === undefined || timestamp === null || timestamp === '') {
    return new Date().toISOString();
  }
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError('Invalid timestamp: must be a valid ISO-8601 date or epoch');
  }
  return parsed.toISOString();
}

/**
 * Validate and normalize a single log event into the unified BTM contract.
 * @param {Record<string, unknown>} rawEvent
 * @returns {Record<string, unknown>}
 */
export function normalizeLogEvent(rawEvent) {
  if (!isPlainObject(rawEvent)) {
    throw new ValidationError('Log event must be a JSON object');
  }

  const requiredStrings = ['projectId', 'source', 'service', 'level', 'message', 'agentId'];
  const missing = requiredStrings.filter(
    (field) => typeof rawEvent[field] !== 'string' || rawEvent[field].trim() === ''
  );

  if (missing.length > 0) {
    throw new ValidationError(`Missing or empty required fields: ${missing.join(', ')}`, {
      missingFields: missing
    });
  }

  const source = rawEvent.source.trim().toLowerCase();
  if (!ALLOWED_LOG_SOURCES.includes(source)) {
    throw new ValidationError(`Unsupported log source "${rawEvent.source}"`, {
      allowedSources: ALLOWED_LOG_SOURCES
    });
  }

  const level = rawEvent.level.trim().toLowerCase();
  if (!ALLOWED_SEVERITY_LEVELS.includes(level)) {
    throw new ValidationError(`Unsupported severity level "${rawEvent.level}"`, {
      allowedLevels: ALLOWED_SEVERITY_LEVELS
    });
  }

  const sanitizedMessage = sanitizeUntrustedText(rawEvent.message);
  const messageBytes = Buffer.byteLength(sanitizedMessage, 'utf8');
  if (messageBytes > EVENT_LIMITS.MAX_MESSAGE_BYTES) {
    throw new PayloadTooLargeError(
      `Log message exceeds ${EVENT_LIMITS.MAX_MESSAGE_BYTES} bytes`,
      { messageBytes, maxBytes: EVENT_LIMITS.MAX_MESSAGE_BYTES }
    );
  }

  const metadata = rawEvent.metadata === undefined ? {} : rawEvent.metadata;
  if (!isPlainObject(metadata)) {
    throw new ValidationError('metadata must be a plain object');
  }

  const metadataBytes = Buffer.byteLength(JSON.stringify(metadata), 'utf8');
  if (metadataBytes > EVENT_LIMITS.MAX_METADATA_BYTES) {
    throw new PayloadTooLargeError(
      `Log metadata exceeds ${EVENT_LIMITS.MAX_METADATA_BYTES} bytes`,
      { metadataBytes, maxBytes: EVENT_LIMITS.MAX_METADATA_BYTES }
    );
  }

  const normalized = {
    eventId:
      typeof rawEvent.eventId === 'string' && rawEvent.eventId.trim() !== ''
        ? rawEvent.eventId.trim()
        : crypto.randomUUID(),
    projectId: rawEvent.projectId.trim(),
    source,
    service: rawEvent.service.trim(),
    environment:
      typeof rawEvent.environment === 'string' && rawEvent.environment.trim() !== ''
        ? rawEvent.environment.trim()
        : 'development',
    level,
    message: sanitizedMessage,
    timestamp: normalizeTimestampUtc(rawEvent.timestamp),
    traceId: typeof rawEvent.traceId === 'string' && rawEvent.traceId.trim() !== '' ? rawEvent.traceId.trim() : null,
    requestId: typeof rawEvent.requestId === 'string' && rawEvent.requestId.trim() !== '' ? rawEvent.requestId.trim() : null,
    containerId: typeof rawEvent.containerId === 'string' && rawEvent.containerId.trim() !== '' ? rawEvent.containerId.trim() : null,
    metadata,
    agentId: rawEvent.agentId.trim()
  };

  const totalBytes = Buffer.byteLength(JSON.stringify(normalized), 'utf8');
  if (totalBytes > EVENT_LIMITS.MAX_EVENT_BYTES) {
    throw new PayloadTooLargeError(
      `Normalized log event exceeds ${EVENT_LIMITS.MAX_EVENT_BYTES} bytes`,
      { totalBytes, maxBytes: EVENT_LIMITS.MAX_EVENT_BYTES }
    );
  }

  return normalized;
}

/**
 * Validate and normalize an array of log events.
 * @param {unknown[]} events
 * @returns {Record<string, unknown>[]}
 */
export function validateLogBatch(events) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new ValidationError('events must be a non-empty array');
  }

  if (events.length > EVENT_LIMITS.MAX_BATCH_SIZE) {
    throw new PayloadTooLargeError(
      `Batch size ${events.length} exceeds limit of ${EVENT_LIMITS.MAX_BATCH_SIZE}`,
      { count: events.length, maxBatchSize: EVENT_LIMITS.MAX_BATCH_SIZE }
    );
  }

  return events.map((event) => normalizeLogEvent(event));
}
