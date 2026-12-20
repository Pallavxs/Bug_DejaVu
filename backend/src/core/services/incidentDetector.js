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

const FAILURE_SIGNAL_PATTERNS = [
  /\bunhandled(?:rejection|exception)\b/i,
  /\b(?:uncaught\s+exception|typeerror|referenceerror|syntaxerror|rangeerror)\b/i,
  /\btraceback\s*\(most recent call last\)/i,
  /\bat\s+\S+\s+\([^)]+:\d+:\d+\)/,
  /\b(?:econnrefused|etimedout|enotfound|econnreset|socket hang up)\b/i,
  /\b(?:crashloopbackoff|oomkilled|segmentation fault|panic:)\b/i,
  /\b(?:database connection failed|connection refused|failed to connect to)\b/i
];

export function isIncidentCandidate(event) {
  if (!event) return false;
  if (event.level === SEVERITY_LEVELS.ERROR || event.level === SEVERITY_LEVELS.FATAL) {
    return true;
  }

  // Only inspect structured error metadata or crash/exception signatures on WARN
  // so normal INFO/DEBUG logs mentioning "error" (e.g. "0 errors") never trigger false incidents.
  if (event.level === SEVERITY_LEVELS.WARN) {
    const meta = event.metadata || {};
    if (
      meta.error ||
      meta.exception ||
      meta.stack ||
      (typeof meta.exitCode === 'number' && meta.exitCode > 0) ||
      (typeof meta.statusCode === 'number' && meta.statusCode >= 500)
    ) {
      return true;
    }

    const msg = String(event.message || '');
    return FAILURE_SIGNAL_PATTERNS.some((pattern) => pattern.test(msg));
  }

  return false;
}

/**
 * Decide whether an existing deduplicated incident should trigger a fresh automatic AI investigation.
 * Applies cooldown and active-investigation guards to prevent unlimited AI jobs on repeated errors.
 */
export function shouldTriggerReinvestigation(
  existingIncident,
  event,
  { cooldownMs = 600000, nextSeverity = null, burstCount = 1, burstThreshold = 3 } = {}
) {
  if (!existingIncident) {
    return { trigger: true, reason: 'new_incident' };
  }

  const activeStatuses = new Set(['queued', 'collecting_context', 'investigating', 'running']);
  if (activeStatuses.has(existingIncident.aiJobStatus)) {
    return { trigger: false, reason: 'investigation_already_active' };
  }

  const lastAnalyzedMs = existingIncident.analyzedAt
    ? new Date(existingIncident.analyzedAt).getTime()
    : 0;
  const eventMs = new Date(event?.timestamp || Date.now()).getTime();
  const elapsedMs = lastAnalyzedMs > 0 && !Number.isNaN(eventMs) ? eventMs - lastAnalyzedMs : Infinity;

  if (existingIncident.aiJobStatus === 'pending' && !existingIncident.latestAnalysisId) {
    return { trigger: true, reason: 'no_analysis_yet' };
  }

  // Severity escalated (e.g., error -> fatal) and cooldown elapsed (or half-cooldown for escalation)
  const escalatedToFatal =
    nextSeverity === SEVERITY_LEVELS.FATAL && existingIncident.severity !== SEVERITY_LEVELS.FATAL;
  if (escalatedToFatal && elapsedMs >= Math.min(cooldownMs, 60000)) {
    return { trigger: true, reason: 'severity_escalated_to_fatal' };
  }

  if (elapsedMs >= cooldownMs && burstCount >= burstThreshold) {
    return { trigger: true, reason: 'cooldown_elapsed_with_burst' };
  }

  return { trigger: false, reason: 'cooldown_active' };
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
