import crypto from 'node:crypto';
import { ValidationError } from '../../shared/index.js';

export function createProjectService({ dynamoRepository, config, logger, auditLogger = null }) {
  const tableName =
    config.useLocalMemoryFallback && !config.isProduction
      ? ''
      : config.dynamoProjectsTable;

  return {
    async listProjects(userContext = null) {
      const ownerId = userContext?.authenticated ? userContext.userId : null;
      const items = await dynamoRepository.listProjects(tableName, { ownerId });
      return { projects: items, count: items.length };
    },

    async createProject(payload, userContext = null) {
      if (!payload || typeof payload.name !== 'string' || payload.name.trim() === '') {
        throw new ValidationError('Project name is required');
      }

      const now = new Date().toISOString();
      const project = {
        projectId:
          typeof payload.projectId === 'string' && payload.projectId.trim() !== ''
            ? payload.projectId.trim()
            : crypto.randomUUID(),
        name: payload.name.trim(),
        environment:
          typeof payload.environment === 'string' && payload.environment.trim() !== ''
            ? payload.environment.trim()
            : 'development',
        description: typeof payload.description === 'string' ? payload.description.trim() : '',
        ownerId: userContext?.userId || 'local-dev-user',
        createdAt: now,
        updatedAt: now
      };

      const result = await dynamoRepository.putProject(tableName, project);
      logger.info('Created project', { projectId: project.projectId, mode: result.mode });
      auditLogger?.record?.('PROJECT_CREATED', {
        actorId: project.ownerId,
        resource: `project:${project.projectId}`
      });
      return result.item;
    }
  };
}
