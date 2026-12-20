import fs from 'node:fs';
import { LOG_SOURCES, SEVERITY_LEVELS } from '../../../shared/index.js';
import { BaseConnector } from '../baseConnector.js';

const DEFAULT_RAILWAY_GRAPHQL_URL = 'https://backboard.railway.com/graphql/v2';

export function mapRailwaySeverity(severity, message = '') {
  const s = String(severity || '').toLowerCase();
  if (s === 'fatal' || s === 'critical') return SEVERITY_LEVELS.FATAL;
  if (s === 'error' || s === 'err') return SEVERITY_LEVELS.ERROR;
  if (s === 'warn' || s === 'warning') return SEVERITY_LEVELS.WARN;
  if (s === 'debug') return SEVERITY_LEVELS.DEBUG;
  if (s === 'info') return SEVERITY_LEVELS.INFO;

  const lower = String(message || '').toLowerCase();
  if (lower.includes('error') || lower.includes('exception')) return SEVERITY_LEVELS.ERROR;
  if (lower.includes('warn')) return SEVERITY_LEVELS.WARN;
  return SEVERITY_LEVELS.INFO;
}

/**
 * Production-quality Railway log connector using Railway's GraphQL API.
 * Supports incremental polling, checkpoint persistence, duplicate prevention,
 * rate-limit handling (HTTP 429 / Retry-After), and exponential backoff + jitter.
 */
export class RailwayConnector extends BaseConnector {
  constructor({
    apiToken = '',
    projectId = '',
    serviceId = '',
    environmentId = '',
    serviceName = 'railway-service',
    graphqlUrl = DEFAULT_RAILWAY_GRAPHQL_URL,
    pollIntervalMs = 5000,
    maxRetries = 3,
    retryBaseDelayMs = 300,
    checkpointFile = '',
    fetchImpl = fetch,
    logger
  }) {
    super({ source: LOG_SOURCES.RAILWAY, logger });
    this.apiToken = apiToken;
    this.projectId = projectId;
    this.serviceId = serviceId;
    this.environmentId = environmentId;
    this.serviceName = serviceName;
    this.graphqlUrl = graphqlUrl;
    this.pollIntervalMs = pollIntervalMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.checkpointFile = checkpointFile;
    this.fetch = fetchImpl;

    this.pollTimer = null;
    this.stopped = false;
    this.pollingInFlight = false;
    this.requestTimeoutMs = 10000;
    this.lastError = null;
    this.lastCollectionAt = null;
    this.checkpoint = this.loadCheckpoint();
    this.seenKeys = new Set();
  }

  loadCheckpoint() {
    if (!this.checkpointFile) return null;
    try {
      if (fs.existsSync(this.checkpointFile)) {
        const data = JSON.parse(fs.readFileSync(this.checkpointFile, 'utf8'));
        return data.lastTimestamp || null;
      }
    } catch {
      // Ignore corrupt checkpoint file
    }
    return null;
  }

  saveCheckpoint(timestamp) {
    this.checkpoint = timestamp;
    if (!this.checkpointFile) return;
    try {
      fs.writeFileSync(
        this.checkpointFile,
        JSON.stringify({ lastTimestamp: timestamp, updatedAt: new Date().toISOString() }),
        'utf8'
      );
    } catch (err) {
      this.logger?.warn?.('Failed to persist Railway checkpoint', { message: err.message });
    }
  }

