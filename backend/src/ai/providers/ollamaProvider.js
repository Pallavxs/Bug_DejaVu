import { ExternalServiceError } from '../../shared/index.js';
import { BaseAiProvider } from './baseProvider.js';

export class OllamaProvider extends BaseAiProvider {
  constructor({
    baseUrl = 'http://localhost:11434',
    model = 'qwen2.5-coder:3b',
    connectTimeoutMs = 5000,
    requestTimeoutMs = 30000,
    timeoutMs = null,
    maxRetries = 2,
    retryBaseDelayMs = 250,
    fetchImpl = fetch
  } = {}) {
    super({ name: 'ollama', model });
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.connectTimeoutMs = connectTimeoutMs;
    this.requestTimeoutMs = timeoutMs ?? requestTimeoutMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.fetch = fetchImpl;
  }

  async healthCheck() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.connectTimeoutMs);
    try {
      const res = await this.fetch(`${this.baseUrl}/api/tags`, { signal: controller.signal });
      if (!res.ok) {
        return { ok: false, provider: this.name, model: this.model, status: res.status };
      }
      const data = await res.json().catch(() => ({}));
      const models = Array.isArray(data.models) ? data.models.map((m) => m.name) : [];
      return {
        ok: true,
        provider: this.name,
        model: this.model,
        modelAvailable: models.some((m) => m === this.model || m.startsWith(`${this.model}:`))
      };
    } catch (err) {
      return { ok: false, provider: this.name, model: this.model, error: err.message };
    } finally {
      clearTimeout(timer);
    }
  }

  async callGenerateOnce(prompt) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const response = await this.fetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          prompt,
          format: 'json',
          stream: false
        })
      });

      if (!response.ok) {
        const err = new ExternalServiceError(`Ollama returned HTTP ${response.status}`);
        err.retryable = response.status >= 500;
        throw err;
      }

      const data = await response.json();
      if (!data || data.response === undefined) {
        throw new ExternalServiceError('Ollama response missing "response" field');
      }
      return data.response;
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new ExternalServiceError(
          `Ollama request timed out after ${this.requestTimeoutMs}ms`
        );
        timeoutErr.retryable = true;
        throw timeoutErr;
      }
      if (err instanceof ExternalServiceError) throw err;

      const netErr = new ExternalServiceError(`Ollama unavailable: ${err.message}`);
      netErr.retryable = true;
      throw netErr;
    } finally {
      clearTimeout(timer);
    }
  }

  async generateStructuredAnalysis(prompt) {
    let lastError;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        return await this.callGenerateOnce(prompt);
      } catch (err) {
        lastError = err;
        const canRetry = err.retryable === true && attempt < this.maxRetries;
        if (!canRetry) break;
        const delayMs = this.retryBaseDelayMs * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
    throw lastError;
  }
}
