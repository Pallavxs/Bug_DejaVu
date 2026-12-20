import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { HeadBucketCommand } from '@aws-sdk/client-s3';
import { GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { loadAiWorkerConfig, loadCollectorConfig, REPO_ROOT } from '../../config/env.js';
import { redactSensitiveText } from '../../collectors/redaction/redactor.js';
import { EVENT_LIMITS } from '../../shared/index.js';

function readPackageVersion(pkgPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return parsed?.version || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

const APP_VERSION = readPackageVersion(path.join(REPO_ROOT, 'package.json'));
const BACKEND_VERSION = readPackageVersion(path.join(REPO_ROOT, 'backend', 'package.json'));

function sanitizeError(err) {
  if (!err) return null;
  const raw = typeof err === 'string' ? err : err.message || String(err);
  return redactSensitiveText(raw).slice(0, 300);
}

function makeServiceEntry({
  id,
  name,
  configured,
  connectionStatus,
  healthStatus,
  statusLabel,
  checkedAt = new Date().toISOString(),
  responseTimeMs = null,
  error = null,
  details = {}
}) {
  return {
    id,
    name,
    configured,
    connectionStatus,
    healthStatus,
    statusLabel,
    checkedAt,
    responseTimeMs,
    error,
    details
  };
}

async function timedFetchJson(fetchImpl, url, options = {}, timeoutMs = 2000) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...options, signal: controller.signal });
    const responseTimeMs = Date.now() - startedAt;
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data, responseTimeMs };
  } finally {
    clearTimeout(timer);
  }
}

