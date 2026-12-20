import crypto from 'node:crypto';
import {
  ALLOWED_LOG_SOURCES,
  ValidationError,
  matchesLogFilters,
  presentLogEvent
} from '../../shared/index.js';
import { jsonResponse } from '../../api/httpResponse.js';

function validateStreamFilters(projectId, query = {}) {
  if (!projectId || typeof projectId !== 'string' || projectId.trim() === '') {
    throw new ValidationError('projectId is required');
  }
  const rawSource = typeof query.source === 'string' ? query.source.trim().toLowerCase() : '';
  const source = !rawSource || rawSource === 'all' ? '' : rawSource;
  if (source && !ALLOWED_LOG_SOURCES.includes(source)) {
    throw new ValidationError(`Unsupported log source "${query.source}"`, {
      allowedSources: ['all', ...ALLOWED_LOG_SOURCES]
    });
  }

  return {
    projectId: projectId.trim(),
    source,
    level: typeof query.level === 'string' ? query.level.trim().toLowerCase() : '',
    service: typeof query.service === 'string' ? query.service.trim() : '',
    container: typeof query.container === 'string' ? query.container.trim() : '',
    search: typeof query.search === 'string' ? query.search.trim() : ''
  };
}

function writeSseEvent(res, eventName, payload, id = null) {
  if (res.writableEnded || res.destroyed) return false;
  let frame = '';
  if (id) frame += `id: ${id}\n`;
  if (eventName) frame += `event: ${eventName}\n`;
  frame += `data: ${JSON.stringify(payload)}\n\n`;
  res.write(frame);
  return true;
}

/**
 * Manages real-time Server-Sent Events (SSE) log streams per project,
 * enforcing backend source/level/service/container/search filtering and
 * broadcasting independent Docker/Railway source status updates.
 */
export function createLogStreamService({ queryService, config, logger } = {}) {
  const subscribers = new Map(); // subscriberId -> { id, projectId, filters, res, heartbeatTimer }

  async function handleStreamRequest(req, res, { projectId, query = {}, userContext = null }) {
    const filters = validateStreamFilters(projectId, query);
    if (queryService?.verifyProjectAccess) {
      await queryService.verifyProjectAccess(
        filters.projectId,
        userContext,
        `project:${filters.projectId}:logs:stream`
      );
    }

    const baseHeaders = jsonResponse(200, null).headers;
    res.writeHead(200, {
      ...baseHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });

    const id = crypto.randomUUID();
    const heartbeatTimer = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      res.write(': keepalive\n\n');
    }, 15000);
    heartbeatTimer.unref?.();

    const subscriber = {
      id,
      projectId: filters.projectId,
      filters,
      res,
      heartbeatTimer
    };
    subscribers.set(id, subscriber);

    function cleanup() {
      const existing = subscribers.get(id);
      if (!existing) return;
      clearInterval(existing.heartbeatTimer);
      subscribers.delete(id);
    }

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    writeSseEvent(res, 'connected', {
      subscriberId: id,
      projectId: filters.projectId,
      source: filters.source || 'all',
      filters: {
        source: filters.source || 'all',
        level: filters.level,
        service: filters.service,
        container: filters.container,
        search: filters.search
      },
      connectedAt: new Date().toISOString()
    });

    logger?.debug?.('SSE log stream client connected', {
      subscriberId: id,
      projectId: filters.projectId,
      source: filters.source || 'all',
      totalSubscribers: subscribers.size
    });

    return subscriber;
  }

  function publishLog(logEvent) {
    if (!logEvent || subscribers.size === 0) return 0;
    const presented = presentLogEvent(logEvent);
    let delivered = 0;

    for (const [id, sub] of subscribers.entries()) {
      if (sub.projectId !== presented.projectId) continue;
      if (!matchesLogFilters(presented, sub.filters)) continue;
      try {
        if (writeSseEvent(sub.res, 'log', presented, presented.eventId)) {
          delivered += 1;
        } else {
          clearInterval(sub.heartbeatTimer);
          subscribers.delete(id);
        }
      } catch {
        clearInterval(sub.heartbeatTimer);
        subscribers.delete(id);
      }
    }
    return delivered;
  }

  function publishSourceStatus(heartbeat) {
    if (!heartbeat?.projectId || subscribers.size === 0) return 0;
    const payload = {
      projectId: heartbeat.projectId,
      agentId: heartbeat.agentId,
      status: heartbeat.status || 'healthy',
      connectors: Array.isArray(heartbeat.connectors) ? heartbeat.connectors : [],
      connectorHealth: heartbeat.connectorHealth || {},
      timestamp: heartbeat.timestamp || new Date().toISOString()
    };

    let delivered = 0;
    for (const [id, sub] of subscribers.entries()) {
      if (sub.projectId !== payload.projectId) continue;
      try {
        if (writeSseEvent(sub.res, 'source_status', payload)) {
          delivered += 1;
        } else {
          clearInterval(sub.heartbeatTimer);
          subscribers.delete(id);
        }
      } catch {
        clearInterval(sub.heartbeatTimer);
        subscribers.delete(id);
      }
    }
    return delivered;
  }

  function getSubscriberCount(projectId = null) {
    if (!projectId) return subscribers.size;
    let count = 0;
    for (const sub of subscribers.values()) {
      if (sub.projectId === projectId) count += 1;
    }
    return count;
  }

  function closeAll() {
    for (const [id, sub] of subscribers.entries()) {
      clearInterval(sub.heartbeatTimer);
      try {
        sub.res.end();
      } catch {
        // Ignore stream close errors
      }
      subscribers.delete(id);
    }
  }

  return {
    handleStreamRequest,
    publishLog,
    publishSourceStatus,
    getSubscriberCount,
    closeAll,
    config
  };
}
