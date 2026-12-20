import fs from 'node:fs';
import path from 'node:path';
import { LOG_SOURCES, SEVERITY_LEVELS } from '../../../shared/index.js';
import { BaseConnector } from '../baseConnector.js';
import {
  addBoundedKey,
  createDeterministicEventId,
  padIsoTimestampNs
} from '../../utils/dedupUtils.js';

const DEFAULT_RAILWAY_GRAPHQL_URL = 'https://backboard.railway.com/graphql/v2';

export function mapRailwaySeverity(severity, message = '') {
  const s = String(severity || '').toLowerCase();
  if (s === 'fatal' || s === 'critical') return SEVERITY_LEVELS.FATAL;
  if (s === 'error' || s === 'err') return SEVERITY_LEVELS.ERROR;
  if (s === 'warn' || s === 'warning') return SEVERITY_LEVELS.WARN;
  if (s === 'debug') return SEVERITY_LEVELS.DEBUG;
  if (s === 'info') return SEVERITY_LEVELS.INFO;
  if (s === 'stderr') {
    const lower = String(message || '').toLowerCase();
    if (lower.includes('warn')) return SEVERITY_LEVELS.WARN;
    if (lower.includes('fatal') || lower.includes('panic')) return SEVERITY_LEVELS.FATAL;
    return SEVERITY_LEVELS.ERROR;
  }

  const lower = String(message || '').toLowerCase();
  if (lower.includes('fatal') || lower.includes('panic')) return SEVERITY_LEVELS.FATAL;
  if (lower.includes('error') || lower.includes('exception')) return SEVERITY_LEVELS.ERROR;
  if (lower.includes('warn')) return SEVERITY_LEVELS.WARN;
  return SEVERITY_LEVELS.INFO;
}

const ACTIVE_DEPLOYMENT_STATUSES = new Set([
  'BUILDING',
  'DEPLOYING',
  'INITIALIZING',
  'QUEUED',
  'WAITING'
]);

