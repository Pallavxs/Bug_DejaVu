import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { loadBackendConfig } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { normalizeLogEvent, SEVERITY_LEVELS } from '../shared/index.js';
import { createSqsRepository } from '../storage/aws/sqsRepository.js';
import { createLogQueuePublisher } from '../core/queues/logQueuePublisher.js';

function inferSeverityFromMessage(message = '') {
  const text = String(message);
  if (/\b(fatal|panic|oomkilled|crashloopbackoff|segmentation fault)\b/i.test(text)) {
    return SEVERITY_LEVELS.FATAL;
  }
  if (/\b(error|err|exception|traceback|unhandled|econnrefused|etimedout|failed)\b/i.test(text)) {
    return SEVERITY_LEVELS.ERROR;
  }
  if (/\b(warn|warning|deprecated|retry)\b/i.test(text)) {
    return SEVERITY_LEVELS.WARN;
  }
  return SEVERITY_LEVELS.INFO;
}

function extractServiceFromLogStream(logStream = '', logGroup = '') {
  const stream = String(logStream || '').trim();
  if (!stream) {
    const groupParts = String(logGroup || '').split('/').filter(Boolean);
    return groupParts[groupParts.length - 1] || 'docker-cloudwatch';
  }
  // Common awslogs stream formats: "<service>/<containerId>" or "<prefix>/<service>/<id>" or "<containerName>"
  const parts = stream.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return parts[parts.length - 2].slice(0, 64);
  }
  return parts[0].slice(0, 64);
}

export function decodeCloudWatchPayload(encodedData) {
  if (!encodedData || typeof encodedData !== 'string') {
    throw new Error('Missing base64 awslogs.data payload');
  }
  const compressed = Buffer.from(encodedData, 'base64');
  const rawJson = zlib.gunzipSync(compressed).toString('utf8');
  return JSON.parse(rawJson);
}

export function buildCloudWatchDockerIngestionHandler(deps = {}) {
  const config = deps.config || loadBackendConfig();
  const logger = deps.logger || createLogger(config.serviceName, config.logLevel);
  const sqsRepository = deps.sqsRepository || createSqsRepository({ region: config.awsRegion });
  const queueUrl = deps.queueUrl ?? config.sqsLogQueueUrl;
  const logQueuePublisher =
    deps.logQueuePublisher || createLogQueuePublisher({ sqsRepository, queueUrl });

  const defaultProjectId = deps.projectId || process.env.BTM_PROJECT_ID || 'default-project';
  const defaultEnvironment = deps.environment || process.env.ENVIRONMENT || config.nodeEnv || 'dev';
  const awsRegion = deps.awsRegion || process.env.AWS_REGION || config.awsRegion || 'ap-southeast-2';

  return async function cloudWatchDockerIngestionHandler(event) {
    const encoded = event?.awslogs?.data;
    if (!encoded) {
      logger.warn('CloudWatch event missing awslogs.data');
      return { status: 'ignored', reason: 'missing_awslogs_data', forwarded: 0 };
    }

    let payload;
    try {
      payload = decodeCloudWatchPayload(encoded);
    } catch (err) {
      logger.error('Failed to decode CloudWatch awslogs payload', {
        error: err.message
      });
      return { status: 'invalid_payload', forwarded: 0 };
    }

    if (payload?.messageType === 'CONTROL_MESSAGE') {
      logger.info('Received CloudWatch CONTROL_MESSAGE', {
        owner: payload.owner,
        logGroup: payload.logGroup
      });
      return { status: 'control_message_ignored', forwarded: 0 };
    }

    if (payload?.messageType !== 'DATA_MESSAGE') {
      logger.warn('Unsupported CloudWatch messageType', {
        messageType: payload?.messageType || 'unknown'
      });
      return { status: 'ignored', reason: 'unsupported_message_type', forwarded: 0 };
    }

    const logEvents = Array.isArray(payload.logEvents) ? payload.logEvents : [];
    const logGroup = payload.logGroup || '/bug-dejavu/docker';
    const logStream = payload.logStream || '';
    const serviceName = extractServiceFromLogStream(logStream, logGroup);
    const normalizedEvents = [];
    let skipped = 0;

    for (const item of logEvents) {
      const msg = typeof item?.message === 'string' ? item.message.trim() : '';
      if (!msg) {
        skipped += 1;
        continue;
      }

      const deterministicId = item.id
        ? `cw-${crypto.createHash('sha256').update(`${logGroup}:${logStream}:${item.id}`).digest('hex').slice(0, 24)}`
        : crypto.randomUUID();

      try {
        const normalized = normalizeLogEvent({
          eventId: deterministicId,
          projectId: defaultProjectId,
          source: 'docker',
          service: serviceName,
          environment: defaultEnvironment,
          level: inferSeverityFromMessage(msg),
          message: msg,
          timestamp: typeof item.timestamp === 'number' ? item.timestamp : undefined,
          agentId: 'cloudwatch-docker',
          metadata: {
            provider: 'cloudwatch',
            logGroup,
            logStream,
            awsRegion,
            ...(item.id ? { cloudWatchEventId: String(item.id) } : {})
          }
        });
        normalizedEvents.push(normalized);
      } catch (err) {
        skipped += 1;
        logger.warn('Skipped malformed CloudWatch log event', {
          logGroup,
          error: err.message
        });
      }
    }

    if (normalizedEvents.length === 0) {
      return { status: 'empty', forwarded: 0, skipped };
    }

    // Batch up to 100 events per SQS message (matching EVENT_LIMITS.MAX_BATCH_SIZE)
    const batchIds = [];
    for (let i = 0; i < normalizedEvents.length; i += 100) {
      const slice = normalizedEvents.slice(i, i + 100);
      const res = await logQueuePublisher.publishBatch(slice, {
        source: 'docker',
        projectId: defaultProjectId
      });
      if (res?.messageId) batchIds.push(res.messageId);
    }

    logger.info('Forwarded CloudWatch Docker logs to LogIngestionQueue', {
      logGroup,
      service: serviceName,
      forwarded: normalizedEvents.length,
      skipped,
      batches: batchIds.length
    });

    return {
      status: 'forwarded',
      forwarded: normalizedEvents.length,
      skipped,
      messageIds: batchIds
    };
  };
}

export const handler = buildCloudWatchDockerIngestionHandler();
