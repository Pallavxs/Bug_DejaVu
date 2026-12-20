import {
  ALLOWED_LOG_SOURCES,
  NotFoundError,
  ValidationError,
  buildLogFacets,
  computeAgentHealth,
  presentLogEvent
} from '../../shared/index.js';
import { assertProjectOwnership } from '../../api/middleware/userAuth.js';

function normalizeSourceParam(rawSource) {
  if (rawSource === undefined || rawSource === null) return undefined;
  const trimmed = String(rawSource).trim().toLowerCase();
  if (!trimmed || trimmed === 'all') return undefined;
  if (!ALLOWED_LOG_SOURCES.includes(trimmed)) {
    throw new ValidationError(`Unsupported log source "${rawSource}"`, {
      allowedSources: ['all', ...ALLOWED_LOG_SOURCES]
    });
  }
  return trimmed;
}

export function createQueryService({ dynamoRepository, config, auditLogger = null }) {
  const useMemory = config.useLocalMemoryFallback && !config.isProduction;
  const projectsTable = useMemory ? '' : config.dynamoProjectsTable;
  const logsTable = useMemory ? '' : config.dynamoLogsTable;
  const incidentsTable = useMemory ? '' : config.dynamoIncidentsTable;
  const heartbeatsTable = useMemory ? '' : config.dynamoHeartbeatsTable;

  async function verifyProjectAccess(projectId, userContext, resource) {
    if (!userContext?.authenticated) return;
    const project = await dynamoRepository.getProjectById(projectsTable, projectId);
    assertProjectOwnership(project, userContext, auditLogger, resource);
  }

  return {
    verifyProjectAccess,

    async getProjectLogs(projectId, query = {}, userContext = null) {
      if (!projectId) throw new ValidationError('projectId is required');
      const source = normalizeSourceParam(query.source);
      await verifyProjectAccess(projectId, userContext, `project:${projectId}:logs`);
      const limit = Math.min(Number(query.limit || 50), 200);
      const { items, nextToken } = await dynamoRepository.queryProjectLogsPaginated(logsTable, {
        projectId,
        source,
        service: query.service || undefined,
        container: query.container || undefined,
        level: query.level || undefined,
        incidentId: query.incidentId || undefined,
        search: query.search || undefined,
        from: query.from || undefined,
        to: query.to || undefined,
        limit,
        nextToken: query.nextToken || undefined
      });

      const presentedLogs = items.map(presentLogEvent);
      const facets =
        typeof dynamoRepository.getProjectLogFacets === 'function'
          ? await dynamoRepository.getProjectLogFacets(logsTable, projectId, { source: source || '' })
          : buildLogFacets(presentedLogs, source || '');

      return {
        projectId,
        source: source || 'all',
        logs: presentedLogs,
        count: presentedLogs.length,
        nextToken,
        facets
      };
    },

    async getProjectAgents(projectId, userContext = null) {
      if (!projectId) throw new ValidationError('projectId is required');
      await verifyProjectAccess(projectId, userContext, `project:${projectId}:agents`);
      const rawAgents = await dynamoRepository.queryProjectAgents(heartbeatsTable, projectId);
      const agents = rawAgents.map((agent) => ({
        ...agent,
        computedHealth: computeAgentHealth(agent)
      }));
      return { projectId, agents, count: agents.length };
    },

    async getProjectOverview(projectId, userContext = null) {
      if (!projectId) throw new ValidationError('projectId is required');
      await verifyProjectAccess(projectId, userContext, `project:${projectId}:overview`);

      const rawAgents = await dynamoRepository.queryProjectAgents(heartbeatsTable, projectId);
      const agents = rawAgents.map((a) => ({ ...a, computedHealth: computeAgentHealth(a) }));
      const onlineAgents = agents.filter(
        (a) => a.computedHealth.state === 'connected' || a.computedHealth.state === 'degraded'
      ).length;

      if (typeof dynamoRepository.getProjectOverviewMetrics === 'function') {
        const metrics = await dynamoRepository.getProjectOverviewMetrics('', projectId);
        return {
          ...metrics,
          agentSummary: {
            total: agents.length,
            online: onlineAgents,
            connected: agents.filter((a) => a.computedHealth.state === 'connected').length,
            degraded: agents.filter((a) => a.computedHealth.state === 'degraded').length,
            disconnected: agents.filter((a) => a.computedHealth.state === 'disconnected').length
          }
        };
      }

      const incidents = await dynamoRepository.queryProjectIncidents(incidentsTable, { projectId, limit: 200 });
      const { items: logs } = await dynamoRepository.queryProjectLogsPaginated(logsTable, { projectId, limit: 200 });
      const projects = await dynamoRepository.listProjects('', { limit: 100 });
      const facets = buildLogFacets(logs, '');

      return {
        projectId,
        totalIncidents: incidents.length,
        activeIncidents: incidents.filter((i) => i.status === 'open' || i.status === 'investigating').length,
        analyzedIncidents: incidents.filter((i) => i.status === 'analyzed').length,
        resolvedIncidents: incidents.filter((i) => i.status === 'resolved').length,
        criticalIncidents: incidents.filter((i) => i.severity === 'fatal').length,
        errorIncidents: incidents.filter((i) => i.severity === 'error').length,
        totalLogs: logs.length,
        recentLogs: logs.length,
        recentWindowHours: 24,
        totalProjects: projects.length,
        countsBySource: facets.countsBySource,
        agentSummary: {
          total: agents.length,
          online: onlineAgents
        }
      };
    },

    async getProjectIncidents(projectId, query = {}, userContext = null) {
      if (!projectId) throw new ValidationError('projectId is required');
      await verifyProjectAccess(projectId, userContext, `project:${projectId}:incidents`);
      const limit = Math.min(Number(query.limit || 50), 200);
      const items = await dynamoRepository.queryProjectIncidents(incidentsTable, {
        projectId,
        status: query.status || undefined,
        limit
      });
      return { projectId, incidents: items, count: items.length };
    },

    async getProjectInvestigations(projectId, query = {}, userContext = null) {
      if (!projectId) throw new ValidationError('projectId is required');
      await verifyProjectAccess(projectId, userContext, `project:${projectId}:investigations`);
      const limit = Math.min(Number(query.limit || 50), 100);
      const offset = Math.max(Number(query.offset || 0), 0);
      const serviceFilter = query.service ? String(query.service).trim().toLowerCase() : '';
      const sourceFilter = query.source ? String(query.source).trim().toLowerCase() : '';
      const statusFilter = query.aiJobStatus ? String(query.aiJobStatus).trim().toLowerCase() : '';

      if (typeof dynamoRepository.getProjectInvestigationsData === 'function') {
        return dynamoRepository.getProjectInvestigationsData('', projectId, {
          service: serviceFilter,
          source: sourceFilter,
          aiJobStatus: statusFilter,
          limit,
          offset
        });
      }

      const allIncidents = await dynamoRepository.queryProjectIncidents(incidentsTable, {
        projectId,
        limit: 200
      });

      const monitoredServicesSet = new Set(allIncidents.map((i) => i.service).filter(Boolean));
      const summary = {
        totalIncidents: allIncidents.length,
        activeIncidents: allIncidents.filter((i) => i.status !== 'resolved').length,
        queued: allIncidents.filter((i) => ['pending', 'queued'].includes(i.aiJobStatus || 'pending')).length,
        investigating: allIncidents.filter((i) =>
          ['collecting_context', 'investigating', 'running'].includes(i.aiJobStatus)
        ).length,
        completed: allIncidents.filter((i) => i.aiJobStatus === 'completed').length,
        failed: allIncidents.filter((i) => ['failed', 'dead_letter'].includes(i.aiJobStatus)).length,
        monitoredServices: [...monitoredServicesSet]
      };

      const filtered = allIncidents.filter((inc) => {
        const incSource = String(inc.source || inc.correlation?.source || '').toLowerCase();
        if (serviceFilter && String(inc.service || '').toLowerCase() !== serviceFilter) return false;
        if (sourceFilter && sourceFilter !== 'all' && incSource !== sourceFilter) return false;
        if (statusFilter && statusFilter !== 'all' && String(inc.aiJobStatus || 'pending').toLowerCase() !== statusFilter) {
          return false;
        }
        return true;
      });

      const paged = filtered.slice(offset, offset + limit);
      const investigations = await Promise.all(
        paged.map(async (inc) => {
          const analyses =
            typeof dynamoRepository.getAnalysisResultsByIncidentId === 'function'
              ? await dynamoRepository.getAnalysisResultsByIncidentId('', inc.incidentId)
              : [];
          const latest = analyses[0] || null;
          return {
            ...inc,
            source: inc.source || inc.correlation?.source || 'unknown',
            aiJobStatus: inc.aiJobStatus || 'pending',
            origin: latest ? 'automatic' : 'automatic',
            latestAnalysis: latest
              ? {
                  analysisId: latest.analysisId,
                  summary: latest.summary,
                  probableRootCause: latest.probableRootCause,
                  model: latest.model,
                  provider: latest.provider,
                  generatedAt: latest.generatedAt,
                  latencyMs: latest.latencyMs ?? null,
                  correlationId: latest.correlationId ?? null
                }
              : null
          };
        })
      );

      return {
        projectId,
        summary,
        investigations,
        count: investigations.length,
        total: filtered.length,
        offset,
        limit,
        hasMore: offset + investigations.length < filtered.length
      };
    },

    async getIncidentById(incidentId, userContext = null) {
      if (!incidentId) throw new ValidationError('incidentId is required');
      const incident = await dynamoRepository.getIncidentById(incidentsTable, incidentId);
      if (!incident) {
        throw new NotFoundError(`Incident "${incidentId}" not found`);
      }
      await verifyProjectAccess(incident.projectId, userContext, `incident:${incidentId}`);
      return incident;
    }
  };
}
