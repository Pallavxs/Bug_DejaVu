import { loadBackendConfig, validateProductionConfig } from '../config/env.js';
import { createSecretsProvider } from '../config/secrets.js';
import { createLogger } from '../utils/logger.js';
import { createAuditLogger } from '../utils/auditLogger.js';
import { verifyWorkerAuth } from '../api/middleware/workerAuth.js';
import { extractUserContext } from '../api/middleware/userAuth.js';
import { handleHandlerError } from '../api/middleware/errorHandler.js';
import { parseJsonBody } from '../api/validators/ingestValidator.js';
import { createDynamoRepository } from '../storage/aws/dynamoRepository.js';
import { createAnalysisResultService } from '../core/services/analysisResultService.js';
import { jsonResponse } from '../api/httpResponse.js';

export function buildAnalysisResultsHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  validateProductionConfig(config, ['dynamoIncidentsTable', 'dynamoAnalysisResultsTable']);
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const auditLogger = deps.auditLogger || createAuditLogger(logger);
  const secretsProvider = deps.secretsProvider || createSecretsProvider({ region: config.awsRegion });
  const dynamoRepository = deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
  const analysisResultService =
    deps.analysisResultService ||
    createAnalysisResultService({ dynamoRepository, config, logger, auditLogger });

  return async function analysisResultsHandler(event) {
    try {
      const method = event?.requestContext?.http?.method || event?.httpMethod || 'POST';
      const incidentId = event?.pathParameters?.incidentId;

      if (method === 'GET') {
        const userContext = extractUserContext(event, { requireUserAuth: config.requireUserAuth });
        const result = await analysisResultService.getAnalysisResults(incidentId, userContext);
        return jsonResponse(200, result);
      }

      const expectedWorkerKey = await secretsProvider.getSecretString(
        config.workerApiKeySecretArn,
        config.workerApiKey
      );
      verifyWorkerAuth(event, expectedWorkerKey);
      const body = parseJsonBody(event);
      const headerCorrId = event?.headers?.['x-correlation-id'] || event?.headers?.['X-Correlation-Id'];
      const result = await analysisResultService.submitAnalysisResult(incidentId, {
        ...body,
        ...(headerCorrId && !body?.correlationId ? { correlationId: headerCorrId } : {})
      });
      return jsonResponse(result.duplicate ? 200 : 201, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildAnalysisResultsHandler();
