/**
 * Batches normalized log events with bounded buffering, backpressure,
 * transient-error re-queueing, and retry with exponential backoff + jitter.
 */
export function createBatchTransport({
  source = 'default',
  backendUrl,
  agentApiKey,
  batchSize = 25,
  maxBufferSize = 500,
  flushIntervalMs = 5000,
  retryBaseDelayMs = 250,
  fetchImpl = fetch,
  logger
}) {
  let buffer = [];
  let timer = null;
  let droppedCount = 0;
  let deliveredCount = 0;
  let failedBatches = 0;
  let lastSuccessAt = null;
  let lastError = null;
  let flushing = false;

  async function postWithRetry(events, attempt = 1) {
    const maxAttempts = 3;
    try {
      const response = await fetchImpl(`${backendUrl}/v1/ingest/logs`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Agent-Key': agentApiKey
        },
        body: JSON.stringify({ events })
      });

      if (!response.ok) {
        const err = new Error(`HTTP ${response.status}`);
        err.status = response.status;
        err.retryable = response.status === 429 || response.status >= 500;
        throw err;
      }
      lastSuccessAt = new Date().toISOString();
      lastError = null;
      deliveredCount += events.length;
      return await response.json();
    } catch (err) {
      const retryable = err?.retryable ?? true;
      if (retryable && attempt < maxAttempts) {
        const jitter = Math.floor(Math.random() * 150);
        const delayMs = retryBaseDelayMs * 2 ** (attempt - 1) + jitter;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return postWithRetry(events, attempt + 1);
      }
      lastError = err.message;
      failedBatches += 1;
      logger?.error?.('Failed to deliver log batch after retries', {
        source,
        count: events.length,
        message: err.message
      });
      throw err;
    }
  }

  function requeueBatch(batch) {
    const combined = [...batch, ...buffer];
    if (combined.length > maxBufferSize) {
      const overflow = combined.length - maxBufferSize;
      combined.splice(0, overflow);
      droppedCount += overflow;
    }
    buffer = combined;
  }

  async function flush() {
    if (flushing || buffer.length === 0) return null;
    flushing = true;
    const batch = buffer.splice(0, batchSize);
    try {
      return await postWithRetry(batch);
    } catch (err) {
      // Preserve logs for transient backend unavailability (e.g. startup race or restart)
      if (err?.retryable !== false) {
        requeueBatch(batch);
      }
      throw err;
    } finally {
      flushing = false;
    }
  }

  function enqueue(event) {
    if (buffer.length >= maxBufferSize) {
      buffer.shift();
      droppedCount += 1;
      logger?.warn?.('Agent log buffer full; dropping oldest event due to backpressure', {
        source,
        maxBufferSize,
        droppedCount
      });
    }
    buffer.push(event);
    if (buffer.length >= batchSize) {
      flush().catch(() => {});
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      flush().catch(() => {});
    }, flushIntervalMs);
    timer.unref?.();
  }

  async function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    while (buffer.length > 0) {
      try {
        await flush();
      } catch {
        break;
      }
    }
  }

  function getStats() {
    return {
      source,
      buffered: buffer.length,
      droppedCount,
      deliveredCount,
      failedBatches,
      lastSuccessAt,
      lastError
    };
  }

  return { enqueue, flush, start, stop, getStats };
}