  async graphqlRequest(query, variables = {}) {
    if (!this.apiToken) {
      throw new Error('Railway API token is not configured (RAILWAY_API_TOKEN)');
    }

    let lastError;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
      try {
        const response = await this.fetch(this.graphqlUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiToken}`
          },
          signal: controller.signal,
          body: JSON.stringify({ query, variables })
        });

        if (response.status === 401 || response.status === 403) {
          const authErr = new Error(`Railway authentication failed: HTTP ${response.status}`);
          authErr.retryable = false;
          throw authErr;
        }

        if (response.status === 429) {
          const retryAfterSec = Number(response.headers?.get?.('retry-after') || 2);
          const rateErr = new Error(`Railway rate limit exceeded (HTTP 429)`);
          rateErr.retryable = true;
          rateErr.retryDelayMs = Math.max(retryAfterSec * 1000, 500);
          throw rateErr;
        }

        if (!response.ok) {
          const err = new Error(`Railway API returned HTTP ${response.status}`);
          err.retryable = response.status >= 500;
          throw err;
        }

        const payload = await response.json();
        if (Array.isArray(payload.errors) && payload.errors.length > 0) {
          const msg = payload.errors[0].message || 'Railway GraphQL error';
          const gqlErr = new Error(msg);
          gqlErr.retryable = /rate limit|timeout/i.test(msg);
          throw gqlErr;
        }

        return payload.data;
      } catch (err) {
        lastError = err?.name === 'AbortError'
          ? Object.assign(new Error(`Railway request timed out after ${this.requestTimeoutMs}ms`), { retryable: true })
          : err;
        if (!lastError.retryable || attempt >= this.maxRetries) break;
        const jitter = Math.floor(Math.random() * 200);
        const delayMs = lastError.retryDelayMs || this.retryBaseDelayMs * 2 ** attempt + jitter;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError;
  }

  async connect() {
    const missing = [];
    if (!this.apiToken) missing.push('RAILWAY_API_TOKEN');
    if (!this.projectId) missing.push('RAILWAY_PROJECT_ID');
    if (!this.serviceId) missing.push('RAILWAY_SERVICE_ID');

    if (missing.length > 0) {
      this.connected = false;
      this.lastError = `Missing Railway configuration: ${missing.join(', ')}`;
      throw new Error(this.lastError);
    }

    const data = await this.graphqlRequest(
      `query VerifyProject($projectId: String!) {
        project(id: $projectId) { id name }
      }`,
      { projectId: this.projectId }
    );

    if (!data?.project?.id) {
      throw new Error(`Railway project "${this.projectId}" not found or inaccessible`);
    }

    this.connected = true;
    this.lastError = null;
    this.logger?.info?.('Connected to Railway GraphQL API', { projectId: this.projectId });
  }

  async pollLogs(onLog) {
    if (this.pollingInFlight) return 0;
    this.pollingInFlight = true;
    try {
      return await this._pollLogsInner(onLog);
    } finally {
      this.pollingInFlight = false;
    }
  }

  async _pollLogsInner(onLog) {
    const query = `
      query FetchDeploymentLogs($projectId: String!, $serviceId: String!, $environmentId: String) {
        deployments(
          first: 1
          input: { projectId: $projectId, serviceId: $serviceId, environmentId: $environmentId }
        ) {
          edges {
            node {
              id
              status
            }
          }
        }
      }
    `;

    const deployData = await this.graphqlRequest(query, {
      projectId: this.projectId,
      serviceId: this.serviceId,
      environmentId: this.environmentId || undefined
    });

    const deploymentId = deployData?.deployments?.edges?.[0]?.node?.id;
    if (!deploymentId) return 0;

    const logsQuery = `
      query DeploymentLogs($deploymentId: String!, $limit: Int) {
        deploymentLogs(deploymentId: $deploymentId, limit: $limit) {
          timestamp
          message
          severity
        }
      }
    `;

    const logData = await this.graphqlRequest(logsQuery, {
      deploymentId,
      limit: 100
    });

    const entries = Array.isArray(logData?.deploymentLogs) ? logData.deploymentLogs : [];
    let emitted = 0;
    let newestTs = this.checkpoint;

    for (const entry of entries) {
      const ts = entry.timestamp ? new Date(entry.timestamp).toISOString() : new Date().toISOString();
      if (this.checkpoint && ts <= this.checkpoint) continue;
      const dedupKey = `${deploymentId}:${ts}:${entry.message}`;
      if (this.seenKeys.has(dedupKey)) continue;

      this.seenKeys.add(dedupKey);
      if (this.seenKeys.size > 2000) {
        const first = this.seenKeys.values().next().value;
        this.seenKeys.delete(first);
      }

      if (!newestTs || ts > newestTs) {
        newestTs = ts;
      }

      this.lastCollectionAt = new Date().toISOString();
      onLog({
        source: this.source,
        service: this.serviceName,
        level: mapRailwaySeverity(entry.severity, entry.message),
        message: entry.message,
        timestamp: ts,
        metadata: {
          projectId: this.projectId,
          serviceId: this.serviceId,
          environmentId: this.environmentId || null,
          deploymentId,
          sourceTimestamp: entry.timestamp || ts
        }
      });
      emitted += 1;
    }

    if (newestTs && newestTs !== this.checkpoint) {
      this.saveCheckpoint(newestTs);
    }

    return emitted;
  }

  async start(onLog) {
    this.stopped = false;
    if (!this.connected) {
      await this.connect();
    }

    await this.pollLogs(onLog);

    this.pollTimer = setInterval(() => {
      if (this.stopped) return;
      this.pollLogs(onLog).catch((err) => {
        this.lastError = err.message;
        this.logger?.warn?.('Railway log poll failed', { message: err.message });
      });
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  async stop() {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    await super.stop();
  }

  getStatus() {
    return {
      source: this.source,
      connected: this.connected,
      lastCollectionAt: this.lastCollectionAt,
      lastError: this.lastError,
      checkpoint: this.checkpoint
    };
  }
}
