import { NotFoundError, ValidationError } from '../../shared/index.js';
import { assertProjectOwnership } from '../../api/middleware/userAuth.js';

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
    async getProjectLogs(projectId, query = {}, userContext = null) {
      if (!projectId) throw new ValidationError('projectId is required');
      await verifyProjectAccess(projectId, userContext, `project:${projectId}:logs`);
      const limit = Math.min(Number(query.limit || 50), 200);
      const { items, nextToken } = await dynamoRepository.queryProjectLogsPaginated(logsTable, {
        projectId,
        service: query.service || undefined,
        level: query.level || undefined,
        incidentId: query.incidentId || undefined,
        from: query.from || undefined,
        to: query.to || undefined,
        limit,
        nextToken: query.nextToken || undefined
      });
      return { projectId, logs: items, count: items.length, nextToken };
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
