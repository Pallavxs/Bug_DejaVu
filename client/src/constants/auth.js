const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

export const COGNITO_CONFIG = Object.freeze({
  USER_POOL_ID: (env.VITE_COGNITO_USER_POOL_ID || '').trim(),
  CLIENT_ID: (env.VITE_COGNITO_CLIENT_ID || '').trim(),
  REGION: (env.VITE_COGNITO_REGION || 'us-east-1').trim(),
  REQUIRE_AUTH: env.VITE_REQUIRE_AUTH === 'true'
});

export function isCognitoConfigured(cfg = COGNITO_CONFIG) {
  return Boolean(cfg.USER_POOL_ID && cfg.CLIENT_ID);
}

/**
 * Matches infrastructure/template.yaml BtmUserPool.Policies.PasswordPolicy.
 */
export const PASSWORD_POLICY = Object.freeze({
  minLength: 12,
  requireLowercase: true,
  requireUppercase: true,
  requireNumber: true,
  requireSymbol: true
});

export function validateEmail(email) {
  const trimmed = String(email || '').trim();
  if (!trimmed) return 'Email address is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  return '';
}

export function validatePassword(password) {
  const val = String(password || '');
  if (val.length < PASSWORD_POLICY.minLength) {
    return `Password must be at least ${PASSWORD_POLICY.minLength} characters.`;
  }
  if (!/[a-z]/.test(val)) return 'Password must include a lowercase letter.';
  if (!/[A-Z]/.test(val)) return 'Password must include an uppercase letter.';
  if (!/[0-9]/.test(val)) return 'Password must include a number.';
  if (!/[^A-Za-z0-9]/.test(val)) return 'Password must include a symbol.';
  return '';
}
