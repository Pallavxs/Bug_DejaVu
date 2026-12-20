const REDACTION_PATTERNS = [
  // Bearer / Authorization tokens
  { pattern: /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, replacement: '$1[REDACTED]' },
  // AWS Access Key IDs
  { pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[REDACTED_AWS_KEY]' },
  // Generic key=value or key: value secrets
  {
    pattern: /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,
    replacement: '$1[REDACTED]'
  },
  // Database / AMQP connection URLs with embedded credentials
  {
    pattern: /((?:postgres|postgresql|mysql|mongodb|redis|amqps?):\/\/[^:\s]+:)[^@\s]+(@)/gi,
    replacement: '$1[REDACTED]$2'
  }
];

/**
 * Redact sensitive credentials and tokens from untrusted log strings.
 * @param {string} text
 * @returns {string}
 */
export function redactSensitiveText(text) {
  if (typeof text !== 'string') return '';
  let result = text;
  for (const { pattern, replacement } of REDACTION_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}
