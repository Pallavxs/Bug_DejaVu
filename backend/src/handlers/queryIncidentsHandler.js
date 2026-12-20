import { loadBackendConfig, validateProductionConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createAuditLogger } from '../utils/auditLogger.js';
import { extractUserContext } from '../api/middleware/userAuth.js';
import { handleHandlerError } from '../api/middleware/errorHandler.js';
import { createDynamoRepository } from '../storage/aws/dynamoRepository.js';
import { createQueryService } from '../core/services/queryService.js';
import { jsonResponse } from '../api/httpResponse.js';

export function buildQueryIncidentsHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  validateProductionConfig(config, ['dynamoIncidentsTable', 'dynamoProjectsTable']);
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const auditLogger = deps.auditLogger || createAuditLogger(logger);
  const dynamoRepository = deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
  const queryService = deps.queryService || createQueryService({ dynamoRepository, config, auditLogger });

  return async function queryIncidentsHandler(event) {
    try {
      const userContext = extractUserContext(event, { requireUserAuth: config.requireUserAuth });
      const incidentId = event?.pathParameters?.incidentId;
      if (incidentId) {
        const incident = await queryService.getIncidentById(incidentId, userContext);
        return jsonResponse(200, incident);
      }

      const projectId = event?.pathParameters?.projectId;
      const query = event?.queryStringParameters || {};
      const result = await queryService.getProjectIncidents(projectId, query, userContext);
      return jsonResponse(200, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildQueryIncidentsHandler();
