/**
 * Batches normalized log events with bounded buffering, backpressure, and retry with exponential backoff + jitter.
 */
export function createBatchTransport({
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
  let lastSuccessAt = null;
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
        throw new Error(`HTTP ${response.status}`);
      }
      lastSuccessAt = new Date().toISOString();
      return await response.json();
    } catch (err) {
      if (attempt < maxAttempts) {
        const jitter = Math.floor(Math.random() * 150);
        const delayMs = retryBaseDelayMs * 2 ** (attempt - 1) + jitter;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return postWithRetry(events, attempt + 1);
      }
      logger?.error?.('Failed to deliver log batch after retries', {
        count: events.length,
        message: err.message
      });
      throw err;
    }
  }

  async function flush() {
    if (flushing || buffer.length === 0) return null;
    flushing = true;
    const batch = buffer.splice(0, batchSize);
    try {
      return await postWithRetry(batch);
    } finally {
      flushing = false;
    }
  }

  function enqueue(event) {
    if (buffer.length >= maxBufferSize) {
      buffer.shift();
      droppedCount += 1;
      logger?.warn?.('Agent log buffer full; dropping oldest event due to backpressure', {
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
      buffered: buffer.length,
      droppedCount,
      lastSuccessAt
    };
  }

  return { enqueue, flush, start, stop, getStats };
}
