import { AuthenticationError, ValidationError } from '../../shared/index.js';
import { GeminiProvider } from './geminiProvider.js';
import { DeepSeekProvider } from './deepseekProvider.js';
import { OllamaProvider } from './ollamaProvider.js';

export function createAiProviderByName(providerName, config, { fetchImpl = fetch } = {}) {
  const name = String(providerName || '').toLowerCase();
  if (name === 'gemini') {
    return new GeminiProvider({
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      requestTimeoutMs: config.requestTimeoutMs,
      fetchImpl
    });
  }
  if (name === 'deepseek') {
    return new DeepSeekProvider({
      apiKey: config.deepseekApiKey,
      model: config.deepseekModel,
      requestTimeoutMs: config.requestTimeoutMs,
      fetchImpl
    });
  }
  if (name === 'ollama') {
    return new OllamaProvider({
      baseUrl: config.ollamaBaseUrl,
      model: config.ollamaModel,
      connectTimeoutMs: config.connectTimeoutMs,
      requestTimeoutMs: config.requestTimeoutMs,
      maxRetries: 0, // Retries managed by ProviderManager to avoid retry multiplication
      fetchImpl
    });
  }
  const err = new ValidationError(`Unsupported AI provider "${providerName}"`);
  err.isConfigError = true;
  throw err;
}

function isNonFallbackError(err) {
  return err instanceof AuthenticationError || err?.isConfigError === true;
}

/**
 * Coordinates primary + fallback AI providers with bounded retries,
 * single-layer retry control (avoiding SQS/Lambda/provider multiplication),
 * and strict validation before accepting any provider output.
 */
export function createProviderManager({
  primaryProvider,
  fallbackProvider = null,
  maxRetries = 2,
  retryBaseDelayMs = 200,
  logger = null
}) {
  async function invokeWithRetries(provider, prompt, validateFn) {
    let retriesUsed = 0;
    let lastError;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const result =
          typeof provider.generateWithMeta === 'function'
            ? await provider.generateWithMeta(prompt)
            : { text: await provider.generateStructuredAnalysis(prompt), tokenUsage: null };

        const validated = validateFn(result.text, {
          provider: provider.name,
          model: provider.model
        });

        return {
          validated,
          provider: provider.name,
          model: provider.model,
          tokenUsage: result.tokenUsage || null,
          retryCount: retriesUsed
        };
      } catch (err) {
        lastError = err;
        if (isNonFallbackError(err)) {
          throw err;
        }
        const canRetry = err.retryable === true && attempt < maxRetries;
        if (!canRetry) break;

        retriesUsed += 1;
        const delayMs = err.retryDelayMs || retryBaseDelayMs * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    lastError.retriesUsed = retriesUsed;
    throw lastError;
  }

  return {
    async analyze(prompt, validateFn) {
      const startedAt = Date.now();
      try {
        const res = await invokeWithRetries(primaryProvider, prompt, validateFn);
        return {
          ...res,
          fallbackUsed: false,
          latencyMs: Date.now() - startedAt
        };
      } catch (primaryErr) {
        if (isNonFallbackError(primaryErr) || !fallbackProvider) {
          throw primaryErr;
        }

        logger?.warn?.('Primary AI provider failed; activating fallback provider', {
          primaryProvider: primaryProvider.name,
          fallbackProvider: fallbackProvider.name,
          reason: primaryErr.message
        });

        const fallbackRes = await invokeWithRetries(fallbackProvider, prompt, validateFn);
        return {
          ...fallbackRes,
          retryCount: (primaryErr.retriesUsed || 0) + fallbackRes.retryCount,
          fallbackUsed: true,
          latencyMs: Date.now() - startedAt
        };
      }
    }
  };
}
