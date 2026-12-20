import { ExternalServiceError } from '../../shared/index.js';
import { BaseAiProvider } from './baseProvider.js';
import { sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

export const OLLAMA_ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  required: [
    'summary',
    'probableRootCause',
    'evidence',
    'suggestedFixes',
    'relatedServices',
    'limitations'
  ],
  properties: {
    summary: { type: 'string', minLength: 1 },
    probableRootCause: {
      type: 'object',
      required: ['statement', 'confidence', 'reasoning'],
      properties: {
        statement: { type: 'string', minLength: 1 },
        confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
        reasoning: { type: 'string' }
      }
    },
    evidence: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['eventId', 'excerpt'],
        properties: {
          eventId: { type: 'string', minLength: 1 },
          excerpt: { type: 'string' }
        }
      }
    },
    suggestedFixes: { type: 'array', items: { type: 'string' } },
    relatedServices: { type: 'array', items: { type: 'string' } },
    limitations: { type: 'array', items: { type: 'string' } }
  }
};

export class OllamaProvider extends BaseAiProvider {
  constructor({
    baseUrl = 'http://localhost:11434',
    model = 'qwen2.5-coder:3b',
    connectTimeoutMs = 5000,
    requestTimeoutMs = 60000,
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

  async callGenerateOnce(prompt, trace = null) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    trace?.info?.('provider.request_started', {
      provider: this.name,
      model: this.model,
      timeoutMs: this.requestTimeoutMs
    });

    try {
      const sendGenerate = (formatValue) =>
        this.fetch(`${this.baseUrl}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model: this.model,
            prompt,
            format: formatValue,
            stream: false,
            options: { temperature: 0.1 }
          })
        });

      let response = await sendGenerate(OLLAMA_ANALYSIS_JSON_SCHEMA);
      // Fallback to format: 'json' for older Ollama versions that reject JSON Schema objects
      if (response.status === 400) {
        response = await sendGenerate('json');
      }

      const durationMs = Date.now() - startedAt;

      if (!response.ok) {
        trace?.warn?.('provider.http_error', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'EXTERNAL_SERVICE_ERROR'
        });
        const err = new ExternalServiceError(`Ollama returned HTTP ${response.status}`);
        err.retryable = response.status >= 500;
        throw err;
      }

      const data = await response.json();
      if (!data || data.response === undefined) {
        trace?.warn?.('provider.empty_response', {
          provider: this.name,
          model: this.model,
          httpStatus: response.status,
          durationMs,
          errorCode: 'EMPTY_RESPONSE'
        });
        throw new ExternalServiceError('Ollama response missing "response" field');
      }

      trace?.info?.('provider.response_received', {
        provider: this.name,
        model: this.model,
        httpStatus: response.status,
        responseType: typeof data.response,
        durationMs,
        status: 'success'
      });

      return { text: data.response, httpStatus: response.status };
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
          `Ollama request timed out after ${this.requestTimeoutMs}ms`
        );
        timeoutErr.code = 'AI_TIMEOUT';
        timeoutErr.isTimeout = true;
        timeoutErr.retryable = true;
        throw timeoutErr;
      }
      if (err instanceof ExternalServiceError) throw err;

      trace?.warn?.('provider.network_error', {
        provider: this.name,
        model: this.model,
        durationMs,
        errorCode: err?.code || 'NETWORK_ERROR',
        reason: sanitizeErrorMessage(err)
      });
      const netErr = new ExternalServiceError(`Ollama unavailable: ${sanitizeErrorMessage(err)}`);
      netErr.retryable = true;
      throw netErr;
    } finally {
      clearTimeout(timer);
    }
  }

  async generateWithMeta(prompt, trace = null) {
    let lastError;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        return await this.callGenerateOnce(prompt, trace);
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

  async generateStructuredAnalysis(prompt, trace = null) {
    const res = await this.generateWithMeta(prompt, trace);
    return res.text;
  }
}
