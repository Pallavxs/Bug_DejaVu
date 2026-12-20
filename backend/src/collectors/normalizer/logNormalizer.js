import { EVENT_LIMITS, SEVERITY_LEVELS, normalizeLogEvent } from '../../shared/index.js';
import { redactSensitiveText } from '../redaction/redactor.js';

function stripAnsiCodes(text) {
  return String(text || '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '');
}

export function inferSeverity(message, explicitLevel) {
  if (explicitLevel) return explicitLevel;
  const lower = String(message || '').toLowerCase();
  if (/\b(fatal|panic|critical)\b/.test(lower)) return SEVERITY_LEVELS.FATAL;
  if (/\b(error|err|exception|unhandled|econnrefused|etimedout|failed)\b/.test(lower)) {
    return SEVERITY_LEVELS.ERROR;
  }
  if (/\b(warn|warning)\b/.test(lower)) return SEVERITY_LEVELS.WARN;
  if (/\b(debug|trace)\b/.test(lower)) return SEVERITY_LEVELS.DEBUG;
  return SEVERITY_LEVELS.INFO;
}

function truncateUtf8(str, maxBytes) {
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  const suffix = ' ...[truncated]';
  const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  let out = '';
  for (const ch of str) {
    if (Buffer.byteLength(out + ch, 'utf8') > budget) break;
    out += ch;
  }
  return out + suffix;
}

function boundMetadata(metadata = {}) {
  const safe = { ...(metadata && typeof metadata === 'object' ? metadata : {}) };
  if (Buffer.byteLength(JSON.stringify(safe), 'utf8') <= EVENT_LIMITS.MAX_METADATA_BYTES) {
    return safe;
  }
  if (safe.containerLabels) {
    delete safe.containerLabels;
  }
  if (Buffer.byteLength(JSON.stringify(safe), 'utf8') <= EVENT_LIMITS.MAX_METADATA_BYTES) {
    return safe;
  }
  // Keep only core identifying keys if still oversized
  return {
    containerName: safe.containerName ?? undefined,
    containerId: safe.containerId ?? undefined,
    serviceName: safe.serviceName ?? undefined,
    stream: safe.stream ?? undefined,
    deploymentId: safe.deploymentId ?? undefined,
    deploymentStatus: safe.deploymentStatus ?? undefined,
    projectName: safe.projectName ?? undefined,
    sourceTimestamp: safe.sourceTimestamp ?? undefined
  };
}

/**
 * Normalize and redact a raw connector log record into the unified @btm/shared event contract.
 */
export function normalizeAgentLog(rawRecord, config) {
  const cleanText = stripAnsiCodes(rawRecord.message || '');
  const redactedMessage = truncateUtf8(redactSensitiveText(cleanText), EVENT_LIMITS.MAX_MESSAGE_BYTES);
  const level = inferSeverity(redactedMessage, rawRecord.level);
  const boundedMetadata = boundMetadata(rawRecord.metadata || {});

  return normalizeLogEvent({
    eventId: rawRecord.eventId,
    projectId: config.projectId,
    source: rawRecord.source,
    service: rawRecord.service || 'unknown-service',
    environment: config.environment,
    level,
    message: redactedMessage,
    timestamp: rawRecord.timestamp,
    traceId: rawRecord.traceId ?? null,
    requestId: rawRecord.requestId ?? null,
    containerId: rawRecord.containerId ?? boundedMetadata.containerId ?? null,
    metadata: boundedMetadata,
    agentId: config.agentId
  });
}
