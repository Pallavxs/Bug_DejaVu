import { SEVERITY_LEVELS, normalizeLogEvent } from '../../shared/index.js';
import { redactSensitiveText } from '../redaction/redactor.js';

function inferSeverity(message, explicitLevel) {
  if (explicitLevel) return explicitLevel;
  const lower = String(message || '').toLowerCase();
  if (lower.includes('fatal') || lower.includes('panic')) return SEVERITY_LEVELS.FATAL;
  if (lower.includes('error') || lower.includes('exception') || lower.includes('failed')) {
    return SEVERITY_LEVELS.ERROR;
  }
  if (lower.includes('warn')) return SEVERITY_LEVELS.WARN;
  if (lower.includes('debug')) return SEVERITY_LEVELS.DEBUG;
  return SEVERITY_LEVELS.INFO;
}

/**
 * Normalize and redact a raw connector log record into the unified @btm/shared event contract.
 */
export function normalizeAgentLog(rawRecord, config) {
  const redactedMessage = redactSensitiveText(rawRecord.message || '');
  const level = inferSeverity(redactedMessage, rawRecord.level);

  return normalizeLogEvent({
    projectId: config.projectId,
    source: rawRecord.source,
    service: rawRecord.service || 'unknown-service',
    environment: config.environment,
    level,
    message: redactedMessage,
    timestamp: rawRecord.timestamp,
    traceId: rawRecord.traceId ?? null,
    requestId: rawRecord.requestId ?? null,
    containerId: rawRecord.containerId ?? null,
    metadata: rawRecord.metadata || {},
    agentId: config.agentId
  });
}
