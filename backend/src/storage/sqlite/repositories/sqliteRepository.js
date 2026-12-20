function escapeLikePattern(value) {
  return String(value || '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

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

    async updateIncidentAnalysisStatus(_tableName, { projectId, incidentId, aiJobStatus, analysisId, model }) {
      const now = new Date().toISOString();
      const nextStatus = aiJobStatus === 'completed' ? 'analyzed' : 'open';

      db.prepare(`
        UPDATE incidents
        SET status = ?, aiJobStatus = ?, latestAnalysisId = ?, aiModel = ?, analyzedAt = ?, updatedAt = ?
        WHERE projectId = ? AND incidentId = ?
      `).run(nextStatus, aiJobStatus, analysisId, model, now, now, projectId, incidentId);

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
    enqueueLocalJob(queueType, payload) {
      const now = new Date().toISOString();
      const res = db
        .prepare(
          'INSERT INTO local_queue_jobs (queueType, payloadJson, status, attempts, leaseExpiresAt, createdAt, updatedAt) VALUES (?, ?, ?, 0, NULL, ?, ?)'
        )
        .run(queueType, JSON.stringify(payload), 'pending', now, now);
      return Number(res.lastInsertRowid);
    },

    recoverExpiredLeases(queueType, { forceAllProcessing = false, maxAttempts = 3 } = {}) {
      const nowIso = new Date().toISOString();
      return runInTransaction(() => {
        const whereClause = forceAllProcessing
          ? "queueType = ? AND status = 'processing'"
          : "queueType = ? AND status = 'processing' AND (leaseExpiresAt IS NULL OR leaseExpiresAt <= ?)";
        const params = forceAllProcessing ? [queueType] : [queueType, nowIso];
        const stuck = db.prepare(`SELECT id, attempts FROM local_queue_jobs WHERE ${whereClause}`).all(...params);

        let requeued = 0;
        let deadLettered = 0;
        for (const job of stuck) {
          if (job.attempts >= maxAttempts) {
            db.prepare(
              "UPDATE local_queue_jobs SET status = 'dead_letter', leaseExpiresAt = NULL, lastError = COALESCE(lastError, 'Lease expired after max attempts'), updatedAt = ? WHERE id = ?"
            ).run(nowIso, job.id);
            deadLettered += 1;
          } else {
            db.prepare(
              "UPDATE local_queue_jobs SET status = 'pending', leaseExpiresAt = NULL, updatedAt = ? WHERE id = ?"
            ).run(nowIso, job.id);
            requeued += 1;
          }
        }
        return { requeued, deadLettered };
      });
    },

    claimPendingLocalJobs(queueType, limit = 10, { leaseMs = 60000, maxAttempts = 3 } = {}) {
      this.recoverExpiredLeases(queueType, { forceAllProcessing: false, maxAttempts });

      return runInTransaction(() => {
        const rows = db
          .prepare(
            "SELECT * FROM local_queue_jobs WHERE queueType = ? AND status = 'pending' ORDER BY id ASC LIMIT ?"
          )
          .all(queueType, limit);

        const nowIso = new Date().toISOString();
        const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
        for (const row of rows) {
          db.prepare(
            "UPDATE local_queue_jobs SET status = 'processing', attempts = attempts + 1, leaseExpiresAt = ?, updatedAt = ? WHERE id = ?"
          ).run(leaseExpiresAt, nowIso, row.id);
        }

        return rows.map((r) => ({
          id: r.id,
          queueType: r.queueType,
          payload: safeJsonParse(r.payloadJson, {}),
          attempts: r.attempts + 1,
          leaseExpiresAt
        }));
      });
    },

    completeLocalJob(jobId) {
      db.prepare(
        "UPDATE local_queue_jobs SET status = 'completed', leaseExpiresAt = NULL, updatedAt = ? WHERE id = ?"
      ).run(new Date().toISOString(), jobId);
    },

    failLocalJob(jobId, errorMessage, maxAttempts = 3) {
      const row = db.prepare('SELECT attempts FROM local_queue_jobs WHERE id = ?').get(jobId);
      const nextStatus = row && row.attempts >= maxAttempts ? 'dead_letter' : 'pending';
      db.prepare(
        'UPDATE local_queue_jobs SET status = ?, leaseExpiresAt = NULL, lastError = ?, updatedAt = ? WHERE id = ?'
      ).run(nextStatus, errorMessage, new Date().toISOString(), jobId);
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
