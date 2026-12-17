import { loadBackendConfig, validateProductionConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createAuditLogger } from '../utils/auditLogger.js';
import { extractUserContext } from '../middleware/userAuth.js';
import { handleHandlerError } from '../middleware/errorHandler.js';
import { parseJsonBody } from '../validators/ingestValidator.js';
import { createDynamoRepository } from '../repositories/dynamoRepository.js';
import { createProjectService } from '../services/projectService.js';
import { jsonResponse } from '../shared/httpResponse.js';

export function buildProjectsHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  validateProductionConfig(config, ['dynamoProjectsTable']);
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const auditLogger = deps.auditLogger || createAuditLogger(logger);
  const dynamoRepository = deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
  const projectService =
    deps.projectService || createProjectService({ dynamoRepository, config, logger, auditLogger });

  return async function projectsHandler(event) {
    try {
      const userContext = extractUserContext(event, { requireUserAuth: config.requireUserAuth });
      const method = event?.requestContext?.http?.method || event?.httpMethod || 'GET';
      if (method === 'POST') {
        const body = parseJsonBody(event);
        const created = await projectService.createProject(body, userContext);
        return jsonResponse(201, created);
      }

      const result = await projectService.listProjects(userContext);
      return jsonResponse(200, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildProjectsHandler();