/**
 * Production-quality Railway log connector using Railway's GraphQL API.
 * Collects deployment logs, build logs, deployment status, project/service names,
 * and supports nanosecond checkpoint persistence, duplicate prevention,
 * rate-limit handling (HTTP 429 / Retry-After), and independent reconnection.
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
    reconnectIntervalMs = 5000,
    maxReconnectDelayMs = 60000,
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
    this.projectName = null;
    this.resolvedServiceName = serviceName;
    this.graphqlUrl = graphqlUrl;
    this.pollIntervalMs = pollIntervalMs;
    this.reconnectIntervalMs = reconnectIntervalMs;
    this.maxReconnectDelayMs = maxReconnectDelayMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.checkpointFile = checkpointFile;
    this.fetch = fetchImpl;

    this.pollTimer = null;
    this.reconnectTimer = null;
    this.onLogCallback = null;
    this.stopped = false;
    this.pollingInFlight = false;
    this.requestTimeoutMs = 10000;
    this.lastError = null;
    this.lastCollectionAt = null;
    this.activeDeployment = null;
    this.lastBuildCheckedDeploymentId = null;

    this.seenKeys = new Set();
    this.seenBuildKeys = new Set();
    this.checkpoint = null;
    this.buildCheckpoint = null;
    this.loadCheckpoint();
  }

  loadCheckpoint() {
    if (!this.checkpointFile) return null;
    try {
      if (fs.existsSync(this.checkpointFile)) {
        const data = JSON.parse(fs.readFileSync(this.checkpointFile, 'utf8'));
        this.checkpoint = data.lastTimestamp || null;
        this.buildCheckpoint = data.lastBuildTimestamp || null;
        this.lastBuildCheckedDeploymentId = data.lastBuildCheckedDeploymentId || null;
        if (Array.isArray(data.recentKeys)) {
          for (const k of data.recentKeys) this.seenKeys.add(k);
        }
        if (Array.isArray(data.recentBuildKeys)) {
          for (const k of data.recentBuildKeys) this.seenBuildKeys.add(k);
        }
        return this.checkpoint;
      }
    } catch {
      // Ignore corrupt checkpoint file
    }
    return null;
  }

  saveCheckpoint(timestamp, buildTimestamp = this.buildCheckpoint) {
    this.checkpoint = timestamp;
    this.buildCheckpoint = buildTimestamp;
    if (!this.checkpointFile) return;
    try {
      fs.mkdirSync(path.dirname(this.checkpointFile), { recursive: true });
      fs.writeFileSync(
        this.checkpointFile,
        JSON.stringify({
          lastTimestamp: timestamp,
          lastBuildTimestamp: buildTimestamp,
          lastBuildCheckedDeploymentId: this.lastBuildCheckedDeploymentId,
          lastDeploymentId: this.activeDeployment?.id || null,
          lastDeploymentStatus: this.activeDeployment?.status || null,
          recentKeys: [...this.seenKeys].slice(-250),
          recentBuildKeys: [...this.seenBuildKeys].slice(-150),
          updatedAt: new Date().toISOString()
        }),
        'utf8'
      );
    } catch (err) {
      this.logger?.warn?.('Failed to persist Railway checkpoint', { message: err.message });
    }
  }

  async graphqlRequest(query, variables = {}) {
    if (!this.apiToken) {
      const err = new Error('Railway API token is not configured (RAILWAY_API_TOKEN)');
      err.retryable = false;
      throw err;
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
          authErr.status = response.status;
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
          err.status = response.status;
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
      const err = new Error(this.lastError);
      err.retryable = false;
      throw err;
    }

    let data;
    try {
      data = await this.graphqlRequest(
        `query VerifyProject($projectId: String!, $serviceId: String!) {
          project(id: $projectId) { id name }
          service(id: $serviceId) { id name }
        }`,
        { projectId: this.projectId, serviceId: this.serviceId }
      );
    } catch (err) {
      if (err?.status === 401 || err?.status === 403 || err?.retryable === false) {
        this.connected = false;
        this.lastError = err.message;
        throw err;
      }
      // Fall back to project-only query if token lacks service() field permission
      data = await this.graphqlRequest(
        `query VerifyProject($projectId: String!) {
          project(id: $projectId) { id name }
        }`,
        { projectId: this.projectId }
      );
    }

    if (!data?.project?.id) {
      this.connected = false;
      this.lastError = `Railway project "${this.projectId}" not found or inaccessible`;
      throw new Error(this.lastError);
    }

    this.projectName = data.project.name || null;
    if (data?.service?.name && (!this.serviceName || this.serviceName === 'railway-service')) {
      this.resolvedServiceName = data.service.name;
    } else {
      this.resolvedServiceName = this.serviceName || data?.service?.name || 'railway-service';
    }

    this.connected = true;
    this.lastError = null;
    this.logger?.info?.('Connected to Railway GraphQL API', {
      projectId: this.projectId,
      projectName: this.projectName,
      serviceName: this.resolvedServiceName
    });
  }

  emitRailwayEntries(entries, { deploymentId, deploymentStatus, logType, checkpointValue, seenSet, onLog }) {
    let emitted = 0;
    let newestRaw = checkpointValue;
    let newestPadded = checkpointValue ? padIsoTimestampNs(checkpointValue) : '';
    const occurrenceMap = new Map();

    for (const entry of entries) {
      const rawTimestamp = entry.timestamp ? String(entry.timestamp) : new Date().toISOString();
      const parsedDate = new Date(rawTimestamp);
      const isoTs = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();
      const paddedTs = padIsoTimestampNs(rawTimestamp);

      if (newestPadded && paddedTs && paddedTs < newestPadded) continue;

      const dedupKey = `${deploymentId}:${logType}:${paddedTs || isoTs}:${entry.message}`;
      if (seenSet.has(dedupKey)) continue;

      const occ = occurrenceMap.get(dedupKey) || 0;
      occurrenceMap.set(dedupKey, occ + 1);

      addBoundedKey(seenSet, dedupKey, 2000);

      if (!newestPadded || (paddedTs && paddedTs > newestPadded)) {
        newestPadded = paddedTs;
        newestRaw = rawTimestamp;
      }

      const eventId = createDeterministicEventId([
        this.source,
        this.projectId,
        deploymentId,
        logType,
        rawTimestamp,
        entry.message,
        occ
      ]);

      this.lastCollectionAt = new Date().toISOString();
      onLog({
        eventId,
        source: this.source,
        service: this.resolvedServiceName,
        level: mapRailwaySeverity(entry.severity, entry.message),
        message: entry.message,
        timestamp: isoTs,
        metadata: {
          projectId: this.projectId,
          projectName: this.projectName,
          serviceId: this.serviceId,
          serviceName: this.resolvedServiceName,
          environmentId: this.environmentId || null,
          deploymentId,
          deploymentStatus: deploymentStatus || null,
          logType,
          sourceTimestamp: rawTimestamp
        }
      });
      emitted += 1;
    }

    return { emitted, newestRaw };
  }

  async pollLogs(onLog) {
    if (this.pollingInFlight) return 0;
    this.pollingInFlight = true;
    try {
      const count = await this._pollLogsInner(onLog);
      this.connected = true;
      this.lastError = null;
      return count;
    } catch (err) {
      this.lastError = err.message;
      if (err?.status === 401 || err?.status === 403 || /fetch failed|timed out|ENOTFOUND|ECONN/i.test(err.message)) {
        this.connected = false;
      }
      throw err;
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

    const node = deployData?.deployments?.edges?.[0]?.node;
    const deploymentId = node?.id;
    const deploymentStatus = node?.status || null;
    if (!deploymentId) return 0;

    this.activeDeployment = { id: deploymentId, status: deploymentStatus };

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

    const deployEntries = Array.isArray(logData?.deploymentLogs) ? logData.deploymentLogs : [];
    const deployResult = this.emitRailwayEntries(deployEntries, {
      deploymentId,
      deploymentStatus,
      logType: 'deployment',
      checkpointValue: this.checkpoint,
      seenSet: this.seenKeys,
      onLog
    });

    let buildResult = { emitted: 0, newestRaw: this.buildCheckpoint };
    const shouldFetchBuildLogs =
      this.lastBuildCheckedDeploymentId !== deploymentId ||
      ACTIVE_DEPLOYMENT_STATUSES.has(String(deploymentStatus || '').toUpperCase());

    if (shouldFetchBuildLogs) {
      try {
        const buildData = await this.graphqlRequest(
          `query BuildLogs($deploymentId: String!, $limit: Int) {
            buildLogs(deploymentId: $deploymentId, limit: $limit) {
              timestamp
              message
              severity
            }
          }`,
          { deploymentId, limit: 100 }
        );
        const buildEntries = Array.isArray(buildData?.buildLogs) ? buildData.buildLogs : [];
        buildResult = this.emitRailwayEntries(buildEntries, {
          deploymentId,
          deploymentStatus,
          logType: 'build',
          checkpointValue: this.buildCheckpoint,
          seenSet: this.seenBuildKeys,
          onLog
        });
        this.lastBuildCheckedDeploymentId = deploymentId;
      } catch (err) {
        this.logger?.debug?.('Railway buildLogs unavailable (continuing with deploymentLogs)', {
          deploymentId,
          message: err.message
        });
      }
    }

    if (
      deployResult.newestRaw !== this.checkpoint ||
      buildResult.newestRaw !== this.buildCheckpoint
    ) {
      this.saveCheckpoint(deployResult.newestRaw, buildResult.newestRaw);
    }

    return deployResult.emitted + buildResult.emitted;
  }

  scheduleReconnect(attempt = 1) {
    if (this.stopped || this.reconnectTimer) return;
    this.connected = false;
    const baseDelay = Math.min(this.reconnectIntervalMs * 2 ** (attempt - 1), this.maxReconnectDelayMs);
    const jitter = Math.floor(Math.random() * 500);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      try {
        await this.connect();
        if (this.onLogCallback) {
          await this.pollLogs(this.onLogCallback);
        }
      } catch (err) {
        this.lastError = err.message;
        this.logger?.warn?.('Railway reconnect attempt failed; retrying', {
          attempt,
          message: err.message
        });
        if (err?.retryable !== false) {
          this.scheduleReconnect(attempt + 1);
        }
      }
    }, baseDelay + jitter);
    this.reconnectTimer.unref?.();
  }

  async start(onLog) {
    this.stopped = false;
    this.onLogCallback = onLog;

    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        if (this.stopped) return;
        const run = this.connected
          ? this.pollLogs(onLog)
          : this.connect().then(() => this.pollLogs(onLog));

        run.catch((err) => {
          this.lastError = err.message;
          this.logger?.warn?.('Railway log poll failed', { message: err.message });
        });
      }, this.pollIntervalMs);
      this.pollTimer.unref?.();
    }

    if (!this.connected) {
      await this.connect();
    }

    await this.pollLogs(onLog);
  }

  async stop() {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await super.stop();
  }

  getStatus() {
    return {
      source: this.source,
      connected: this.connected,
      projectName: this.projectName,
      serviceName: this.resolvedServiceName,
      activeDeployment: this.activeDeployment,
      lastCollectionAt: this.lastCollectionAt,
      lastError: this.lastError,
      checkpoint: this.checkpoint
    };
  }
}
