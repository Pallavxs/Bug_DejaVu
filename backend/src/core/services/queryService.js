import {
  ALLOWED_LOG_SOURCES,
  NotFoundError,
  ValidationError,
  buildLogFacets,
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
      const agents = await dynamoRepository.queryProjectAgents(heartbeatsTable, projectId);
      return { projectId, agents, count: agents.length };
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
