import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCloudWatchDockerIngestionHandler } from '../../src/handlers/cloudWatchDockerIngestionHandler.js';
import { createStorageProvider } from '../../src/storage/storageFactory.js';
import { createLogProcessor } from '../../src/core/processors/logProcessor.js';

function encodeCloudWatchEvent(payloadObj) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payloadObj), 'utf8'));
  return {
    awslogs: {
      data: gz.toString('base64')
    }
  };
}

const noopLogger = { debug() {}, info() {}, warn() {}, error() {} };

test('CloudWatch handler decodes DATA_MESSAGE, normalizes events, and sends exact SQS contract', async () => {
  const sent = [];
  const handler = buildCloudWatchDockerIngestionHandler({
    logger: noopLogger,
    queueUrl: 'https://sqs.ap-southeast-2.amazonaws.com/123456/btm-logs',
    projectId: 'default-project',
    environment: 'dev',
    awsRegion: 'ap-southeast-2',
    sqsRepository: {
      async sendMessage(queueUrl, payload) {
        sent.push({ queueUrl, payload });
        return { messageId: 'sqs-cw-1', mode: 'sqs' };
      }
    }
  });

  const event = encodeCloudWatchEvent({
    messageType: 'DATA_MESSAGE',
    owner: '123456789012',
    logGroup: '/bug-dejavu/docker',
    logStream: 'api-sample/container-abc',
    logEvents: [
      { id: 'cw-1', timestamp: 1734700000000, message: 'INFO: service started' },
      { id: 'cw-2', timestamp: 1734700001000, message: 'ERROR: BTM_DOCKER_CLOUDWATCH_INTEGRATION_TEST' },
      { id: 'cw-3', timestamp: 1734700002000, message: '   ' }
    ]
  });

  const res = await handler(event);
  assert.equal(res.status, 'forwarded');
  assert.equal(res.forwarded, 2);
  assert.equal(res.skipped, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.schemaVersion, '1.0');
  assert.equal(sent[0].payload.source, 'docker');
  assert.equal(sent[0].payload.events.length, 2);

  const [e1, e2] = sent[0].payload.events;
  assert.equal(e1.level, 'info');
  assert.equal(e1.service, 'api-sample');
  assert.equal(e1.metadata.provider, 'cloudwatch');
  assert.equal(e1.metadata.logGroup, '/bug-dejavu/docker');
  assert.equal(e1.metadata.logStream, 'api-sample/container-abc');
  assert.equal(e1.metadata.awsRegion, 'ap-southeast-2');

  assert.equal(e2.level, 'error');
  assert.equal(e2.message, 'ERROR: BTM_DOCKER_CLOUDWATCH_INTEGRATION_TEST');
});

test('CloudWatch handler ignores CONTROL_MESSAGE and handles malformed payloads safely', async () => {
  const sent = [];
  const handler = buildCloudWatchDockerIngestionHandler({
    logger: noopLogger,
    queueUrl: 'https://sqs.ap-southeast-2.amazonaws.com/123456/btm-logs',
    sqsRepository: {
      async sendMessage(queueUrl, payload) {
        sent.push({ queueUrl, payload });
        return { messageId: 'sqs-cw-2', mode: 'sqs' };
      }
    }
  });

  const ctrlRes = await handler(
    encodeCloudWatchEvent({
      messageType: 'CONTROL_MESSAGE',
      owner: '123456789012',
      logGroup: '/bug-dejavu/docker'
    })
  );
  assert.equal(ctrlRes.status, 'control_message_ignored');
  assert.equal(ctrlRes.forwarded, 0);

  const missingRes = await handler({});
  assert.equal(missingRes.status, 'ignored');

  const badRes = await handler({ awslogs: { data: 'not-valid-gzip-base64' } });
  assert.equal(badRes.status, 'invalid_payload');
  assert.equal(sent.length, 0);
});

test('SQS payload from CloudWatch handler is processed cleanly by LogProcessor', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'btm-cw-proc-'));
  try {
    const config = {
      storageProvider: 'sqlite',
      sqliteDbPath: path.join(tmpDir, 'test.db'),
      localEvidenceDir: path.join(tmpDir, 'evidence'),
      isProduction: false,
      useLocalMemoryFallback: false,
      serviceName: 'btm-test',
      logLevel: 'error',
      awsRegion: 'ap-southeast-2',
      s3EvidenceThresholdBytes: 16384,
      incidentBurstThreshold: 3,
      incidentBurstWindowMs: 300000,
      dynamoProjectsTable: 'projects',
      dynamoLogsTable: 'logs',
      dynamoProcessedEventsTable: 'processed',
      dynamoIncidentsTable: 'incidents',
      s3EvidenceBucket: 'evidence'
    };
    const storage = createStorageProvider(config);
    const now = new Date().toISOString();
    await storage.dataRepository.putProject('', {
      projectId: 'default-project',
      name: 'Default Project',
      environment: 'dev',
      description: '',
      ownerId: 'local-dev-user',
      createdAt: now,
      updatedAt: now
    });

    let capturedPayload = null;
    const cwHandler = buildCloudWatchDockerIngestionHandler({
      logger: noopLogger,
      queueUrl: 'https://sqs.ap-southeast-2.amazonaws.com/123456/btm-logs',
      projectId: 'default-project',
      environment: 'dev',
      awsRegion: 'ap-southeast-2',
      sqsRepository: {
        async sendMessage(_url, payload) {
          capturedPayload = payload;
          return { messageId: 'sqs-cw-e2e', mode: 'sqs' };
        }
      }
    });

    await cwHandler(
      encodeCloudWatchEvent({
        messageType: 'DATA_MESSAGE',
        logGroup: '/bug-dejavu/docker',
        logStream: 'btm-cw-sample/local',
        logEvents: [
          {
            id: 'evt-cw-e2e-1',
            timestamp: 1734700005000,
            message: 'ERROR: BTM_DOCKER_CLOUDWATCH_INTEGRATION_TEST'
          }
        ]
      })
    );

    const logProcessor = createLogProcessor({
      config,
      dynamoRepository: storage.dataRepository,
      s3Repository: storage.evidenceRepository,
      aiJobPublisher: { async publishAnalysisJob() { return { mode: 'sqlite' }; } },
      logger: noopLogger
    });

    const procRes = await logProcessor.processSqsEvent({
      Records: [{ messageId: 'sqs-cw-e2e', body: JSON.stringify(capturedPayload) }]
    });
    assert.equal(procRes.batchItemFailures.length, 0);

    const logs = await storage.dataRepository.queryProjectLogsPaginated('', {
      projectId: 'default-project',
      source: 'docker'
    });
    assert.equal(logs.items.length, 1);
    assert.equal(logs.items[0].message, 'ERROR: BTM_DOCKER_CLOUDWATCH_INTEGRATION_TEST');
    assert.equal(logs.items[0].metadata.provider, 'cloudwatch');

    storage.close();
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Ignore Windows handle release delay
    }
  }
});
