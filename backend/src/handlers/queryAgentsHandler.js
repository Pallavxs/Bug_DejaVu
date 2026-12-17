import { loadBackendConfig, validateProductionConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createAuditLogger } from '../utils/auditLogger.js';
import { extractUserContext } from '../middleware/userAuth.js';
import { handleHandlerError } from '../middleware/errorHandler.js';
import { createDynamoRepository } from '../repositories/dynamoRepository.js';
import { createQueryService } from '../services/queryService.js';
import { jsonResponse } from '../shared/httpResponse.js';

export function buildQueryAgentsHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  validateProductionConfig(config, ['dynamoHeartbeatsTable', 'dynamoProjectsTable']);
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const auditLogger = deps.auditLogger || createAuditLogger(logger);
  const dynamoRepository = deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
  const queryService = deps.queryService || createQueryService({ dynamoRepository, config, auditLogger });

  return async function queryAgentsHandler(event) {
    try {
      const userContext = extractUserContext(event, { requireUserAuth: config.requireUserAuth });
      const projectId = event?.pathParameters?.projectId;
      const result = await queryService.getProjectAgents(projectId, userContext);
      return jsonResponse(200, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildQueryAgentsHandler();
