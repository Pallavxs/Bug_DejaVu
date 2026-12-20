import { AuthenticationError, ExternalServiceError, ValidationError } from '../../shared/index.js';
import { BaseAiProvider } from './baseProvider.js';
import { sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

export class DeepSeekProvider extends BaseAiProvider {
  constructor({
    apiKey = '',
    model = '',
    baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
    requestTimeoutMs = 20000,
    fetchImpl = fetch
  } = {}) {
    super({ name: 'deepseek', model });
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.requestTimeoutMs = requestTimeoutMs;
    this.fetch = fetchImpl;
  }

  assertConfigured() {
    if (!this.apiKey) {
      const err = new ValidationError('DEEPSEEK_API_KEY is not configured');
      err.isConfigError = true;
      throw err;
    }
    if (!this.model) {
      const err = new ValidationError('DEEPSEEK_MODEL is not configured');
      err.isConfigError = true;
      throw err;
    }
  }

  async healthCheck() {
    if (!this.apiKey || !this.model) {
      return { ok: false, provider: this.name, model: this.model, error: 'Missing DEEPSEEK_API_KEY or DEEPSEEK_MODEL' };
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
      const endpoint = `${this.baseUrl}/chat/completions`;
      const response = await this.fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          messages: [
            {
              role: 'system',
              content:
                'You are an incident investigation engine. Respond strictly with valid JSON matching the requested schema.'
            },
            { role: 'user', content: prompt }
          ],
          response_format: { type: 'json_object' },
          temperature: 0.2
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
        const authErr = new AuthenticationError(`DeepSeek authentication/permission error (HTTP ${response.status})`);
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
        const badErr = new ValidationError(`DeepSeek rejected request or model "${this.model}" (HTTP ${response.status})`);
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
        const rateErr = new ExternalServiceError('DeepSeek rate limit exceeded (HTTP 429)');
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
        const err = new ExternalServiceError(`DeepSeek returned HTTP ${response.status}`);
        err.retryable = response.status >= 500;
        throw err;
      }

      const data = await response.json();
      const text = data?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || text.trim() === '') {
        trace?.warn?.('provider.empty_response', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'EMPTY_RESPONSE'
        });
        const emptyErr = new ExternalServiceError('DeepSeek response missing message content');
        emptyErr.retryable = true;
        throw emptyErr;
      }

      const usage = data?.usage;
      const tokenUsage = usage
        ? {
            inputTokens: usage.prompt_tokens ?? null,
            outputTokens: usage.completion_tokens ?? null,
            totalTokens: usage.total_tokens ?? null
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
          `DeepSeek request timed out after ${this.requestTimeoutMs}ms`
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
      const netErr = new ExternalServiceError(`DeepSeek network failure: ${sanitizeErrorMessage(err)}`);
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
