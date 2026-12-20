import { AuthenticationError, ValidationError } from '../../shared/index.js';
import { GeminiProvider } from './geminiProvider.js';
import { DeepSeekProvider } from './deepseekProvider.js';
import { OllamaProvider } from './ollamaProvider.js';
import { createAiTraceLogger, sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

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
  const baseTrace = createAiTraceLogger({ logger, component: 'PROVIDER' });

  async function invokeWithRetries(provider, prompt, validateFn, trace) {
    let retriesUsed = 0;
    let lastError;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      trace.info('provider.invocation_started', {
        provider: provider.name,
        model: provider.model,
        attempt: attempt + 1,
        maxRetries
      });

      try {
        const result =
          typeof provider.generateWithMeta === 'function'
            ? await provider.generateWithMeta(prompt, trace)
            : { text: await provider.generateStructuredAnalysis(prompt, trace), tokenUsage: null };

        const validated = validateFn(result.text, {
          provider: provider.name,
          model: provider.model
        });

        trace.info('provider.invocation_completed', {
          provider: provider.name,
          model: provider.model,
          retryCount: retriesUsed,
          status: 'success'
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
        const nonFallback = isNonFallbackError(err);
        const canRetry = !nonFallback && err.retryable === true && attempt < maxRetries;

        if (nonFallback) {
          trace.error('provider.non_retryable_failure', {
            provider: provider.name,
            model: provider.model,
            errorCode: err?.code || 'NON_RETRYABLE_ERROR',
            retryable: false,
            reason: sanitizeErrorMessage(err)
          });
          throw err;
        }

        if (!canRetry) {
          trace.warn('provider.invocation_failed', {
            provider: provider.name,
            model: provider.model,
            errorCode: err?.code || 'PROVIDER_ERROR',
            retryable: Boolean(err.retryable),
            retryCount: retriesUsed,
            reason: sanitizeErrorMessage(err)
          });
          break;
        }

        retriesUsed += 1;
        trace.warn('provider.retry_scheduled', {
          provider: provider.name,
          model: provider.model,
          retryAttempt: retriesUsed,
          maxRetries,
          errorCode: err?.code || 'RETRYABLE_ERROR',
          retryable: true
        });
        const delayMs = err.retryDelayMs || retryBaseDelayMs * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    lastError.retriesUsed = retriesUsed;
    throw lastError;
  }

  return {
    async analyze(prompt, validateFn, traceContext = {}) {
      const startedAt = Date.now();
      const trace = baseTrace.child(traceContext);

      trace.info('provider.selected', {
        provider: primaryProvider.name,
        model: primaryProvider.model,
        fallbackProvider: fallbackProvider?.name || null
      });

      try {
        const res = await invokeWithRetries(primaryProvider, prompt, validateFn, trace);
        const durationMs = Date.now() - startedAt;
        trace.info('provider.final_selected', {
          provider: res.provider,
          model: res.model,
          durationMs,
          fallbackUsed: false,
          status: 'success'
        });
        return {
          ...res,
          fallbackUsed: false,
          latencyMs: durationMs
        };
      } catch (primaryErr) {
        if (isNonFallbackError(primaryErr) || !fallbackProvider) {
          throw primaryErr;
        }

        trace.warn('provider.fallback_activated', {
          provider: fallbackProvider.name,
          model: fallbackProvider.model,
          primaryProvider: primaryProvider.name,
          reason: sanitizeErrorMessage(primaryErr)
        });

        const fallbackRes = await invokeWithRetries(fallbackProvider, prompt, validateFn, trace);
        const durationMs = Date.now() - startedAt;
        trace.info('provider.final_selected', {
          provider: fallbackRes.provider,
          model: fallbackRes.model,
          durationMs,
          fallbackUsed: true,
          status: 'success'
        });
        return {
          ...fallbackRes,
          retryCount: (primaryErr.retriesUsed || 0) + fallbackRes.retryCount,
          fallbackUsed: true,
          latencyMs: durationMs
        };
      }
    }
  };
}
