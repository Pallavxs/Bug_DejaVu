import os from 'node:os';

export function createHeartbeatReporter({
  config,
  connectors,
  transport = null,
  transportsBySource = null,
  fetchImpl = fetch,
  logger
}) {
  let timer = null;

  async function sendOnce() {
    const statuses = connectors.map((c) => c.getStatus());
    const activeSources = statuses.filter((s) => s.connected).map((s) => s.source);
    const connectorHealth = Object.fromEntries(
      statuses.map((s) => {
        const sourceTransport = transportsBySource?.get?.(s.source) || transport;
        const transportStats = sourceTransport?.getStats?.() || null;
        return [
          s.source,
          {
            connected: Boolean(s.connected),
            attachedContainers: s.attachedContainers ?? 0,
            containers: Array.isArray(s.containers) ? s.containers : undefined,
            projectName: s.projectName ?? undefined,
            serviceName: s.serviceName ?? undefined,
            activeDeployment: s.activeDeployment ?? undefined,
            lastCollectionAt: s.lastCollectionAt ?? null,
            lastError: s.lastError ?? null,
            transportStats: transportStats
              ? {
                  buffered: transportStats.buffered,
                  deliveredCount: transportStats.deliveredCount,
                  droppedCount: transportStats.droppedCount,
                  lastError: transportStats.lastError
                }
              : undefined
          }
        ];
      })
    );

    const transportSuccessTimes = [];
    if (transportsBySource) {
      for (const t of transportsBySource.values()) {
        const ts = t?.getStats?.()?.lastSuccessAt;
        if (ts) transportSuccessTimes.push(ts);
      }
    } else if (transport?.getStats?.().lastSuccessAt) {
      transportSuccessTimes.push(transport.getStats().lastSuccessAt);
    }

    const collectionTimes = [
      ...statuses.map((s) => s.lastCollectionAt).filter(Boolean),
      ...transportSuccessTimes
    ].filter(Boolean);
    const lastCollectionAt = collectionTimes.sort().slice(-1)[0] || null;

    const payload = {
      agentId: config.agentId,
      projectId: config.projectId,
      status: activeSources.length > 0 ? 'healthy' : 'degraded',
      connectors: activeSources,
      connectorHealth,
      lastCollectionAt,
      hostname: os.hostname(),
      version: '0.1.0',
      timestamp: new Date().toISOString()
    };

    try {
      const response = await fetchImpl(`${config.backendUrl}/v1/ingest/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Agent-Key': config.agentApiKey
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        logger?.warn?.('Heartbeat rejected by backend', { status: response.status });
      }
    } catch (err) {
      logger?.warn?.('Heartbeat delivery failed; will retry on next interval', {
        message: err.message
      });
    }
  }

  function start() {
    sendOnce();
    timer = setInterval(sendOnce, config.heartbeatIntervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { sendOnce, start, stop };
}