async function probeTcpRedis(redisUrl, timeoutMs = 1500) {
  const startedAt = Date.now();
  let parsed;
  try {
    parsed = new URL(redisUrl.includes('://') ? redisUrl : `redis://${redisUrl}`);
  } catch {
    return { ok: false, responseTimeMs: 0, error: 'Invalid Redis URL format' };
  }

  const host = parsed.hostname || '127.0.0.1';
  const port = Number(parsed.port || 6379);

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, responseTimeMs: Date.now() - startedAt, error: `Redis connection timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    socket.once('connect', () => {
      socket.write('*1\r\n$4\r\nPING\r\n');
    });

    socket.once('data', (chunk) => {
      clearTimeout(timer);
      const text = chunk.toString('utf8');
      const ok = text.startsWith('+PONG') || text.startsWith('+OK');
      finish({
        ok,
        responseTimeMs: Date.now() - startedAt,
        error: ok ? null : `Unexpected Redis response: ${text.trim().slice(0, 60)}`
      });
    });

    socket.once('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, responseTimeMs: Date.now() - startedAt, error: sanitizeError(err) });
    });
  });
}

function getDirectorySizeStats(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return { accessible: false, files: 0, bytes: 0 };
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    let files = 0;
    let bytes = 0;
    const stack = [dirPath];
    while (stack.length > 0 && files < 5000) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile()) {
          files += 1;
          bytes += fs.statSync(full).size;
        }
      }
    }
    return { accessible: true, files, bytes };
  } catch (err) {
    return { accessible: false, files: 0, bytes: 0, error: sanitizeError(err) };
  }
}

export function createHealthService({
  config,
  fetchImpl = fetch,
  sqliteDb = null,
  env = process.env,
  sqsClient = null,
  dynamoClient = null,
  s3Client = null
} = {}) {
  return {
    async getHealth({ deep = false } = {}) {
      const checkStart = Date.now();
      const usingMemoryFallback = Boolean(config.useLocalMemoryFallback && !config.isProduction);
      const usingSqlite = config.storageProvider === 'sqlite' && !usingMemoryFallback;
      const usingAws = config.storageProvider === 'aws' && !usingMemoryFallback;

      const aiConfig = loadAiWorkerConfig(env);
      const collectorConfig = loadCollectorConfig(env);

      // 1. Database & Storage Probes
      let databaseService;
      let sqliteStats = null;
      let aiJobCounts = null;

      if (usingMemoryFallback) {
        databaseService = makeServiceEntry({
          id: 'database',
          name: 'Database (Local Memory Fallback)',
          configured: true,
          connectionStatus: 'local_mode',
          healthStatus: 'degraded',
          statusLabel: 'local-memory-fallback',
          responseTimeMs: 0,
          details: { adapter: 'in-memory', persistent: false }
        });
      } else if (usingSqlite) {
        const dbStart = Date.now();
        if (sqliteDb?.db) {
          try {
            const ping = sqliteDb.db.prepare('SELECT 1 AS ok').get();
            const journal = sqliteDb.db.prepare('PRAGMA journal_mode').get();
            const logsCount = sqliteDb.db.prepare('SELECT COUNT(*) AS cnt FROM logs').get();
            const incidentsCount = sqliteDb.db.prepare('SELECT COUNT(*) AS cnt FROM incidents').get();
            const projectsCount = sqliteDb.db.prepare('SELECT COUNT(*) AS cnt FROM projects').get();
            const analysesCount = sqliteDb.db.prepare('SELECT COUNT(*) AS cnt FROM analysis_results').get();
            const aiStatusRows = sqliteDb.db
              .prepare('SELECT aiJobStatus, COUNT(*) AS cnt FROM incidents GROUP BY aiJobStatus')
              .all();

            aiJobCounts = { queued: 0, running: 0, completed: 0, failed: 0, totalAnalyses: Number(analysesCount?.cnt || 0) };
            for (const row of aiStatusRows) {
              const key = String(row.aiJobStatus || '').toLowerCase();
              if (Object.prototype.hasOwnProperty.call(aiJobCounts, key)) {
                aiJobCounts[key] = Number(row.cnt || 0);
              }
            }

            let fileSizeBytes = null;
            if (config.sqliteDbPath && config.sqliteDbPath !== ':memory:' && fs.existsSync(config.sqliteDbPath)) {
              fileSizeBytes = fs.statSync(config.sqliteDbPath).size;
            }

            sqliteStats = {
              totalLogs: Number(logsCount?.cnt || 0),
              totalIncidents: Number(incidentsCount?.cnt || 0),
              totalProjects: Number(projectsCount?.cnt || 0),
              databaseSizeBytes: fileSizeBytes,
              journalMode: journal?.journal_mode || 'unknown'
            };

            const ok = ping?.ok === 1;
            databaseService = makeServiceEntry({
              id: 'database',
              name: 'SQLite Database',
              configured: true,
              connectionStatus: ok ? 'connected' : 'disconnected',
              healthStatus: ok ? 'healthy' : 'unavailable',
              statusLabel: ok ? 'connected' : 'unavailable',
              responseTimeMs: Date.now() - dbStart,
              details: {
                engine: 'sqlite',
                journalMode: sqliteStats.journalMode,
                databaseFile: path.basename(config.sqliteDbPath || 'btm-local.db'),
                totalLogs: sqliteStats.totalLogs,
                totalIncidents: sqliteStats.totalIncidents
              }
            });
          } catch (err) {
            databaseService = makeServiceEntry({
              id: 'database',
              name: 'SQLite Database',
              configured: true,
              connectionStatus: 'disconnected',
              healthStatus: 'unavailable',
              statusLabel: 'unavailable',
              responseTimeMs: Date.now() - dbStart,
              error: sanitizeError(err),
              details: { engine: 'sqlite' }
            });
          }
        } else {
          const exists = config.sqliteDbPath === ':memory:' || fs.existsSync(config.sqliteDbPath);
          databaseService = makeServiceEntry({
            id: 'database',
            name: 'SQLite Database',
            configured: true,
            connectionStatus: exists ? 'configured' : 'disconnected',
            healthStatus: exists ? 'healthy' : 'degraded',
            statusLabel: exists ? 'sqlite' : 'unavailable',
            responseTimeMs: Date.now() - dbStart,
            error: exists ? null : 'SQLite database file has not been initialized yet',
            details: { engine: 'sqlite', databaseFile: path.basename(config.sqliteDbPath || 'btm-local.db') }
          });
        }
      } else {
        // AWS DynamoDB primary storage probe
        const tableName = config.dynamoLogsTable || config.dynamoProjectsTable;
        if (!tableName) {
          databaseService = makeServiceEntry({
            id: 'database',
            name: 'AWS DynamoDB',
            configured: false,
            connectionStatus: 'not_configured',
            healthStatus: 'not_configured',
            statusLabel: 'not configured',
            error: 'DYNAMO_LOGS_TABLE / DYNAMO_PROJECTS_TABLE not configured'
          });
        } else if (!dynamoClient) {
          databaseService = makeServiceEntry({
            id: 'database',
            name: 'AWS DynamoDB',
            configured: true,
            connectionStatus: 'configured',
            healthStatus: 'degraded',
            statusLabel: 'aws-configured',
            error: 'DynamoDB client not bound for active health probe',
            details: { region: config.awsRegion, table: tableName }
          });
        } else {
          const t0 = Date.now();
          try {
            await dynamoClient.send(new DescribeTableCommand({ TableName: tableName }));
            databaseService = makeServiceEntry({
              id: 'database',
              name: 'AWS DynamoDB',
              configured: true,
              connectionStatus: 'connected',
              healthStatus: 'healthy',
              statusLabel: 'connected',
              responseTimeMs: Date.now() - t0,
              details: { region: config.awsRegion, table: tableName }
            });
          } catch (err) {
            databaseService = makeServiceEntry({
              id: 'database',
              name: 'AWS DynamoDB',
              configured: true,
              connectionStatus: 'disconnected',
              healthStatus: 'unavailable',
              statusLabel: 'unavailable',
              responseTimeMs: Date.now() - t0,
              error: sanitizeError(err),
              details: { region: config.awsRegion, table: tableName }
            });
          }
        }
      }

      // 2. SQS Log Queue Probe
      let sqsService;
      if (usingMemoryFallback) {
        sqsService = makeServiceEntry({
          id: 'sqsLogQueue',
          name: 'SQS Log Queue',
          configured: false,
          connectionStatus: 'local_mode',
          healthStatus: 'degraded',
          statusLabel: 'local-memory-fallback'
        });
      } else if (usingSqlite) {
        const t0 = Date.now();
        if (sqliteDb?.db) {
          try {
            const pendingRow = sqliteDb.db
              .prepare("SELECT COUNT(*) AS cnt FROM local_queue_jobs WHERE queueType = 'log_ingestion' AND status = 'pending'")
              .get();
            const dlqRow = sqliteDb.db
              .prepare("SELECT COUNT(*) AS cnt FROM local_queue_jobs WHERE queueType = 'log_ingestion' AND status = 'dead_letter'")
              .get();
            const deadLetters = Number(dlqRow?.cnt || 0);
            sqsService = makeServiceEntry({
              id: 'sqsLogQueue',
              name: 'SQS Log Queue (SQLite Local Queue)',
              configured: true,
              connectionStatus: 'connected',
              healthStatus: deadLetters > 0 ? 'degraded' : 'healthy',
              statusLabel: 'sqlite-local-queue',
              responseTimeMs: Date.now() - t0,
              error: deadLetters > 0 ? `${deadLetters} dead-letter queue job(s) recorded` : null,
              details: {
                mode: 'sqlite-local-queue',
                pendingJobs: Number(pendingRow?.cnt || 0),
                deadLetterJobs: deadLetters
              }
            });
          } catch (err) {
            sqsService = makeServiceEntry({
              id: 'sqsLogQueue',
              name: 'SQS Log Queue (SQLite Local Queue)',
              configured: true,
              connectionStatus: 'disconnected',
              healthStatus: 'unavailable',
              statusLabel: 'unavailable',
              responseTimeMs: Date.now() - t0,
              error: sanitizeError(err)
            });
          }
        } else {
          sqsService = makeServiceEntry({
            id: 'sqsLogQueue',
            name: 'SQS Log Queue (SQLite Local Queue)',
            configured: true,
            connectionStatus: 'configured',
            healthStatus: 'healthy',
            statusLabel: 'sqlite-local-queue',
            responseTimeMs: 0
          });
        }
      } else if (!config.sqsLogQueueUrl) {
        sqsService = makeServiceEntry({
          id: 'sqsLogQueue',
          name: 'AWS SQS Log Queue',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'aws-not-configured'
        });
      } else if (!sqsClient) {
        sqsService = makeServiceEntry({
          id: 'sqsLogQueue',
          name: 'AWS SQS Log Queue',
          configured: true,
          connectionStatus: 'configured',
          healthStatus: 'degraded',
          statusLabel: 'aws-configured',
          details: { region: config.awsRegion }
        });
      } else {
        const t0 = Date.now();
        try {
          const attrs = await sqsClient.send(
            new GetQueueAttributesCommand({
              QueueUrl: config.sqsLogQueueUrl,
              AttributeNames: ['ApproximateNumberOfMessages']
            })
          );
          sqsService = makeServiceEntry({
            id: 'sqsLogQueue',
            name: 'AWS SQS Log Queue',
            configured: true,
            connectionStatus: 'connected',
            healthStatus: 'healthy',
            statusLabel: 'connected',
            responseTimeMs: Date.now() - t0,
            details: {
              approximateMessages: Number(attrs?.Attributes?.ApproximateNumberOfMessages || 0)
            }
          });
        } catch (err) {
          sqsService = makeServiceEntry({
            id: 'sqsLogQueue',
            name: 'AWS SQS Log Queue',
            configured: true,
            connectionStatus: 'disconnected',
            healthStatus: 'unavailable',
            statusLabel: 'unavailable',
            responseTimeMs: Date.now() - t0,
            error: sanitizeError(err)
          });
        }
      }

      // 3. DynamoDB Heartbeats Probe
      let heartbeatsService;
      if (usingMemoryFallback) {
        heartbeatsService = makeServiceEntry({
          id: 'dynamoHeartbeats',
          name: 'DynamoDB Heartbeats',
          configured: false,
          connectionStatus: 'local_mode',
          healthStatus: 'degraded',
          statusLabel: 'local-memory-fallback'
        });
      } else if (usingSqlite) {
        const t0 = Date.now();
        if (sqliteDb?.db) {
          try {
            const row = sqliteDb.db.prepare('SELECT COUNT(*) AS cnt, MAX(updatedAt) AS latest FROM heartbeats').get();
            heartbeatsService = makeServiceEntry({
              id: 'dynamoHeartbeats',
              name: 'Agent Heartbeats (SQLite)',
              configured: true,
              connectionStatus: 'connected',
              healthStatus: 'healthy',
              statusLabel: 'sqlite',
              responseTimeMs: Date.now() - t0,
              details: {
                recordedAgents: Number(row?.cnt || 0),
                latestHeartbeatAt: row?.latest || null
              }
            });
          } catch (err) {
            heartbeatsService = makeServiceEntry({
              id: 'dynamoHeartbeats',
              name: 'Agent Heartbeats (SQLite)',
              configured: true,
              connectionStatus: 'disconnected',
              healthStatus: 'unavailable',
              statusLabel: 'unavailable',
              responseTimeMs: Date.now() - t0,
              error: sanitizeError(err)
            });
          }
        } else {
          heartbeatsService = makeServiceEntry({
            id: 'dynamoHeartbeats',
            name: 'Agent Heartbeats (SQLite)',
            configured: true,
            connectionStatus: 'configured',
            healthStatus: 'healthy',
            statusLabel: 'sqlite',
            responseTimeMs: 0
          });
        }
      } else if (!config.dynamoHeartbeatsTable) {
        heartbeatsService = makeServiceEntry({
          id: 'dynamoHeartbeats',
          name: 'DynamoDB Heartbeats',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'aws-not-configured'
        });
      } else if (!dynamoClient) {
        heartbeatsService = makeServiceEntry({
          id: 'dynamoHeartbeats',
          name: 'DynamoDB Heartbeats',
          configured: true,
          connectionStatus: 'configured',
          healthStatus: 'degraded',
          statusLabel: 'aws-configured',
          details: { table: config.dynamoHeartbeatsTable }
        });
      } else {
        const t0 = Date.now();
        try {
          await dynamoClient.send(new DescribeTableCommand({ TableName: config.dynamoHeartbeatsTable }));
          heartbeatsService = makeServiceEntry({
            id: 'dynamoHeartbeats',
            name: 'DynamoDB Heartbeats',
            configured: true,
            connectionStatus: 'connected',
            healthStatus: 'healthy',
            statusLabel: 'connected',
            responseTimeMs: Date.now() - t0,
            details: { table: config.dynamoHeartbeatsTable }
          });
        } catch (err) {
          heartbeatsService = makeServiceEntry({
            id: 'dynamoHeartbeats',
            name: 'DynamoDB Heartbeats',
            configured: true,
            connectionStatus: 'disconnected',
            healthStatus: 'unavailable',
            statusLabel: 'unavailable',
            responseTimeMs: Date.now() - t0,
            error: sanitizeError(err)
          });
        }
      }

      // 4. S3 / Local Evidence Bucket Probe
      let evidenceService;
      let evidenceStats = { accessible: false, files: 0, bytes: 0 };
      if (usingMemoryFallback) {
        evidenceService = makeServiceEntry({
          id: 's3EvidenceBucket',
          name: 'S3 Evidence Bucket',
          configured: false,
          connectionStatus: 'local_mode',
          healthStatus: 'degraded',
          statusLabel: 'local-memory-fallback'
        });
      } else if (usingSqlite) {
        const t0 = Date.now();
        evidenceStats = getDirectorySizeStats(config.localEvidenceDir);
        const dirExistsOrCreatable = evidenceStats.accessible || !fs.existsSync(config.localEvidenceDir);
        evidenceService = makeServiceEntry({
          id: 's3EvidenceBucket',
          name: 'Evidence Store (Local Filesystem)',
          configured: true,
          connectionStatus: evidenceStats.accessible ? 'connected' : 'configured',
          healthStatus: dirExistsOrCreatable ? 'healthy' : 'unavailable',
          statusLabel: dirExistsOrCreatable ? 'local-filesystem' : 'unavailable',
          responseTimeMs: Date.now() - t0,
          error: evidenceStats.error || null,
          details: {
            files: evidenceStats.files,
            bytes: evidenceStats.bytes
          }
        });
      } else if (!config.s3EvidenceBucket) {
        evidenceService = makeServiceEntry({
          id: 's3EvidenceBucket',
          name: 'AWS S3 Evidence Bucket',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'aws-not-configured'
        });
      } else if (!s3Client) {
        evidenceService = makeServiceEntry({
          id: 's3EvidenceBucket',
          name: 'AWS S3 Evidence Bucket',
          configured: true,
          connectionStatus: 'configured',
          healthStatus: 'degraded',
          statusLabel: 'aws-configured',
          details: { bucket: config.s3EvidenceBucket }
        });
      } else {
        const t0 = Date.now();
        try {
          await s3Client.send(new HeadBucketCommand({ Bucket: config.s3EvidenceBucket }));
          evidenceService = makeServiceEntry({
            id: 's3EvidenceBucket',
            name: 'AWS S3 Evidence Bucket',
            configured: true,
            connectionStatus: 'connected',
            healthStatus: 'healthy',
            statusLabel: 'connected',
            responseTimeMs: Date.now() - t0,
            details: { bucket: config.s3EvidenceBucket }
          });
        } catch (err) {
          evidenceService = makeServiceEntry({
            id: 's3EvidenceBucket',
            name: 'AWS S3 Evidence Bucket',
            configured: true,
            connectionStatus: 'disconnected',
            healthStatus: 'unavailable',
            statusLabel: 'unavailable',
            responseTimeMs: Date.now() - t0,
            error: sanitizeError(err)
          });
        }
      }

      // 5. AWS Infrastructure Summary
      const awsConfigured = usingAws;
      let awsSummaryService;
      if (!awsConfigured) {
        awsSummaryService = makeServiceEntry({
          id: 'aws',
          name: 'AWS Infrastructure',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'aws-not-configured',
          details: {
            region: config.awsRegion,
            mode: usingMemoryFallback ? 'local-memory-fallback' : 'local-sqlite'
          }
        });
      } else {
        const awsSubChecks = [databaseService, sqsService, heartbeatsService, evidenceService];
        const anyUnavailable = awsSubChecks.some((s) => s.healthStatus === 'unavailable');
        const allConnected = awsSubChecks.every((s) => s.connectionStatus === 'connected');
        awsSummaryService = makeServiceEntry({
          id: 'aws',
          name: 'AWS Infrastructure',
          configured: true,
          connectionStatus: allConnected ? 'connected' : anyUnavailable ? 'disconnected' : 'configured',
          healthStatus: anyUnavailable ? 'degraded' : allConnected ? 'healthy' : 'degraded',
          statusLabel: anyUnavailable ? 'degraded' : allConnected ? 'connected' : 'aws-configured',
          responseTimeMs: Math.max(...awsSubChecks.map((s) => s.responseTimeMs || 0)),
          details: { region: config.awsRegion }
        });
      }

      // 6. Local Ollama Probe
      const ollamaModel = aiConfig.ollamaModel || 'qwen2.5-coder:3b';
      const aiProvider = {
        configured: config.ollamaEnabled,
        model: ollamaModel,
        status: config.ollamaEnabled ? 'unknown' : 'disabled',
        modelAvailable: false,
        installedModels: [],
        responseTimeMs: null,
        error: null
      };

      if (config.ollamaEnabled) {
        const t0 = Date.now();
        try {
          const res = await timedFetchJson(
            fetchImpl,
            `${config.ollamaBaseUrl}/api/tags`,
            {},
            1500
          );
          aiProvider.responseTimeMs = res.responseTimeMs;
          if (res.ok) {
            const models = Array.isArray(res.data?.models)
              ? res.data.models.map((m) => m.name).filter(Boolean)
              : [];
            aiProvider.installedModels = models;
            aiProvider.modelAvailable = models.some(
              (m) => m === ollamaModel || m.startsWith(`${ollamaModel}:`)
            );
            aiProvider.status = 'available';
            if (!aiProvider.modelAvailable) {
              aiProvider.error = `Model "${ollamaModel}" not found in Ollama`;
            }
          } else {
            aiProvider.status = 'unavailable';
            aiProvider.error = `Ollama returned HTTP ${res.status}`;
          }
        } catch (err) {
          aiProvider.responseTimeMs = Date.now() - t0;
          aiProvider.status = 'unavailable';
          aiProvider.error = sanitizeError(err);
        }
      }

      const ollamaService = makeServiceEntry({
        id: 'ollama',
        name: 'Local Ollama',
        configured: config.ollamaEnabled,
        connectionStatus: !config.ollamaEnabled
          ? 'disabled'
          : aiProvider.status === 'available'
            ? 'connected'
            : 'disconnected',
        healthStatus: !config.ollamaEnabled
          ? 'disabled'
          : aiProvider.status === 'available'
            ? aiProvider.modelAvailable
              ? 'healthy'
              : 'degraded'
            : 'unavailable',
        statusLabel: !config.ollamaEnabled
          ? 'disabled'
          : aiProvider.status === 'available'
            ? aiProvider.modelAvailable
              ? 'available'
              : 'degraded'
            : 'unavailable',
        responseTimeMs: aiProvider.responseTimeMs,
        error: aiProvider.error,
        details: {
          baseUrl: config.ollamaBaseUrl,
          model: ollamaModel,
          modelAvailable: aiProvider.modelAvailable,
          installedModelCount: aiProvider.installedModels.length
        }
      });

      // 7. Gemini & DeepSeek External Providers
      const geminiConfigured = Boolean((aiConfig.geminiApiKey || config.geminiApiKeySecretArn) && aiConfig.geminiModel);
      let geminiService;
      if (!geminiConfigured) {
        geminiService = makeServiceEntry({
          id: 'gemini',
          name: 'Google Gemini AI',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'not configured'
        });
      } else if (deep && aiConfig.geminiApiKey) {
        const t0 = Date.now();
        try {
          const res = await timedFetchJson(
            fetchImpl,
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(aiConfig.geminiModel)}`,
            { headers: { 'x-goog-api-key': aiConfig.geminiApiKey } },
            2500
          );
          geminiService = makeServiceEntry({
            id: 'gemini',
            name: 'Google Gemini AI',
            configured: true,
            connectionStatus: res.ok ? 'connected' : 'disconnected',
            healthStatus: res.ok ? 'healthy' : 'unavailable',
            statusLabel: res.ok ? 'available' : 'unavailable',
            responseTimeMs: res.responseTimeMs,
            error: res.ok ? null : `Gemini metadata check returned HTTP ${res.status}`,
            details: { model: aiConfig.geminiModel }
          });
        } catch (err) {
          geminiService = makeServiceEntry({
            id: 'gemini',
            name: 'Google Gemini AI',
            configured: true,
            connectionStatus: 'disconnected',
            healthStatus: 'unavailable',
            statusLabel: 'unavailable',
            responseTimeMs: Date.now() - t0,
            error: sanitizeError(err),
            details: { model: aiConfig.geminiModel }
          });
        }
      } else {
        geminiService = makeServiceEntry({
          id: 'gemini',
          name: 'Google Gemini AI',
          configured: true,
          connectionStatus: 'configured',
          healthStatus: 'configured',
          statusLabel: 'configured',
          details: {
            model: aiConfig.geminiModel,
            note: 'Credentials configured; run deep health check to verify live connectivity'
          }
        });
      }

      const deepseekConfigured = Boolean((aiConfig.deepseekApiKey || config.deepseekApiKeySecretArn) && aiConfig.deepseekModel);
      let deepseekService;
      if (!deepseekConfigured) {
        deepseekService = makeServiceEntry({
          id: 'deepseek',
          name: 'DeepSeek AI',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'not configured'
        });
      } else if (deep && aiConfig.deepseekApiKey) {
        const t0 = Date.now();
        try {
          const res = await timedFetchJson(
            fetchImpl,
            'https://api.deepseek.com/models',
            { headers: { Authorization: `Bearer ${aiConfig.deepseekApiKey}` } },
            2500
          );
          deepseekService = makeServiceEntry({
            id: 'deepseek',
            name: 'DeepSeek AI',
            configured: true,
            connectionStatus: res.ok ? 'connected' : 'disconnected',
            healthStatus: res.ok ? 'healthy' : 'unavailable',
            statusLabel: res.ok ? 'available' : 'unavailable',
            responseTimeMs: res.responseTimeMs,
            error: res.ok ? null : `DeepSeek models check returned HTTP ${res.status}`,
            details: { model: aiConfig.deepseekModel }
          });
        } catch (err) {
          deepseekService = makeServiceEntry({
            id: 'deepseek',
            name: 'DeepSeek AI',
            configured: true,
            connectionStatus: 'disconnected',
            healthStatus: 'unavailable',
            statusLabel: 'unavailable',
            responseTimeMs: Date.now() - t0,
            error: sanitizeError(err),
            details: { model: aiConfig.deepseekModel }
          });
        }
      } else {
        deepseekService = makeServiceEntry({
          id: 'deepseek',
          name: 'DeepSeek AI',
          configured: true,
          connectionStatus: 'configured',
          healthStatus: 'configured',
          statusLabel: 'configured',
          details: {
            model: aiConfig.deepseekModel,
            note: 'Credentials configured; run deep health check to verify live connectivity'
          }
        });
      }

      // 8. Optional Redis & MongoDB (honest Not Configured unless env provides them)
      const redisUrl = env.REDIS_URL || (env.REDIS_HOST ? `${env.REDIS_HOST}:${env.REDIS_PORT || 6379}` : '');
      let redisService;
      if (!redisUrl) {
        redisService = makeServiceEntry({
          id: 'redis',
          name: 'Redis',
          configured: false,
          connectionStatus: 'not_configured',
          healthStatus: 'not_configured',
          statusLabel: 'not configured'
        });
      } else if (deep) {
        const probe = await probeTcpRedis(redisUrl);
        redisService = makeServiceEntry({
          id: 'redis',
          name: 'Redis',
          configured: true,
          connectionStatus: probe.ok ? 'connected' : 'disconnected',
          healthStatus: probe.ok ? 'healthy' : 'unavailable',
          statusLabel: probe.ok ? 'connected' : 'unavailable',
          responseTimeMs: probe.responseTimeMs,
          error: probe.error
        });
      } else {
        redisService = makeServiceEntry({
          id: 'redis',
          name: 'Redis',
          configured: true,
          connectionStatus: 'configured',
          healthStatus: 'configured',
          statusLabel: 'configured'
        });
      }

      const mongoConfigured = Boolean(env.MONGODB_URI || env.MONGO_URL);
      const mongodbService = makeServiceEntry({
        id: 'mongodb',
        name: 'MongoDB',
        configured: mongoConfigured,
        connectionStatus: mongoConfigured ? 'configured' : 'not_configured',
        healthStatus: mongoConfigured ? 'degraded' : 'not_configured',
        statusLabel: mongoConfigured ? 'configured' : 'not configured',
        details: {
          note: mongoConfigured
            ? 'MongoDB client not integrated in current storage factory'
            : 'Not used; architecture uses SQLite locally and DynamoDB on AWS'
        }
      });

      const resolveSubsystem = (awsValue, sqliteLabel) => {
        if (usingMemoryFallback) return 'local-memory-fallback';
        if (usingSqlite) return sqliteLabel;
        return awsValue ? 'aws-configured' : 'aws-not-configured';
      };

      const persistenceAdapter = usingMemoryFallback
        ? 'local-memory-fallback'
        : usingSqlite
          ? 'sqlite+filesystem'
          : 'aws-sdk-v3';

      const mem = process.memoryUsage();
      const cpus = os.cpus() || [];
      const activePrimary = aiConfig.aiProvider || (config.ollamaEnabled ? 'ollama' : 'none');
      const activeModel =
        activePrimary === 'gemini'
          ? aiConfig.geminiModel || 'unconfigured'
          : activePrimary === 'deepseek'
            ? aiConfig.deepseekModel || 'unconfigured'
            : aiProvider.model;

      const overallStatus = databaseService.healthStatus === 'unavailable' ? 'degraded' : 'ok';

      return {
        status: overallStatus,
        service: config.serviceName,
        environment: config.nodeEnv,
        storageProvider: config.storageProvider,
        persistenceAdapter,
        awsStatus: usingMemoryFallback || usingSqlite ? 'aws-not-configured' : 'aws-configured',
        timestamp: new Date().toISOString(),
        probeMode: deep ? 'deep' : 'standard',
        checkDurationMs: Date.now() - checkStart,
        subsystems: {
          sqsLogQueue: resolveSubsystem(config.sqsLogQueueUrl, 'sqlite-local-queue'),
          dynamoHeartbeats: resolveSubsystem(config.dynamoHeartbeatsTable, 'sqlite'),
          s3EvidenceBucket: resolveSubsystem(config.s3EvidenceBucket, 'local-filesystem'),
          ollama: aiProvider
        },
        configuration: {
          serviceName: config.serviceName,
          environment: config.nodeEnv,
          port: config.port,
          storageProvider: config.storageProvider,
          persistenceAdapter,
          databaseStatus: databaseService.connectionStatus,
          authentication: {
            userAuthRequired: Boolean(config.requireUserAuth),
            mode: config.requireUserAuth ? 'cognito-jwt' : 'disabled-local',
            agentAuthConfigured: Boolean(config.agentApiKey || config.agentApiKeySecretArn),
            workerAuthConfigured: Boolean(config.workerApiKey || config.workerApiKeySecretArn)
          },
          corsAllowOrigin: config.corsAllowOrigin || '*'
        },
        services: {
          database: databaseService,
          aws: awsSummaryService,
          sqsLogQueue: sqsService,
          dynamoHeartbeats: heartbeatsService,
          s3EvidenceBucket: evidenceService,
          ollama: ollamaService,
          gemini: geminiService,
          deepseek: deepseekService,
          redis: redisService,
          mongodb: mongodbService
        },
        system: {
          appVersion: APP_VERSION,
          backendVersion: BACKEND_VERSION,
          nodeVersion: process.version,
          platform: `${process.platform} (${os.arch()})`,
          hostname: os.hostname(),
          uptimeSeconds: Math.floor(process.uptime()),
          memory: {
            rssBytes: mem.rss,
            heapUsedBytes: mem.heapUsed,
            heapTotalBytes: mem.heapTotal,
            systemTotalBytes: os.totalmem(),
            systemFreeBytes: os.freemem()
          },
          cpu: {
            cores: cpus.length,
            model: cpus[0]?.model || 'unknown',
            loadAverage: os.loadavg(),
            processCpuUsage: process.cpuUsage()
          }
        },
        logging: {
          defaultLogLevel: config.logLevel,
          retentionDays: config.logRetentionDays,
          maxMessageBytes: EVENT_LIMITS.MAX_MESSAGE_BYTES,
          maxMetadataBytes: EVENT_LIMITS.MAX_METADATA_BYTES,
          maxEventBytes: EVENT_LIMITS.MAX_EVENT_BYTES,
          maxBatchSize: EVENT_LIMITS.MAX_BATCH_SIZE,
          collectorBatchSize: collectorConfig.batchSize,
          collectorMaxBufferSize: collectorConfig.maxBufferSize,
          collectorFlushIntervalMs: collectorConfig.flushIntervalMs,
          dockerPollIntervalMs: collectorConfig.dockerPollIntervalMs,
          railwayPollIntervalMs: collectorConfig.railwayPollIntervalMs,
          uiStreamMode: 'sse-with-3s-polling-fallback',
          storageStats: sqliteStats
            ? {
                ...sqliteStats,
                evidenceFiles: evidenceStats.files,
                evidenceBytes: evidenceStats.bytes
              }
            : null
        },
        ai: {
          primaryProvider: activePrimary,
          fallbackProvider: aiConfig.aiFallbackProvider || null,
          activeModel,
          workerEnabledLocally: env.ENABLE_LOCAL_AI_WORKER !== 'false' && config.ollamaEnabled,
          requestTimeoutMs: aiConfig.requestTimeoutMs,
          maxRetries: aiConfig.maxRetries,
          ollama: {
            enabled: config.ollamaEnabled,
            baseUrl: config.ollamaBaseUrl,
            model: aiProvider.model,
            status: aiProvider.status,
            modelAvailable: aiProvider.modelAvailable,
            installedModels: aiProvider.installedModels,
            responseTimeMs: aiProvider.responseTimeMs,
            error: aiProvider.error
          },
          gemini: {
            configured: geminiService.configured,
            model: aiConfig.geminiModel || null,
            connectionStatus: geminiService.connectionStatus,
            healthStatus: geminiService.healthStatus,
            responseTimeMs: geminiService.responseTimeMs,
            error: geminiService.error
          },
          deepseek: {
            configured: deepseekService.configured,
            model: aiConfig.deepseekModel || null,
            connectionStatus: deepseekService.connectionStatus,
            healthStatus: deepseekService.healthStatus,
            responseTimeMs: deepseekService.responseTimeMs,
            error: deepseekService.error
          },
          investigationStats: aiJobCounts
        }
      };
    }
  };
}
