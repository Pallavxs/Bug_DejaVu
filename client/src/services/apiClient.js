import { API_CONFIG } from '../constants/api.js';

export class ApiClientError extends Error {
  constructor(message, { status = 0, code = 'NETWORK_ERROR' } = {}) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest(path, options = {}, fetchImpl = fetch) {
  const url = `${API_CONFIG.BASE_URL}${path}`;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? API_CONFIG.TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      body: options.body,
      signal: options.signal || controller.signal
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      throw new ApiClientError(
        payload?.error?.message || `Request failed with status ${response.status}`,
        {
          status: response.status,
          code: payload?.error?.code || 'HTTP_ERROR'
        }
      );
    }

    return payload;
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    if (err?.name === 'AbortError') {
      throw new ApiClientError(`Request timed out after ${timeoutMs}ms`, { code: 'TIMEOUT' });
    }
    throw new ApiClientError(err?.message || 'Network request failed', { code: 'NETWORK_ERROR' });
  } finally {
    clearTimeout(timer);
  }
}
