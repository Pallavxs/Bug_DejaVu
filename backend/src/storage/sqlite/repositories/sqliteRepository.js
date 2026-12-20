function escapeLikePattern(value) {
  return String(value || '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

import crypto from 'node:crypto';
import { sanitizeErrorMessage } from '../../../ai/utils/aiTraceLogger.js';

function safeJsonParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapLogRow(row) {
  if (!row) return null;
  return {
    eventId: row.eventId,
    projectId: row.projectId,
    source: row.source,
    service: row.service,
    environment: row.environment,
    level: row.level,
    message: row.message,
    timestamp: row.timestamp,
    traceId: row.traceId ?? null,
    requestId: row.requestId ?? null,
    containerId: row.containerId ?? null,
    agentId: row.agentId,
    incidentId: row.incidentId ?? undefined,
    evidenceKey: row.evidenceKey ?? null,
    metadata: safeJsonParse(row.metadataJson, {}),
    sk: row.sk
  };
}

function mapIncidentRow(row) {
  if (!row) return null;
  return {
    incidentId: row.incidentId,
    projectId: row.projectId,
    service: row.service,
    environment: row.environment,
    title: row.title,
    severity: row.severity,
    status: row.status,
    fingerprint: row.fingerprint ?? null,
    fingerprintKey: row.fingerprintKey ?? undefined,
    occurrenceCount: Number(row.occurrenceCount || 1),
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    relatedEventIds: safeJsonParse(row.relatedEventIdsJson, []),
    burstTimestamps: safeJsonParse(row.burstTimestampsJson, []),
    correlation: safeJsonParse(row.correlationJson, null),
    evidenceKey: row.evidenceKey ?? null,
    aiJobStatus: row.aiJobStatus || 'pending',
    latestAnalysisId: row.latestAnalysisId ?? undefined,
    aiModel: row.aiModel ?? undefined,
    analyzedAt: row.analyzedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function mapHeartbeatRow(row) {
  if (!row) return null;
  return {
    projectId: row.projectId,
    agentId: row.agentId,
    status: row.status,
    connectors: safeJsonParse(row.connectorsJson, []),
    connectorHealth: safeJsonParse(row.connectorHealthJson, {}),
    lastCollectionAt: row.lastCollectionAt ?? null,
    version: row.version,
    hostname: row.hostname ?? null,
    timestamp: row.timestamp,
    updatedAt: row.updatedAt
  };
}

function mapAnalysisRow(row) {
  if (!row) return null;
  return {
    incidentId: row.incidentId,
    analysisId: row.analysisId,
    projectId: row.projectId,
    summary: row.summary,
    probableRootCause: safeJsonParse(row.probableRootCauseJson, null),
    evidence: safeJsonParse(row.evidenceJson, []),
    suggestedFixes: safeJsonParse(row.suggestedFixesJson, []),
    relatedServices: safeJsonParse(row.relatedServicesJson, []),
    limitations: safeJsonParse(row.limitationsJson, []),
    hypotheses: safeJsonParse(row.hypothesesJson, []),
    model: row.model,
    provider: row.provider,
    generatedAt: row.generatedAt,
    receivedAt: row.receivedAt
  };
}

export function createSqliteRepository({ sqliteDb }) {
  const { db, runInTransaction } = sqliteDb;

  return {
    // -------------------------------------------------------------------------
    // Heartbeats / Agents
    // -------------------------------------------------------------------------
    async putHeartbeat(_tableName, heartbeat) {
      const updatedAt = new Date().toISOString();
      const item = { ...heartbeat, updatedAt };

      db.prepare(`
        INSERT INTO heartbeats (
          projectId, agentId, status, connectorsJson, connectorHealthJson,
          lastCollectionAt, version, hostname, timestamp, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (projectId, agentId) DO UPDATE SET
          status = excluded.status,
          connectorsJson = excluded.connectorsJson,
          connectorHealthJson = excluded.connectorHealthJson,
          lastCollectionAt = excluded.lastCollectionAt,
          version = excluded.version,
          hostname = excluded.hostname,
          timestamp = excluded.timestamp,
          updatedAt = excluded.updatedAt
      `).run(
        item.projectId,
        item.agentId,
        item.status || 'healthy',
        JSON.stringify(item.connectors || []),
        JSON.stringify(item.connectorHealth || {}),
        item.lastCollectionAt || null,
        item.version || '0.1.0',
        item.hostname || null,
        item.timestamp,
        updatedAt
      );

      return { item, mode: 'sqlite' };
    },

    async queryProjectAgents(_tableName, projectId) {
      const rows = db
        .prepare('SELECT * FROM heartbeats WHERE projectId = ? ORDER BY updatedAt DESC')
        .all(projectId);
      return rows.map(mapHeartbeatRow);
    },

    // -------------------------------------------------------------------------
    // Idempotency (Processed Events)
    // -------------------------------------------------------------------------
    async claimProcessedEvent(_tableName, eventId, ttlSeconds = 7 * 24 * 3600) {
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
      const result = db
        .prepare(
          'INSERT OR IGNORE INTO processed_events (eventId, processedAt, expiresAt) VALUES (?, ?, ?)'
        )
        .run(eventId, new Date().toISOString(), expiresAt);

      return { claimed: result.changes === 1, mode: 'sqlite' };
    },

    // -------------------------------------------------------------------------
    // Projects
    // -------------------------------------------------------------------------
    async putProject(_tableName, project) {
      const item = { ...project, entityType: 'PROJECT' };
      db.prepare(`
        INSERT INTO projects (
          projectId, name, environment, description, ownerId, entityType, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        item.projectId,
        item.name,
        item.environment || 'development',
        item.description || '',
        item.ownerId || 'local-dev-user',
        'PROJECT',
        item.createdAt,
        item.updatedAt
      );

      return { item, mode: 'sqlite' };
    },

    async listProjects(_tableName, { limit = 50, ownerId = null } = {}) {
      if (ownerId) {
        return db
          .prepare('SELECT * FROM projects WHERE entityType = ? AND ownerId = ? ORDER BY createdAt DESC LIMIT ?')
          .all('PROJECT', ownerId, limit);
      }
      return db
        .prepare('SELECT * FROM projects WHERE entityType = ? ORDER BY createdAt DESC LIMIT ?')
        .all('PROJECT', limit);
    },

    async getProjectById(_tableName, projectId) {
      return db.prepare('SELECT * FROM projects WHERE projectId = ?').get(projectId) || null;
    },

    // -------------------------------------------------------------------------
    // Logs & Keyset Cursor Pagination
    // -------------------------------------------------------------------------
    async putLog(_tableName, logRecord, { ttlDays = 30 } = {}) {
      const sk = `${logRecord.timestamp}#${logRecord.eventId}`;
      const expiresAt =
        typeof logRecord.expiresAt === 'number'
          ? logRecord.expiresAt
          : Math.floor(Date.now() / 1000) + ttlDays * 86400;
      const item = { ...logRecord, sk, expiresAt };

      db.prepare(`
        INSERT OR IGNORE INTO logs (
          eventId, projectId, source, service, environment, level, message,
          timestamp, traceId, requestId, containerId, agentId, incidentId,
          evidenceKey, metadataJson, sk, expiresAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        item.eventId,
        item.projectId,
        item.source,
        item.service,
        item.environment || 'development',
        item.level,
        item.message,
        item.timestamp,
        item.traceId || null,
        item.requestId || null,
        item.containerId || null,
        item.agentId || 'unknown-agent',
        item.incidentId || null,
        item.evidenceKey || null,
        JSON.stringify(item.metadata || {}),
        sk,
        expiresAt
      );

      return { item, mode: 'sqlite' };
    },

    async queryProjectLogs(_tableName, opts = {}) {
      const { items } = await this.queryProjectLogsPaginated(_tableName, opts);
      return items;
    },

    async queryProjectLogsPaginated(
      _tableName,
      { projectId, source, service, container, level, incidentId, search, from, to, limit = 50, nextToken = null } = {}
    ) {
      const conditions = ['projectId = ?'];
      const params = [projectId];

      const normalizedSource = typeof source === 'string' ? source.trim().toLowerCase() : '';
      if (normalizedSource && normalizedSource !== 'all') {
        conditions.push('LOWER(source) = ?');
        params.push(normalizedSource);
      }
      if (service) {
        conditions.push('service = ?');
        params.push(service);
      }
      const normalizedContainer = typeof container === 'string' ? container.trim().toLowerCase() : '';
      if (normalizedContainer) {
        const containerPattern = `%${escapeLikePattern(normalizedContainer)}%`;
        conditions.push(
          `(LOWER(COALESCE(containerId, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(json_extract(metadataJson, '$.containerName'), '')) LIKE ? ESCAPE '\\')`
        );
        params.push(containerPattern, containerPattern);
      }
      if (level) {
        conditions.push('LOWER(level) = ?');
        params.push(String(level).trim().toLowerCase());
      }
      if (incidentId) {
        conditions.push('incidentId = ?');
        params.push(incidentId);
      }
      const normalizedSearch = typeof search === 'string' ? search.trim().toLowerCase() : '';
      if (normalizedSearch) {
        const searchPattern = `%${escapeLikePattern(normalizedSearch)}%`;
        conditions.push(
          `(LOWER(message) LIKE ? ESCAPE '\\' OR LOWER(service) LIKE ? ESCAPE '\\' OR LOWER(source) LIKE ? ESCAPE '\\' OR LOWER(level) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(containerId, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(traceId, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(requestId, '')) LIKE ? ESCAPE '\\' OR LOWER(metadataJson) LIKE ? ESCAPE '\\')`
        );
        params.push(
          searchPattern,
          searchPattern,
          searchPattern,
          searchPattern,
          searchPattern,
          searchPattern,
          searchPattern,
          searchPattern
        );
      }
      if (from) {
        conditions.push('timestamp >= ?');
        params.push(from);
      }
      if (to) {
        conditions.push('timestamp <= ?');
        params.push(to);
      }

      if (nextToken) {
        try {
          const cursor = JSON.parse(Buffer.from(nextToken, 'base64url').toString('utf8'));
          if (cursor?.ts && cursor?.id) {
            conditions.push('(timestamp < ? OR (timestamp = ? AND eventId < ?))');
            params.push(cursor.ts, cursor.ts, cursor.id);
          }
        } catch {
          // Ignore invalid cursor
        }
      }

      const fetchLimit = limit + 1;
      params.push(fetchLimit);

      const rows = db
        .prepare(
          `SELECT * FROM logs WHERE ${conditions.join(' AND ')} ORDER BY timestamp DESC, eventId DESC LIMIT ?`
        )
        .all(...params);

      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const items = pageRows.map(mapLogRow);
      const last = items[items.length - 1];

      return {
        items,
        nextToken:
          hasMore && last
            ? Buffer.from(JSON.stringify({ ts: last.timestamp, id: last.eventId }), 'utf8').toString(
                'base64url'
              )
            : null
      };
    },

    async getProjectLogFacets(_tableName, projectId, { source = '' } = {}) {
      const sourceCountsRows = db
        .prepare('SELECT LOWER(source) AS source, COUNT(*) AS cnt FROM logs WHERE projectId = ? GROUP BY LOWER(source)')
        .all(projectId);

      const countsBySource = { all: 0, docker: 0, railway: 0, cloudwatch: 0 };
      for (const r of sourceCountsRows) {
        const cnt = Number(r.cnt || 0);
        countsBySource.all += cnt;
        if (r.source && Object.prototype.hasOwnProperty.call(countsBySource, r.source)) {
          countsBySource[r.source] = cnt;
        }
      }

      const activeSource = typeof source === 'string' ? source.trim().toLowerCase() : '';
      const hasSourceFilter = Boolean(activeSource && activeSource !== 'all');
      const scopeWhere = hasSourceFilter ? 'projectId = ? AND LOWER(source) = ?' : 'projectId = ?';
      const scopeParams = hasSourceFilter ? [projectId, activeSource] : [projectId];

      const serviceRows = db
        .prepare(
          `SELECT service AS name, LOWER(source) AS source, COUNT(*) AS cnt FROM logs WHERE ${scopeWhere} GROUP BY LOWER(source), service ORDER BY cnt DESC, service ASC LIMIT 100`
        )
        .all(...scopeParams);

      const containerRows =
        !hasSourceFilter || activeSource === 'docker'
          ? db
              .prepare(
                `SELECT containerId, json_extract(metadataJson, '$.containerName') AS containerName, service, COUNT(*) AS cnt FROM logs WHERE projectId = ? AND LOWER(source) = 'docker' GROUP BY COALESCE(json_extract(metadataJson, '$.containerName'), containerId), service ORDER BY cnt DESC LIMIT 100`
              )
              .all(projectId)
          : [];

      const deploymentRows =
        !hasSourceFilter || activeSource === 'railway'
          ? db
              .prepare(
                `SELECT json_extract(metadataJson, '$.deploymentId') AS deploymentId, service, json_extract(metadataJson, '$.projectName') AS projectName, json_extract(metadataJson, '$.deploymentStatus') AS deploymentStatus, COUNT(*) AS cnt FROM logs WHERE projectId = ? AND LOWER(source) = 'railway' GROUP BY json_extract(metadataJson, '$.deploymentId'), service ORDER BY cnt DESC LIMIT 50`
              )
              .all(projectId)
          : [];

      return {
        countsBySource,
        sources: ['docker', 'railway', 'cloudwatch'].filter((s) => countsBySource[s] > 0),
        services: serviceRows.map((r) => ({
          name: r.name,
          source: r.source,
          count: Number(r.cnt || 0)
        })),
        containers: containerRows
          .filter((r) => r.containerId || r.containerName)
          .map((r) => ({
            containerId: r.containerId || null,
            containerName: r.containerName || r.containerId,
            service: r.service || null,
            count: Number(r.cnt || 0)
          })),
        deployments: deploymentRows
          .filter((r) => r.deploymentId || r.service)
          .map((r) => ({
            deploymentId: r.deploymentId || null,
            service: r.service || null,
            projectName: r.projectName || null,
            deploymentStatus: r.deploymentStatus || null,
            count: Number(r.cnt || 0)
          }))
      };
    },

    // -------------------------------------------------------------------------
    // Incidents
    // -------------------------------------------------------------------------
    async putIncident(_tableName, incident) {
      const fingerprintKey = incident.fingerprint
        ? `${incident.projectId}#${incident.fingerprint}`
        : null;

      db.prepare(`
        INSERT INTO incidents (
          incidentId, projectId, service, environment, title, severity, status,
          fingerprint, fingerprintKey, occurrenceCount, firstSeenAt, lastSeenAt,
          relatedEventIdsJson, burstTimestampsJson, correlationJson, evidenceKey,
          aiJobStatus, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        incident.incidentId,
        incident.projectId,
        incident.service,
        incident.environment || 'development',
        incident.title,
        incident.severity,
        incident.status,
        incident.fingerprint || null,
        fingerprintKey,
        incident.occurrenceCount || 1,
        incident.firstSeenAt || incident.createdAt,
        incident.lastSeenAt || incident.updatedAt,
        JSON.stringify(incident.relatedEventIds || []),
        JSON.stringify(incident.burstTimestamps || []),
        incident.correlation ? JSON.stringify(incident.correlation) : null,
        incident.evidenceKey || null,
        incident.aiJobStatus || 'pending',
        incident.createdAt,
        incident.updatedAt
      );

      return { item: { ...incident, fingerprintKey }, mode: 'sqlite' };
    },

    async findOpenIncidentByFingerprint(_tableName, projectId, fingerprint) {
      const fingerprintKey = `${projectId}#${fingerprint}`;
      const row = db
        .prepare(
          "SELECT * FROM incidents WHERE fingerprintKey = ? AND status <> 'resolved' ORDER BY updatedAt DESC LIMIT 1"
        )
        .get(fingerprintKey);
      return mapIncidentRow(row);
    },

    async updateIncidentOccurrence(
      _tableName,
      { projectId, incidentId, severity, lastSeenAt, relatedEventIds, burstTimestamps, correlation }
    ) {
      const now = new Date().toISOString();
      const row = runInTransaction(() => {
        db.prepare(`
          UPDATE incidents
          SET occurrenceCount = occurrenceCount + 1,
              severity = COALESCE(?, severity),
              lastSeenAt = ?,
              relatedEventIdsJson = ?,
              burstTimestampsJson = ?,
              correlationJson = COALESCE(?, correlationJson),
              updatedAt = ?
          WHERE projectId = ? AND incidentId = ?
        `).run(
          severity || null,
          lastSeenAt,
          JSON.stringify(relatedEventIds || []),
          JSON.stringify(burstTimestamps || []),
          correlation ? JSON.stringify(correlation) : null,
          now,
          projectId,
          incidentId
        );
        return db
          .prepare('SELECT * FROM incidents WHERE projectId = ? AND incidentId = ?')
          .get(projectId, incidentId);
      });

      return mapIncidentRow(row);
    },

    async queryProjectIncidents(_tableName, { projectId, status, limit = 50 } = {}) {
      if (status) {
        return db
          .prepare(
            'SELECT * FROM incidents WHERE projectId = ? AND status = ? ORDER BY updatedAt DESC LIMIT ?'
          )
          .all(projectId, status, limit)
          .map(mapIncidentRow);
      }

      return db
        .prepare('SELECT * FROM incidents WHERE projectId = ? ORDER BY updatedAt DESC LIMIT ?')
        .all(projectId, limit)
        .map(mapIncidentRow);
    },

    async getProjectOverviewMetrics(_tableName, projectId, { recentWindowHours = 24 } = {}) {
      const totalIncidents = Number(
        db.prepare('SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ?').get(projectId)?.cnt || 0
      );
      const activeIncidents = Number(
        db
          .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND status IN ('open', 'investigating')")
          .get(projectId)?.cnt || 0
      );
      const analyzedIncidents = Number(
        db
          .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND status = 'analyzed'")
          .get(projectId)?.cnt || 0
      );
      const resolvedIncidents = Number(
        db
          .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND status = 'resolved'")
          .get(projectId)?.cnt || 0
      );
      const criticalIncidents = Number(
        db
          .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND severity = 'fatal'")
          .get(projectId)?.cnt || 0
      );
      const errorIncidents = Number(
        db
          .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND severity = 'error'")
          .get(projectId)?.cnt || 0
      );
      const totalLogs = Number(
        db.prepare('SELECT COUNT(*) AS cnt FROM logs WHERE projectId = ?').get(projectId)?.cnt || 0
      );
      const recentCutoff = new Date(Date.now() - recentWindowHours * 3600 * 1000).toISOString();
      const recentLogs = Number(
        db
          .prepare('SELECT COUNT(*) AS cnt FROM logs WHERE projectId = ? AND timestamp >= ?')
          .get(projectId, recentCutoff)?.cnt || 0
      );
      const totalProjects = Number(
        db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE entityType = 'PROJECT'").get()?.cnt || 0
      );
      const sourceRows = db
        .prepare('SELECT LOWER(source) AS source, COUNT(*) AS cnt FROM logs WHERE projectId = ? GROUP BY LOWER(source)')
        .all(projectId);
      const countsBySource = { docker: 0, railway: 0, cloudwatch: 0 };
      for (const row of sourceRows) {
        if (row.source && Object.prototype.hasOwnProperty.call(countsBySource, row.source)) {
          countsBySource[row.source] = Number(row.cnt || 0);
        }
      }

      return {
        projectId,
        totalIncidents,
        activeIncidents,
        analyzedIncidents,
        resolvedIncidents,
        criticalIncidents,
        errorIncidents,
        totalLogs,
        recentLogs,
        recentWindowHours,
        totalProjects,
        countsBySource
      };
    },

    async getProjectInvestigationsData(_tableName, projectId, { service = '', source = '', aiJobStatus = '', limit = 50, offset = 0 } = {}) {
      const allRows = db
        .prepare('SELECT * FROM incidents WHERE projectId = ? ORDER BY updatedAt DESC')
        .all(projectId);

      // Batch-fetch missing sources from logs in chunks (avoids N+1 queries)
      const derivedSourceByIncident = new Map();
      const eventToIncidents = new Map();
      for (const row of allRows) {
        const corr = safeJsonParse(row.correlationJson, null);
        if (!corr?.source) {
          const relIds = safeJsonParse(row.relatedEventIdsJson, []);
          if (relIds.length > 0) {
            const list = eventToIncidents.get(relIds[0]) || [];
            list.push(row.incidentId);
            eventToIncidents.set(relIds[0], list);
          }
        }
      }
      const missingEventIds = [...eventToIncidents.keys()];
      for (let i = 0; i < missingEventIds.length; i += 400) {
        const chunk = missingEventIds.slice(i, i + 400);
        const placeholders = chunk.map(() => '?').join(',');
        const logRows = db
          .prepare(`SELECT eventId, source FROM logs WHERE eventId IN (${placeholders})`)
          .all(...chunk);
        for (const lr of logRows) {
          if (lr?.source) {
            for (const incId of eventToIncidents.get(lr.eventId) || []) {
              derivedSourceByIncident.set(incId, String(lr.source).toLowerCase());
            }
          }
        }
      }

      const analyzedIds = new Set(
        db
          .prepare('SELECT DISTINCT incidentId FROM analysis_results WHERE projectId = ?')
          .all(projectId)
          .map((r) => r.incidentId)
      );

      const monitoredServicesSet = new Set();
      const enriched = allRows.map((row) => {
        const inc = mapIncidentRow(row);
        const resolvedSource = String(
          inc.correlation?.source || derivedSourceByIncident.get(inc.incidentId) || 'unknown'
        ).toLowerCase();
        const hasAnalysis = analyzedIds.has(inc.incidentId);
        let effectiveAiStatus = inc.aiJobStatus || 'pending';
        if (effectiveAiStatus === 'completed' && !hasAnalysis) {
          effectiveAiStatus = 'pending';
        } else if (
          hasAnalysis &&
          effectiveAiStatus !== 'completed' &&
          !['collecting_context', 'investigating', 'running', 'queued'].includes(effectiveAiStatus)
        ) {
          effectiveAiStatus = 'completed';
        }

        if (inc.service) monitoredServicesSet.add(inc.service);

        return {
          ...inc,
          source: resolvedSource,
          aiJobStatus: effectiveAiStatus
        };
      });

      const svcFilter = service ? String(service).trim().toLowerCase() : '';
      const srcFilter = source ? String(source).trim().toLowerCase() : '';
      const statusFilter = aiJobStatus ? String(aiJobStatus).trim().toLowerCase() : '';

      const filtered = enriched.filter((inc) => {
        if (svcFilter && String(inc.service || '').toLowerCase() !== svcFilter) return false;
        if (srcFilter && srcFilter !== 'all' && inc.source !== srcFilter) return false;
        if (statusFilter && statusFilter !== 'all' && inc.aiJobStatus !== statusFilter) return false;
        return true;
      });

      // Summary counts reflect the complete filtered dataset (not only the current page)
      const summary = {
        totalIncidents: filtered.length,
        activeIncidents: 0,
        queued: 0,
        investigating: 0,
        completed: 0,
        failed: 0,
        deadLetter: 0,
        monitoredServices: [...monitoredServicesSet]
      };

      for (const inc of filtered) {
        if (inc.status === 'open' || inc.status === 'investigating') summary.activeIncidents += 1;
        if (inc.aiJobStatus === 'completed') summary.completed += 1;
        else if (inc.aiJobStatus === 'dead_letter') {
          summary.failed += 1;
          summary.deadLetter += 1;
        } else if (inc.aiJobStatus === 'failed') summary.failed += 1;
        else if (['collecting_context', 'investigating', 'running'].includes(inc.aiJobStatus)) {
          summary.investigating += 1;
        } else summary.queued += 1;
      }

      const paged = filtered.slice(offset, offset + limit);
      const latestByIncident = new Map();
      const originByIncident = new Map();

      if (paged.length > 0) {
        const pagedIds = paged.map((i) => i.incidentId);
        const placeholders = pagedIds.map(() => '?').join(',');

        // Single batched query for latest analysis per paged incident
        const analysisRows = db
          .prepare(
            `SELECT * FROM (
               SELECT *, ROW_NUMBER() OVER (PARTITION BY incidentId ORDER BY receivedAt DESC) AS rn
               FROM analysis_results
               WHERE incidentId IN (${placeholders})
             ) WHERE rn = 1`
          )
          .all(...pagedIds);
        for (const ar of analysisRows) {
          latestByIncident.set(ar.incidentId, mapAnalysisRow(ar));
        }

        // Single batched query for latest queue job origin per paged incident
        const jobRows = db
          .prepare(
            `SELECT incidentId, payloadJson FROM (
               SELECT incidentId, payloadJson, ROW_NUMBER() OVER (PARTITION BY incidentId ORDER BY updatedAt DESC, id DESC) AS rn
               FROM local_queue_jobs
               WHERE queueType = 'ai_analysis' AND incidentId IN (${placeholders})
             ) WHERE rn = 1`
          )
          .all(...pagedIds);
        for (const jr of jobRows) {
          const payload = safeJsonParse(jr.payloadJson, {});
          if (payload?.origin) {
            originByIncident.set(jr.incidentId, payload.origin);
          }
        }
      }

      const investigations = paged.map((inc) => {
        const latest = latestByIncident.get(inc.incidentId) || null;
        return {
          ...inc,
          origin: originByIncident.get(inc.incidentId) || 'automatic',
          latestAnalysis: latest
            ? {
                analysisId: latest.analysisId,
                summary: latest.summary,
                probableRootCause: latest.probableRootCause,
                model: latest.model,
                provider: latest.provider,
                generatedAt: latest.generatedAt,
                correlationId: latest.correlationId ?? null
              }
            : null
        };
      });

      return {
        projectId,
        summary,
        investigations,
        count: investigations.length,
        total: filtered.length,
        offset,
        limit,
        hasMore: offset + investigations.length < filtered.length
      };
    },

    reconcileAiStatuses() {
      const now = new Date().toISOString();
      return runInTransaction(() => {
        const completedSync = db
          .prepare(
            `UPDATE incidents
             SET aiJobStatus = 'completed',
                 status = CASE WHEN status = 'resolved' THEN 'resolved' ELSE 'analyzed' END,
                 updatedAt = ?
             WHERE aiJobStatus NOT IN ('completed', 'queued', 'collecting_context', 'investigating', 'running')
               AND EXISTS (SELECT 1 FROM analysis_results a WHERE a.incidentId = incidents.incidentId)
               AND COALESCE(
                 (SELECT q.status FROM local_queue_jobs q
                  WHERE q.queueType = 'ai_analysis' AND q.incidentId = incidents.incidentId
                  ORDER BY q.updatedAt DESC, q.id DESC LIMIT 1),
                 'completed'
               ) = 'completed'`
          )
          .run(now);

        const missingReset = db
          .prepare(
            `UPDATE incidents
             SET aiJobStatus = 'pending',
                 status = CASE WHEN status = 'analyzed' THEN 'open' ELSE status END,
                 updatedAt = ?
             WHERE aiJobStatus = 'completed'
               AND NOT EXISTS (SELECT 1 FROM analysis_results a WHERE a.incidentId = incidents.incidentId)`
          )
          .run(now);

        const dlqSync = db
          .prepare(
            `UPDATE incidents
             SET aiJobStatus = 'dead_letter',
                 updatedAt = ?
             WHERE aiJobStatus IN ('pending', 'queued', 'investigating', 'failed')
               AND NOT EXISTS (SELECT 1 FROM analysis_results a WHERE a.incidentId = incidents.incidentId)
               AND (
                 SELECT q.status FROM local_queue_jobs q
                 WHERE q.queueType = 'ai_analysis' AND q.incidentId = incidents.incidentId
                 ORDER BY q.updatedAt DESC, q.id DESC LIMIT 1
               ) = 'dead_letter'`
          )
          .run(now);

        return {
          syncedCompleted: Number(completedSync.changes || 0),
          resetMissingAnalysis: Number(missingReset.changes || 0),
          syncedDeadLetter: Number(dlqSync.changes || 0)
        };
      });
    },

    async getIncidentById(_tableName, incidentId) {
      const row = db.prepare('SELECT * FROM incidents WHERE incidentId = ?').get(incidentId);
      return mapIncidentRow(row);
    },

    // -------------------------------------------------------------------------
    // AI Analysis Results (Transactional Idempotent Persist + Incident Status)
    // -------------------------------------------------------------------------
    async putAnalysisResultIdempotent(_tableName, resultRecord) {
      const existing = db
        .prepare('SELECT * FROM analysis_results WHERE incidentId = ? AND analysisId = ?')
        .get(resultRecord.incidentId, resultRecord.analysisId);

      if (existing) {
        return {
          saved: false,
          duplicate: true,
          item: mapAnalysisRow(existing),
          mode: 'sqlite'
        };
      }

      db.prepare(`
        INSERT INTO analysis_results (
          incidentId, analysisId, projectId, summary, probableRootCauseJson,
          evidenceJson, suggestedFixesJson, relatedServicesJson, limitationsJson,
          hypothesesJson, model, provider, generatedAt, receivedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        resultRecord.incidentId,
        resultRecord.analysisId,
        resultRecord.projectId,
        resultRecord.summary,
        JSON.stringify(resultRecord.probableRootCause || null),
        JSON.stringify(resultRecord.evidence || []),
        JSON.stringify(resultRecord.suggestedFixes || []),
        JSON.stringify(resultRecord.relatedServices || []),
        JSON.stringify(resultRecord.limitations || []),
        JSON.stringify(resultRecord.hypotheses || []),
        resultRecord.model || 'unknown',
        resultRecord.provider || 'ollama',
        resultRecord.generatedAt,
        resultRecord.receivedAt
      );

      return { saved: true, duplicate: false, item: resultRecord, mode: 'sqlite' };
    },

    async updateIncidentAnalysisStatus(
      _tableName,
      { projectId, incidentId, aiJobStatus, analysisId = null, model = null }
    ) {
      const now = new Date().toISOString();
      let nextStatus = 'open';
      if (aiJobStatus === 'completed') {
        nextStatus = 'analyzed';
      } else if (aiJobStatus === 'collecting_context' || aiJobStatus === 'investigating' || aiJobStatus === 'running') {
        nextStatus = 'investigating';
      }
      const analyzedAt = aiJobStatus === 'completed' ? now : null;

      db.prepare(`
        UPDATE incidents
        SET status = CASE WHEN status = 'resolved' THEN 'resolved' ELSE ? END,
            aiJobStatus = ?,
            latestAnalysisId = COALESCE(?, latestAnalysisId),
            aiModel = COALESCE(?, aiModel),
            analyzedAt = COALESCE(?, analyzedAt),
            updatedAt = ?
        WHERE projectId = ? AND incidentId = ?
      `).run(nextStatus, aiJobStatus, analysisId, model, analyzedAt, now, projectId, incidentId);

      return mapIncidentRow(
        db.prepare('SELECT * FROM incidents WHERE projectId = ? AND incidentId = ?').get(projectId, incidentId)
      );
    },

    async getAnalysisResultsByIncidentId(_tableName, incidentId) {
      const rows = db
        .prepare('SELECT * FROM analysis_results WHERE incidentId = ? ORDER BY receivedAt DESC')
        .all(incidentId);
      return rows.map(mapAnalysisRow);
    },

    // -------------------------------------------------------------------------
    // Durable Local Queue Jobs (Log Ingestion & AI Jobs)
    // -------------------------------------------------------------------------
    enqueueLocalJob(queueType, payload, options = {}) {
      const now = new Date().toISOString();
      const jobId = options.jobId || payload?.jobId || null;
      const incidentId = options.incidentId || payload?.incident?.incidentId || payload?.incidentId || null;
      const projectId = options.projectId || payload?.incident?.projectId || payload?.projectId || null;
      const correlationId = options.correlationId || payload?.correlationId || null;
      const requestId = options.requestId || payload?.requestId || null;
      const maxAttempts = Number(options.maxAttempts || 3);

      const res = db
        .prepare(
          `INSERT INTO local_queue_jobs (
            queueType, payloadJson, status, attempts, maxAttempts, leaseExpiresAt,
            nextRetryAt, jobId, incidentId, projectId, correlationId, requestId, createdAt, updatedAt
          ) VALUES (?, ?, 'pending', 0, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          queueType,
          JSON.stringify(payload),
          maxAttempts,
          jobId,
          incidentId,
          projectId,
          correlationId,
          requestId,
          now,
          now
        );
      return Number(res.lastInsertRowid);
    },

    enqueueDurableAiJob(payload, options = {}) {
      const now = new Date().toISOString();
      const jobId = options.jobId || payload?.jobId || crypto.randomUUID();
      const incidentId = options.incidentId || payload?.incident?.incidentId || payload?.incidentId || null;
      const projectId = options.projectId || payload?.incident?.projectId || payload?.projectId || null;
      const correlationId = options.correlationId || payload?.correlationId || null;
      const requestId = options.requestId || payload?.requestId || null;
      const maxAttempts = Number(options.maxAttempts || 3);

      return runInTransaction(() => {
        const existing = db
          .prepare('SELECT * FROM local_queue_jobs WHERE queueType = ? AND jobId = ?')
          .get('ai_analysis', jobId);
        if (existing) {
          return {
            id: existing.id,
            jobId: existing.jobId,
            duplicate: true,
            status: existing.status
          };
        }

        const res = db
          .prepare(
            `INSERT INTO local_queue_jobs (
              queueType, payloadJson, status, attempts, maxAttempts, leaseExpiresAt,
              nextRetryAt, jobId, incidentId, projectId, correlationId, requestId, createdAt, updatedAt
            ) VALUES ('ai_analysis', ?, 'pending', 0, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            JSON.stringify({ ...payload, jobId, correlationId, ...(requestId ? { requestId } : {}) }),
            maxAttempts,
            jobId,
            incidentId,
            projectId,
            correlationId,
            requestId,
            now,
            now
          );

        return {
          id: Number(res.lastInsertRowid),
          jobId,
          duplicate: false,
          status: 'pending'
        };
      });
    },

    enqueueDurableLogBatch(payload, options = {}) {
      const now = new Date().toISOString();
      const events = Array.isArray(payload?.events) ? payload.events : [];
      const source = payload?.source || events[0]?.source || 'unknown';
      const projectId = options.projectId || payload?.projectId || events[0]?.projectId || null;
      const correlationId = options.correlationId || payload?.correlationId || null;
      const maxAttempts = Number(options.maxAttempts || 3);

      // Deterministic jobId when batch has eventIds so identical retries are idempotent
      const eventIdsKey = events
        .map((e) => e?.eventId)
        .filter(Boolean)
        .sort()
        .join(',');
      const jobId =
        options.jobId ||
        payload?.jobId ||
        (eventIdsKey
          ? `log-${crypto.createHash('sha256').update(`${source}:${projectId || ''}:${eventIdsKey}`).digest('hex').slice(0, 24)}`
          : `log-${crypto.randomUUID()}`);

      return runInTransaction(() => {
        const existing = db
          .prepare('SELECT * FROM local_queue_jobs WHERE queueType = ? AND jobId = ?')
          .get('log_ingestion', jobId);
        if (existing) {
          return {
            id: existing.id,
            jobId: existing.jobId,
            duplicate: true,
            status: existing.status
          };
        }

        const storedPayload = {
          ...payload,
          jobId,
          source,
          ...(projectId ? { projectId } : {}),
          ...(correlationId ? { correlationId } : {})
        };

        const res = db
          .prepare(
            `INSERT INTO local_queue_jobs (
              queueType, payloadJson, status, attempts, maxAttempts, leaseExpiresAt,
              nextRetryAt, jobId, incidentId, projectId, correlationId, requestId, createdAt, updatedAt
            ) VALUES ('log_ingestion', ?, 'pending', 0, ?, NULL, NULL, ?, NULL, ?, ?, NULL, ?, ?)`
          )
          .run(
            JSON.stringify(storedPayload),
            maxAttempts,
            jobId,
            projectId,
            correlationId,
            now,
            now
          );

        return {
          id: Number(res.lastInsertRowid),
          jobId,
          duplicate: false,
          status: 'pending'
        };
      });
    },

    recoverExpiredLeases(queueType, { forceAllProcessing = false, maxAttempts } = {}) {
      const nowIso = new Date().toISOString();
      return runInTransaction(() => {
        const whereClause = forceAllProcessing
          ? "queueType = ? AND status = 'processing'"
          : "queueType = ? AND status = 'processing' AND (leaseExpiresAt IS NULL OR leaseExpiresAt <= ?)";
        const params = forceAllProcessing ? [queueType] : [queueType, nowIso];
        const stuck = db.prepare(`SELECT id, jobId, incidentId, correlationId, attempts, maxAttempts FROM local_queue_jobs WHERE ${whereClause}`).all(...params);

        let requeued = 0;
        let deadLettered = 0;
        const recoveredJobs = [];

        for (const job of stuck) {
          const limit = maxAttempts !== undefined ? Number(maxAttempts) : Number(job.maxAttempts || 3);
          if (job.attempts >= limit) {
            db.prepare(
              "UPDATE local_queue_jobs SET status = 'dead_letter', leaseExpiresAt = NULL, nextRetryAt = NULL, lastError = COALESCE(lastError, 'Lease expired after max attempts'), updatedAt = ? WHERE id = ?"
            ).run(nowIso, job.id);
            deadLettered += 1;
            recoveredJobs.push({ id: job.id, jobId: job.jobId, incidentId: job.incidentId, correlationId: job.correlationId, outcome: 'dead_letter' });
          } else {
            db.prepare(
              "UPDATE local_queue_jobs SET status = 'pending', leaseExpiresAt = NULL, nextRetryAt = NULL, updatedAt = ? WHERE id = ?"
            ).run(nowIso, job.id);
            requeued += 1;
            recoveredJobs.push({ id: job.id, jobId: job.jobId, incidentId: job.incidentId, correlationId: job.correlationId, outcome: 'requeued' });
          }
        }
        return { requeued, deadLettered, recoveredJobs };
      });
    },

    claimPendingLocalJobs(queueType, limit = 10, { leaseMs = 60000, maxAttempts = 3 } = {}) {
      this.recoverExpiredLeases(queueType, { forceAllProcessing: false, maxAttempts });

      return runInTransaction(() => {
        const nowIso = new Date().toISOString();
        const rows = db
          .prepare(
            `SELECT * FROM local_queue_jobs
             WHERE queueType = ? AND status = 'pending'
               AND (nextRetryAt IS NULL OR nextRetryAt <= ?)
             ORDER BY id ASC LIMIT ?`
          )
          .all(queueType, nowIso, limit);

        const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
        const claimed = [];
        for (const row of rows) {
          const upd = db
            .prepare(
              `UPDATE local_queue_jobs
               SET status = 'processing', attempts = attempts + 1, leaseExpiresAt = ?, nextRetryAt = NULL, updatedAt = ?
               WHERE id = ? AND status = 'pending'`
            )
            .run(leaseExpiresAt, nowIso, row.id);

          if (upd.changes === 1) {
            claimed.push({
              id: row.id,
              jobId: row.jobId || null,
              incidentId: row.incidentId || null,
              projectId: row.projectId || null,
              correlationId: row.correlationId || null,
              requestId: row.requestId || null,
              queueType: row.queueType,
              payload: safeJsonParse(row.payloadJson, {}),
              attempts: row.attempts + 1,
              maxAttempts: Number(row.maxAttempts || maxAttempts),
              leaseExpiresAt
            });
          }
        }

        return claimed;
      });
    },

    extendLocalJobLease(rowId, leaseMs = 60000) {
      const nowIso = new Date().toISOString();
      const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
      const res = db
        .prepare(
          "UPDATE local_queue_jobs SET leaseExpiresAt = ?, updatedAt = ? WHERE id = ? AND status = 'processing'"
        )
        .run(leaseExpiresAt, nowIso, rowId);
      return { extended: res.changes === 1, leaseExpiresAt };
    },

    completeLocalJob(rowId) {
      db.prepare(
        "UPDATE local_queue_jobs SET status = 'completed', leaseExpiresAt = NULL, nextRetryAt = NULL, updatedAt = ? WHERE id = ?"
      ).run(new Date().toISOString(), rowId);
    },

    failLocalJob(rowId, errorMessage, maxAttempts = 3) {
      const row = db.prepare('SELECT attempts, maxAttempts FROM local_queue_jobs WHERE id = ?').get(rowId);
      const limit = Number(row?.maxAttempts || maxAttempts);
      const nextStatus = row && row.attempts >= limit ? 'dead_letter' : 'pending';
      db.prepare(
        'UPDATE local_queue_jobs SET status = ?, leaseExpiresAt = NULL, lastError = ?, updatedAt = ? WHERE id = ?'
      ).run(nextStatus, sanitizeErrorMessage(errorMessage), new Date().toISOString(), rowId);
    },

    retryOrDeadLetterLocalJob(
      rowId,
      errorMessage,
      { retryable = true, maxAttempts = 3, baseDelayMs = 1000, maxDelayMs = 30000, jitterMs = 250 } = {}
    ) {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const safeErr = sanitizeErrorMessage(errorMessage);

      return runInTransaction(() => {
        const row = db
          .prepare('SELECT attempts, maxAttempts FROM local_queue_jobs WHERE id = ?')
          .get(rowId);
        if (!row) return { status: 'missing', nextRetryAt: null };

        const limit = Number(row.maxAttempts || maxAttempts);
        const exhausted = !retryable || row.attempts >= limit;
        if (exhausted) {
          db.prepare(
            "UPDATE local_queue_jobs SET status = 'dead_letter', leaseExpiresAt = NULL, nextRetryAt = NULL, lastError = ?, updatedAt = ? WHERE id = ?"
          ).run(safeErr, nowIso, rowId);
          return { status: 'dead_letter', attempts: row.attempts, maxAttempts: limit, nextRetryAt: null };
        }

        const backoff = Math.min(baseDelayMs * 2 ** Math.max(row.attempts - 1, 0), maxDelayMs);
        const jitter = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
        const nextRetryAt = new Date(nowMs + backoff + jitter).toISOString();

        db.prepare(
          "UPDATE local_queue_jobs SET status = 'pending', leaseExpiresAt = NULL, nextRetryAt = ?, lastError = ?, updatedAt = ? WHERE id = ?"
        ).run(nextRetryAt, safeErr, nowIso, rowId);

        return { status: 'pending', attempts: row.attempts, maxAttempts: limit, nextRetryAt, delayMs: backoff + jitter };
      });
    },

    getLocalQueueJob(rowId) {
      const row = db.prepare('SELECT * FROM local_queue_jobs WHERE id = ?').get(rowId);
      if (!row) return null;
      return { ...row, payload: safeJsonParse(row.payloadJson, {}) };
    },

    getLocalQueueJobByJobId(queueType, jobId) {
      const row = db
        .prepare('SELECT * FROM local_queue_jobs WHERE queueType = ? AND jobId = ?')
        .get(queueType, jobId);
      if (!row) return null;
      return { ...row, payload: safeJsonParse(row.payloadJson, {}) };
    },

    getLocalQueueHealth(queueType) {
      const counts = { pending: 0, processing: 0, completed: 0, dead_letter: 0 };
      const rows = db
        .prepare('SELECT status, COUNT(*) as cnt FROM local_queue_jobs WHERE queueType = ? GROUP BY status')
        .all(queueType);
      for (const r of rows) {
        counts[r.status] = Number(r.cnt);
      }
      const nowIso = new Date().toISOString();
      const expired = db
        .prepare(
          "SELECT COUNT(*) as cnt FROM local_queue_jobs WHERE queueType = ? AND status = 'processing' AND (leaseExpiresAt IS NULL OR leaseExpiresAt <= ?)"
        )
        .get(queueType, nowIso);
      return {
        queueType,
        ...counts,
        expiredLeases: Number(expired?.cnt || 0)
      };
    },

    runRetentionCleanup({ nowEpochSec = Math.floor(Date.now() / 1000) } = {}) {
      return runInTransaction(() => {
        const peRes = db
          .prepare('DELETE FROM processed_events WHERE expiresAt <= ?')
          .run(nowEpochSec);

        // Protect logs referenced by active incidents or ongoing AI investigations
        const activeIncidents = db
          .prepare(
            "SELECT relatedEventIdsJson, evidenceKey FROM incidents WHERE status <> 'resolved' OR aiJobStatus IN ('pending', 'queued', 'running')"
          )
          .all();

        const protectedEventIds = new Set();
        const protectedEvidenceKeys = new Set();
        for (const inc of activeIncidents) {
          for (const eid of safeJsonParse(inc.relatedEventIdsJson, [])) {
            protectedEventIds.add(eid);
          }
          if (inc.evidenceKey) {
            protectedEvidenceKeys.add(inc.evidenceKey);
          }
        }

        const expiredLogs = db
          .prepare('SELECT eventId FROM logs WHERE expiresAt IS NOT NULL AND expiresAt <= ?')
          .all(nowEpochSec);

        let deletedLogs = 0;
        const delStmt = db.prepare('DELETE FROM logs WHERE eventId = ?');
        for (const row of expiredLogs) {
          if (protectedEventIds.has(row.eventId)) continue;
          delStmt.run(row.eventId);
          deletedLogs += 1;
        }

        return {
          deletedProcessedEvents: Number(peRes.changes || 0),
          deletedLogs,
          protectedEventIdsCount: protectedEventIds.size,
          protectedEvidenceKeys: [...protectedEvidenceKeys]
        };
      });
    }
  };
}
