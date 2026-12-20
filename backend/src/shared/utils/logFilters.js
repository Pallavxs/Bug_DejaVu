import { extractLogSourceDetails } from '../schemas/logEventSchema.js';

/**
 * Check whether a normalized log event matches backend query or live stream filters.
 * Shared across memory-fallback storage and real-time SSE subscriber filtering.
 * @param {Record<string, unknown>} log
 * @param {Record<string, unknown>} filters
 */
export function matchesLogFilters(log, filters = {}) {
  if (!log || typeof log !== 'object') return false;

  if (filters.projectId && log.projectId !== filters.projectId) {
    return false;
  }

  const sourceFilter = typeof filters.source === 'string' ? filters.source.trim().toLowerCase() : '';
  if (sourceFilter && sourceFilter !== 'all') {
    if (String(log.source || '').trim().toLowerCase() !== sourceFilter) {
      return false;
    }
  }

  const levelFilter = typeof filters.level === 'string' ? filters.level.trim().toLowerCase() : '';
  if (levelFilter) {
    if (String(log.level || '').trim().toLowerCase() !== levelFilter) {
      return false;
    }
  }

  const serviceFilter = typeof filters.service === 'string' ? filters.service.trim() : '';
  if (serviceFilter) {
    if (String(log.service || '') !== serviceFilter) {
      return false;
    }
  }

  const details = extractLogSourceDetails(log);

  const containerFilter = typeof filters.container === 'string' ? filters.container.trim().toLowerCase() : '';
  if (containerFilter) {
    const idMatch = String(details.containerId || '').toLowerCase().includes(containerFilter);
    const nameMatch = String(details.containerName || '').toLowerCase().includes(containerFilter);
    if (!idMatch && !nameMatch) {
      return false;
    }
  }

  if (filters.incidentId && log.incidentId !== filters.incidentId) {
    return false;
  }

  if (filters.from && String(log.timestamp || '') < String(filters.from)) {
    return false;
  }

  if (filters.to && String(log.timestamp || '') > String(filters.to)) {
    return false;
  }

  const searchFilter = typeof filters.search === 'string' ? filters.search.trim().toLowerCase() : '';
  if (searchFilter) {
    const haystack = [
      log.message,
      log.service,
      log.source,
      log.level,
      log.traceId,
      log.requestId,
      log.eventId,
      details.containerId,
      details.containerName,
      details.deploymentId,
      details.deploymentStatus,
      details.projectName,
      details.serviceName,
      details.stream
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    if (!haystack.includes(searchFilter)) {
      return false;
    }
  }

  return true;
}

/**
 * Compute source, service, container, and deployment facets from a collection of log records.
 * @param {Array<Record<string, unknown>>} logs
 * @param {string} activeSource
 */
export function buildLogFacets(logs = [], activeSource = '') {
  const countsBySource = {
    all: 0,
    docker: 0,
    railway: 0,
    cloudwatch: 0
  };
  const serviceMap = new Map();
  const containerMap = new Map();
  const deploymentMap = new Map();
  const normalizedActiveSource = String(activeSource || '').trim().toLowerCase();

  for (const log of logs) {
    const src = String(log.source || '').trim().toLowerCase();
    countsBySource.all += 1;
    if (src && Object.prototype.hasOwnProperty.call(countsBySource, src)) {
      countsBySource[src] += 1;
    }

    if (normalizedActiveSource && normalizedActiveSource !== 'all' && src !== normalizedActiveSource) {
      continue;
    }

    const details = extractLogSourceDetails(log);

    if (log.service) {
      const svcKey = `${src}:${log.service}`;
      const existing = serviceMap.get(svcKey) || { name: log.service, source: src, count: 0 };
      existing.count += 1;
      serviceMap.set(svcKey, existing);
    }

    if (src === 'docker' && (details.containerId || details.containerName)) {
      const key = details.containerName || details.containerId;
      const existing = containerMap.get(key) || {
        containerId: details.containerId,
        containerName: details.containerName || details.containerId,
        service: log.service || null,
        count: 0
      };
      if (!existing.containerId && details.containerId) existing.containerId = details.containerId;
      existing.count += 1;
      containerMap.set(key, existing);
    }

    if (src === 'railway' && (details.deploymentId || log.service)) {
      const key = details.deploymentId || log.service;
      const existing = deploymentMap.get(key) || {
        deploymentId: details.deploymentId,
        service: log.service || null,
        projectName: details.projectName,
        deploymentStatus: details.deploymentStatus,
        count: 0
      };
      existing.count += 1;
      deploymentMap.set(key, existing);
    }
  }

  return {
    countsBySource,
    sources: ['docker', 'railway', 'cloudwatch'].filter((s) => countsBySource[s] > 0),
    services: [...serviceMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    containers: [...containerMap.values()].sort((a, b) => b.count - a.count || String(a.containerName).localeCompare(String(b.containerName))),
    deployments: [...deploymentMap.values()].sort((a, b) => b.count - a.count)
  };
}
