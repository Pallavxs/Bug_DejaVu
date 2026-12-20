export const DEFAULT_HEARTBEAT_STALE_MS = 90000;

/**
 * Single authoritative heartbeat-health calculation shared across backend and frontend.
 * States:
 * - unknown: no heartbeat timestamp
 * - disconnected: heartbeat missing or older than thresholdMs
 * - degraded: heartbeat is fresh, but agent status is degraded or any configured connector is disconnected
 * - connected: heartbeat is fresh and connectors are healthy
 */
export function computeAgentHealth(agent, { nowMs = Date.now(), thresholdMs = DEFAULT_HEARTBEAT_STALE_MS } = {}) {
  if (!agent) {
    return { state: 'unknown', stale: true, heartbeatAgeMs: null, connectors: {} };
  }

  const hbTime = agent.updatedAt || agent.timestamp;
  const parsedMs = hbTime ? Date.parse(hbTime) : NaN;
  if (!hbTime || Number.isNaN(parsedMs)) {
    return { state: 'unknown', stale: true, heartbeatAgeMs: null, connectors: {} };
  }

  const heartbeatAgeMs = Math.max(0, nowMs - parsedMs);
  const stale = heartbeatAgeMs > thresholdMs;
  const connHealth = agent.connectorHealth || {};
  const connectors = {};

  for (const [source, info] of Object.entries(connHealth)) {
    if (stale) {
      connectors[source] = {
        state: 'disconnected',
        connected: false,
        reason: 'Agent heartbeat stale',
        lastError: info?.lastError || null
      };
    } else if (info?.connected) {
      connectors[source] = {
        state: 'connected',
        connected: true,
        reason: null,
        lastError: null
      };
    } else {
      connectors[source] = {
        state: 'disconnected',
        connected: false,
        reason: info?.lastError || 'Connector disconnected',
        lastError: info?.lastError || null
      };
    }
  }

  if (stale) {
    return { state: 'disconnected', stale: true, heartbeatAgeMs, connectors };
  }

  const anyConnectorDisconnected = Object.values(connectors).some((c) => !c.connected);
  if (agent.status === 'degraded' || anyConnectorDisconnected) {
    return { state: 'degraded', stale: false, heartbeatAgeMs, connectors };
  }

  return { state: 'connected', stale: false, heartbeatAgeMs, connectors };
}
