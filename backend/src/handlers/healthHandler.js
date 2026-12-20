import { loadBackendConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createHealthService } from '../core/services/healthService.js';
import { handleHandlerError } from '../api/middleware/errorHandler.js';
import { jsonResponse } from '../api/httpResponse.js';

export function buildHealthHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const healthService = deps.healthService || createHealthService({ config });

  return async function healthHandler() {
    try {
      const result = await healthService.getHealth();
      return jsonResponse(200, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildHealthHandler();
