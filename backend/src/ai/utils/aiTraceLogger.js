import crypto from 'node:crypto';

const SANITIZE_PATTERNS = [
  { pattern: /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, replacement: '$1[REDACTED]' },
  { pattern: /(x-goog-api-key\s*[:=]\s*)\S+/gi, replacement: '$1[REDACTED]' },
  { pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[REDACTED_AWS_KEY]' },
  {
    pattern: /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,
    replacement: '$1[REDACTED]'
  },
  {
    pattern: /((?:postgres|postgresql|mysql|mongodb|redis|amqps?):\/\/[^:\s]+:)[^@\s]+(@)/gi,
    replacement: '$1[REDACTED]$2'
  }
];

export function sanitizeErrorMessage(errOrMsg) {
  const raw = typeof errOrMsg === 'string' ? errOrMsg : errOrMsg?.message || 'Unknown error';
  let sanitized = String(raw);
  for (const { pattern, replacement } of SANITIZE_PATTERNS) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  return sanitized;
}

export function ensureCorrelationId(existing, fallbackSeed = null) {
  if (typeof existing === 'string' && existing.trim() !== '') {
    return existing.trim();
  }
  if (typeof fallbackSeed === 'string' && fallbackSeed.trim() !== '') {
    return fallbackSeed.trim();
  }
  return crypto.randomUUID();
}

function compactFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Structured diagnostic trace logger for the AI investigation pipeline.
 * Reuses the underlying backend logger and strips unavailable fields.
 */
export function createAiTraceLogger({ logger = null, component, baseContext = {} } = {}) {
  function emit(level, event, fields = {}) {
    if (!logger || typeof logger[level] !== 'function') return;
    const payload = compactFields({
      component,
      event,
      ...baseContext,
      ...fields
    });
    logger[level](event, payload);
  }

  return {
    child(extraContext = {}) {
      return createAiTraceLogger({
        logger,
        component,
        baseContext: { ...baseContext, ...extraContext }
      });
    },
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields)
  };
}
