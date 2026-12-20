import { AuthenticationError, ExternalServiceError, ValidationError } from '../../shared/index.js';
import { BaseAiProvider } from './baseProvider.js';
import { sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export class GeminiProvider extends BaseAiProvider {
  constructor({
    apiKey = '',
    model = '',
    baseUrl = DEFAULT_GEMINI_BASE_URL,
    requestTimeoutMs = 20000,
    fetchImpl = fetch
  } = {}) {
    super({ name: 'gemini', model });
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.requestTimeoutMs = requestTimeoutMs;
    this.fetch = fetchImpl;
  }

  assertConfigured() {
    if (!this.apiKey) {
      const err = new ValidationError('GEMINI_API_KEY is not configured');
      err.isConfigError = true;
      throw err;
    }
    if (!this.model) {
      const err = new ValidationError('GEMINI_MODEL is not configured');
      err.isConfigError = true;
      throw err;
    }
  }

  async healthCheck() {
    if (!this.apiKey || !this.model) {
      return { ok: false, provider: this.name, model: this.model, error: 'Missing GEMINI_API_KEY or GEMINI_MODEL' };
    }
    return { ok: true, provider: this.name, model: this.model };
  }

  async generateWithMeta(prompt, trace = null) {
    this.assertConfigured();
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    trace?.info?.('provider.request_started', {
      provider: this.name,
      model: this.model,
      timeoutMs: this.requestTimeoutMs
    });

    try {
      const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
      const response = await this.fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.2
          }
        })
      });

      const durationMs = Date.now() - startedAt;

      if (response.status === 401 || response.status === 403) {
        trace?.error?.('provider.auth_failed', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'AUTHENTICATION_ERROR'
        });
        const authErr = new AuthenticationError(`Gemini authentication/permission error (HTTP ${response.status})`);
        authErr.retryable = false;
        throw authErr;
      }

      if (response.status === 400 || response.status === 404) {
        trace?.error?.('provider.config_or_request_error', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'VALIDATION_ERROR'
        });
        const badErr = new ValidationError(`Gemini rejected request or model "${this.model}" (HTTP ${response.status})`);
        badErr.retryable = false;
        badErr.isConfigError = true;
        throw badErr;
      }

      if (response.status === 429) {
        const retryAfterHeader = response.headers?.get?.('retry-after');
        const retryAfterSec = Number(retryAfterHeader || 2);
        trace?.warn?.('provider.rate_limited', {
          provider: this.name,
          model: this.model,
          httpStatus: 429,
          retryAfter: retryAfterHeader || `${retryAfterSec}s`,
          durationMs,
          errorCode: 'RATE_LIMITED'
        });
        const rateErr = new ExternalServiceError('Gemini rate limit exceeded (HTTP 429)');
        rateErr.retryable = true;
        rateErr.retryDelayMs = Math.max(retryAfterSec * 1000, 200);
        throw rateErr;
      }

      if (!response.ok) {
        trace?.warn?.('provider.http_error', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'EXTERNAL_SERVICE_ERROR'
        });
        const err = new ExternalServiceError(`Gemini returned HTTP ${response.status}`);
        err.retryable = response.status >= 500;
        throw err;
      }

      const data = await response.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof text !== 'string' || text.trim() === '') {
        trace?.warn?.('provider.empty_response', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'EMPTY_RESPONSE'
        });
        const emptyErr = new ExternalServiceError('Gemini response missing candidate text');
        emptyErr.retryable = true;
        throw emptyErr;
      }

      const usage = data?.usageMetadata;
      const tokenUsage = usage
        ? {
            inputTokens: usage.promptTokenCount ?? null,
            outputTokens: usage.candidatesTokenCount ?? null,
            totalTokens: usage.totalTokenCount ?? null
          }
        : null;

      trace?.info?.('provider.response_received', {
        provider: this.name,
        model: this.model,
        httpStatus: response.status,
        durationMs,
        status: 'success'
      });

      return { text, tokenUsage };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      if (err?.name === 'AbortError') {
        trace?.warn?.('provider.timeout', {
          provider: this.name,
          model: this.model,
          timeoutMs: this.requestTimeoutMs,
          durationMs,
          errorCode: 'TIMEOUT'
        });
        const timeoutErr = new ExternalServiceError(
          `Gemini request timed out after ${this.requestTimeoutMs}ms`
        );
        timeoutErr.retryable = true;
        throw timeoutErr;
      }
      if (err instanceof AuthenticationError || err instanceof ValidationError || err instanceof ExternalServiceError) {
        throw err;
      }
      trace?.warn?.('provider.network_error', {
        provider: this.name,
        model: this.model,
        durationMs,
        errorCode: err?.code || 'NETWORK_ERROR',
        reason: sanitizeErrorMessage(err)
      });
      const netErr = new ExternalServiceError(`Gemini network failure: ${sanitizeErrorMessage(err)}`);
      netErr.retryable = true;
      throw netErr;
    } finally {
      clearTimeout(timer);
    }
  }

  async generateStructuredAnalysis(prompt, trace = null) {
    const { text } = await this.generateWithMeta(prompt, trace);
    return text;
  }
}
