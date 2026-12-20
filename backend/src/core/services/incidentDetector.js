import crypto from 'node:crypto';
import { SEVERITY_LEVELS } from '../../shared/index.js';

/**
 * Normalize dynamic tokens (UUIDs, hex IDs, IPs, numbers, timestamps) so repeated
 * occurrences of the same underlying error map to a stable fingerprint.
 */
export function normalizeErrorSignature(message = '') {
  return String(message)
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?z?\b/gi, '<timestamp>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<ip>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\b\d+\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeErrorFingerprint(event) {
  const signature = normalizeErrorSignature(event.message);
  const raw = `${event.projectId}:${event.service}:${event.level}:${signature}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export function isIncidentCandidate(event) {
  return event.level === SEVERITY_LEVELS.ERROR || event.level === SEVERITY_LEVELS.FATAL;
}

/**
 * Prune timestamps outside the burst window and append the current event timestamp.
 */
export function updateBurstWindow(existingTimestamps = [], eventTimestampIso, windowMs = 60000) {
  const eventMs = new Date(eventTimestampIso).getTime();
  const cutoff = eventMs - windowMs;
  const recent = existingTimestamps
    .filter((ts) => {
      const ms = new Date(ts).getTime();
      return !Number.isNaN(ms) && ms >= cutoff && ms <= eventMs + windowMs;
    })
    .slice(-49);

  recent.push(eventTimestampIso);
  return recent;
}

export function classifyIncidentSeverity(eventLevel, burstCount = 1, burstThreshold = 3) {
  if (eventLevel === SEVERITY_LEVELS.FATAL) {
    return SEVERITY_LEVELS.FATAL;
  }
  if (eventLevel === SEVERITY_LEVELS.ERROR && burstCount >= burstThreshold) {
    return SEVERITY_LEVELS.FATAL;
  }
  return eventLevel;
}
