import { AuthenticationError, ExternalServiceError, ValidationError } from '../../shared/index.js';
import { BaseAiProvider } from './baseProvider.js';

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

  async generateWithMeta(prompt) {
    this.assertConfigured();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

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

      if (response.status === 401 || response.status === 403) {
        const authErr = new AuthenticationError(`DeepSeek authentication/permission error (HTTP ${response.status})`);
        authErr.retryable = false;
        throw authErr;
      }

      if (response.status === 400 || response.status === 404) {
        const badErr = new ValidationError(`DeepSeek rejected request or model "${this.model}" (HTTP ${response.status})`);
        badErr.retryable = false;
        badErr.isConfigError = true;
        throw badErr;
      }

      if (response.status === 429) {
        const retryAfterSec = Number(response.headers?.get?.('retry-after') || 2);
        const rateErr = new ExternalServiceError('DeepSeek rate limit exceeded (HTTP 429)');
        rateErr.retryable = true;
        rateErr.retryDelayMs = Math.max(retryAfterSec * 1000, 200);
        throw rateErr;
      }

      if (!response.ok) {
        const err = new ExternalServiceError(`DeepSeek returned HTTP ${response.status}`);
        err.retryable = response.status >= 500;
        throw err;
      }

      const data = await response.json();
      const text = data?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || text.trim() === '') {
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

      return { text, tokenUsage };
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new ExternalServiceError(
          `DeepSeek request timed out after ${this.requestTimeoutMs}ms`
        );
        timeoutErr.retryable = true;
        throw timeoutErr;
      }
      if (err instanceof AuthenticationError || err instanceof ValidationError || err instanceof ExternalServiceError) {
        throw err;
      }
      const netErr = new ExternalServiceError(`DeepSeek network failure: ${err.message}`);
      netErr.retryable = true;
      throw netErr;
    } finally {
      clearTimeout(timer);
    }
  }

  async generateStructuredAnalysis(prompt) {
    const { text } = await this.generateWithMeta(prompt);
    return text;
  }
}
