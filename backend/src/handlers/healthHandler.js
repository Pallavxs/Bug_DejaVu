import { loadBackendConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createHealthService } from '../core/services/healthService.js';
import { handleHandlerError } from '../api/middleware/errorHandler.js';
import { jsonResponse } from '../api/httpResponse.js';

export function buildHealthHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const healthService =
    deps.healthService ||
    createHealthService({
      config,
      sqliteDb: deps.sqliteDb || null,
      sqsClient: deps.sqsClient || null,
      dynamoClient: deps.dynamoClient || null,
      s3Client: deps.s3Client || null
    });

  return async function healthHandler(event = {}) {
    try {
      const deepParam = event?.queryStringParameters?.deep;
      const deep = deepParam === 'true' || deepParam === '1';
      const result = await healthService.getHealth({ deep });
      return jsonResponse(200, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildHealthHandler();
