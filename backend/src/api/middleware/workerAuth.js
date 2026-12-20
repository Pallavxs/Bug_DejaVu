import crypto from 'node:crypto';
import { AuthenticationError } from '../../shared/index.js';

function extractWorkerKey(headers = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );

  if (typeof normalized['x-worker-key'] === 'string' && normalized['x-worker-key'].trim() !== '') {
    return normalized['x-worker-key'].trim();
  }

  const auth = normalized.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }

  return '';
}

/**
 * Authenticate internal AI worker requests separately from collection agents.
 */
export function verifyWorkerAuth(event, expectedKey) {
  if (!expectedKey) {
    throw new AuthenticationError('AI worker authentication is not configured on backend');
  }

  const providedKey = extractWorkerKey(event?.headers);
  if (!providedKey) {
    throw new AuthenticationError('Missing AI worker credentials');
  }

  const providedBuf = Buffer.from(providedKey, 'utf8');
  const expectedBuf = Buffer.from(expectedKey, 'utf8');

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new AuthenticationError('Invalid AI worker credentials');
  }
}
