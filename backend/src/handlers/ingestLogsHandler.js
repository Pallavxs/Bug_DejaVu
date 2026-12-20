import { loadBackendConfig, validateProductionConfig } from '../config/env.js';
import { createSecretsProvider } from '../config/secrets.js';
import { createLogger } from '../utils/logger.js';
import { verifyAgentAuth } from '../api/middleware/agentAuth.js';
import { handleHandlerError } from '../api/middleware/errorHandler.js';
import { validateLogsIngestRequest } from '../api/validators/ingestValidator.js';
import { createSqsRepository } from '../storage/aws/sqsRepository.js';
import { createDynamoRepository } from '../storage/aws/dynamoRepository.js';
import { createLogQueuePublisher } from '../core/queues/logQueuePublisher.js';
import { createIngestService } from '../core/services/ingestService.js';
import { jsonResponse } from '../api/httpResponse.js';

export function buildIngestLogsHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  validateProductionConfig(config, ['sqsLogQueueUrl']);
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const secretsProvider = deps.secretsProvider || createSecretsProvider({ region: config.awsRegion });
  const sqsRepository = deps.sqsRepository || createSqsRepository({ region: config.awsRegion });
  const dynamoRepository = deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
  const queueUrl =
    config.useLocalMemoryFallback && !config.isProduction
      ? ''
      : config.sqsLogQueueUrl;

  const logQueuePublisher =
    deps.logQueuePublisher || createLogQueuePublisher({ sqsRepository, queueUrl });

  const ingestService =
    deps.ingestService ||
    createIngestService({ logQueuePublisher, dynamoRepository, config, logger });

  return async function ingestLogsHandler(event) {
    try {
      const expectedKey = await secretsProvider.getSecretString(
        config.agentApiKeySecretArn,
        config.agentApiKey
      );
      verifyAgentAuth(event, expectedKey);
      const normalizedEvents = validateLogsIngestRequest(event);
      const result = await ingestService.ingestLogs(normalizedEvents);
      return jsonResponse(202, result);
    } catch (err) {
      return handleHandlerError(err, logger);
    }
  };
}

export const handler = buildIngestLogsHandler();
