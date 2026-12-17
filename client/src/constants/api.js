const envUrl =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_API_BASE_URL
    : undefined;

export const API_CONFIG = Object.freeze({
  BASE_URL: (envUrl || 'http://localhost:4000').replace(/\/$/, ''),
  TIMEOUT_MS: 10000
});
