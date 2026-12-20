import { ALLOWED_LOG_SOURCES } from '../constants/sources.js';
import { ValidationError } from '../errors/AppError.js';

/**
 * Validate an agent heartbeat payload.
 * @param {Record<string, unknown>} payload
 */
export function validateHeartbeat(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('Heartbeat payload must be a JSON object');
  }

  if (typeof payload.agentId !== 'string' || payload.agentId.trim() === '') {
    throw new ValidationError('agentId is required');
  }

  if (typeof payload.projectId !== 'string' || payload.projectId.trim() === '') {
    throw new ValidationError('projectId is required');
  }

  const connectors = Array.isArray(payload.connectors) ? payload.connectors : [];
  for (const connector of connectors) {
    if (typeof connector !== 'string' || !ALLOWED_LOG_SOURCES.includes(connector)) {
      throw new ValidationError(`Unsupported connector in heartbeat: "${connector}"`);
    }
  }

  const parsedTs = payload.timestamp ? new Date(payload.timestamp) : new Date();
  if (Number.isNaN(parsedTs.getTime())) {
    throw new ValidationError('Invalid heartbeat timestamp');
  }

  return {
    agentId: payload.agentId.trim(),
    projectId: payload.projectId.trim(),
    status: typeof payload.status === 'string' && payload.status.trim() !== '' ? payload.status.trim() : 'healthy',
    connectors,
    connectorHealth:
      payload.connectorHealth && typeof payload.connectorHealth === 'object' && !Array.isArray(payload.connectorHealth)
        ? payload.connectorHealth
        : {},
    lastCollectionAt:
      typeof payload.lastCollectionAt === 'string' && payload.lastCollectionAt.trim() !== ''
        ? payload.lastCollectionAt.trim()
        : null,
    version: typeof payload.version === 'string' ? payload.version.trim() : '0.1.0',
    hostname: typeof payload.hostname === 'string' ? payload.hostname.trim() : null,
    timestamp: parsedTs.toISOString()
  };
}
