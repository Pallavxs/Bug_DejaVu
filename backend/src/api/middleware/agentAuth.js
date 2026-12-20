import crypto from 'node:crypto';
import { AuthenticationError } from '../../shared/index.js';

function extractAgentKey(headers = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
  );

  if (typeof normalized['x-agent-key'] === 'string' && normalized['x-agent-key'].trim() !== '') {
    return normalized['x-agent-key'].trim();
  }

  const auth = normalized.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }

  return '';
}

/**
 * Validate agent authentication against configured API key using constant-time comparison.
 */
export function verifyAgentAuth(event, expectedKey) {
  if (!expectedKey) {
    throw new AuthenticationError('Agent authentication is not configured on backend');
  }

  const providedKey = extractAgentKey(event?.headers);
  if (!providedKey) {
    throw new AuthenticationError('Missing agent credentials');
  }

  const providedBuf = Buffer.from(providedKey, 'utf8');
  const expectedBuf = Buffer.from(expectedKey, 'utf8');

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new AuthenticationError('Invalid agent credentials');
  }
}
