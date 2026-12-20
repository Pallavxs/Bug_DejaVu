import crypto from 'node:crypto';

/**
 * Normalize an ISO-8601 timestamp string to fixed 9-digit nanosecond precision
 * (`YYYY-MM-DDTHH:mm:ss.nnnnnnnnnZ`) so sub-millisecond ordering and comparisons
 * are preserved accurately across Docker and Railway logs.
 * @param {string} rawTs
 * @returns {string}
 */
export function padIsoTimestampNs(rawTs) {
  const str = String(rawTs || '').trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/i);
  if (match) {
    const frac = (match[2] || '').slice(0, 9).padEnd(9, '0');
    return `${match[1]}.${frac}Z`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return padIsoTimestampNs(parsed.toISOString());
  }
  return '';
}

/**
 * Generate a deterministic UUID-formatted eventId from stable log identity fields
 * so backend idempotency (`processed_events`) prevents duplicate ingestion on retries
 * or restarts without blocking legitimately distinct identical messages.
 * @param {Array<string | number | null | undefined>} parts
 * @returns {string}
 */
export function createDeterministicEventId(parts) {
  const input = parts.map((p) => (p === null || p === undefined ? '' : String(p))).join('|');
  const hex = crypto.createHash('sha256').update(input).digest('hex').slice(0, 32);
  // Format as UUID v4/v5 compatible string: 8-4-4-4-12
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32)
  ].join('-');
}

/**
 * Add key to a Set while keeping memory bounded (FIFO eviction).
 * @param {Set<string>} set
 * @param {string} key
 * @param {number} maxSize
 */
export function addBoundedKey(set, key, maxSize = 2000) {
  if (set.has(key)) return false;
  set.add(key);
  while (set.size > maxSize) {
    const oldest = set.values().next().value;
    set.delete(oldest);
  }
  return true;
}
