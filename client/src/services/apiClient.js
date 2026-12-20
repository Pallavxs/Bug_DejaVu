import { API_CONFIG } from '../constants/api.js';

export class ApiClientError extends Error {
  constructor(message, { status = 0, code = 'NETWORK_ERROR' } = {}) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

const PUBLIC_PATHS = ['/v1/health'];

let authHandlers = {
  getAccessToken: null,
  refreshSession: null,
  onSessionExpired: null
};
let activeRefreshPromise = null;

export function configureApiAuth(handlers = {}) {
  authHandlers = {
    getAccessToken: handlers.getAccessToken || null,
    refreshSession: handlers.refreshSession || null,
    onSessionExpired: handlers.onSessionExpired || null
  };
}

function isPublicPath(path, options) {
  if (options?.skipAuth) return true;
  const pathname = String(path || '').split('?')[0];
  return PUBLIC_PATHS.includes(pathname);
}

async function refreshOnce() {
  if (!authHandlers.refreshSession) return null;
  if (!activeRefreshPromise) {
    activeRefreshPromise = Promise.resolve(authHandlers.refreshSession()).finally(() => {
      activeRefreshPromise = null;
    });
  }
  return activeRefreshPromise;
}

export async function apiRequest(path, options = {}, fetchImpl = fetch) {
  const url = `${API_CONFIG.BASE_URL}${path}`;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? API_CONFIG.TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const shouldAttachAuth = !isPublicPath(path, options);
  let token = null;
  if (shouldAttachAuth && typeof authHandlers.getAccessToken === 'function') {
    token = options._overrideToken || (await authHandlers.getAccessToken());
  }

  try {
    const response = await fetchImpl(url, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      },
      body: options.body,
      signal: options.signal || controller.signal
    });

    if (response.status === 401 && shouldAttachAuth && !options._retried) {
      const refreshedToken = await refreshOnce();
      if (refreshedToken) {
        return apiRequest(
          path,
          { ...options, _retried: true, _overrideToken: refreshedToken },
          fetchImpl
        );
      }
      authHandlers.onSessionExpired?.();
    } else if (response.status === 401 && shouldAttachAuth && options._retried) {
      authHandlers.onSessionExpired?.();
    }

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      throw new ApiClientError(
        payload?.error?.message || `Request failed with status ${response.status}`,
        {
          status: response.status,
          code: payload?.error?.code || `HTTP_${response.status}`
        }
      );
    }

    return payload;
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    if (err?.name === 'AbortError') {
      if (timedOut) {
        throw new ApiClientError(`Request timed out after ${timeoutMs}ms`, { code: 'TIMEOUT' });
      }
      throw new ApiClientError('Request was cancelled before completion', { code: 'ABORTED' });
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new ApiClientError('Browser is offline', { code: 'OFFLINE' });
    }
    throw new ApiClientError(err?.message || 'Network or CORS request failed', {
      code: 'NETWORK_ERROR'
    });
  } finally {
    clearTimeout(timer);
  }
}
