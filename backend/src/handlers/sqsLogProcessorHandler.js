import { loadBackendConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { createDynamoRepository } from '../storage/aws/dynamoRepository.js';
import { createS3Repository } from '../storage/aws/s3Repository.js';
import { createSqsRepository } from '../storage/aws/sqsRepository.js';
import { createAiJobPublisher } from '../core/queues/aiJobPublisher.js';
import { createLogProcessor } from '../core/processors/logProcessor.js';

export function buildSqsLogProcessorHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const dynamoRepository = deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
  const s3Repository = deps.s3Repository || createS3Repository({ region: config.awsRegion });
  const sqsRepository = deps.sqsRepository || createSqsRepository({ region: config.awsRegion });
  const aiQueueUrl =
    config.useLocalMemoryFallback && !process.env.AWS_LAMBDA_FUNCTION_NAME
      ? ''
      : config.sqsAiQueueUrl;
  const aiJobPublisher =
    deps.aiJobPublisher || createAiJobPublisher({ sqsRepository, queueUrl: aiQueueUrl });

  const processor =
    deps.processor ||
    createLogProcessor({
      config,
      dynamoRepository,
      s3Repository,
      aiJobPublisher,
      logger
    });

  return async function sqsLogProcessorHandler(event) {
    const { batchItemFailures } = await processor.processSqsEvent(event);
    return { batchItemFailures };
  };
}

export const handler = buildSqsLogProcessorHandler();
