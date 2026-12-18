export const migration001Initial = {
  version: 1,
  name: '001_initial',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        projectId TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        environment TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        ownerId TEXT NOT NULL DEFAULT 'local-dev-user',
        entityType TEXT NOT NULL DEFAULT 'PROJECT',
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_projects_entity_created
        ON projects (entityType, createdAt DESC);

      CREATE TABLE IF NOT EXISTS logs (
        eventId TEXT PRIMARY KEY,
        projectId TEXT NOT NULL,
        source TEXT NOT NULL,
        service TEXT NOT NULL,
        environment TEXT NOT NULL,
        level TEXT NOT NULL,
        message TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        traceId TEXT,
        requestId TEXT,
        containerId TEXT,
        agentId TEXT NOT NULL,
        incidentId TEXT,
        evidenceKey TEXT,
        metadataJson TEXT NOT NULL DEFAULT '{}',
        sk TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_logs_project_ts
        ON logs (projectId, timestamp DESC, eventId DESC);
      CREATE INDEX IF NOT EXISTS idx_logs_service_ts
        ON logs (projectId, service, timestamp DESC, eventId DESC);
      CREATE INDEX IF NOT EXISTS idx_logs_incident_ts
        ON logs (incidentId, timestamp DESC, eventId DESC);

      CREATE TABLE IF NOT EXISTS processed_events (
        eventId TEXT PRIMARY KEY,
        processedAt TEXT NOT NULL,
        expiresAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_processed_events_expires
        ON processed_events (expiresAt);

      CREATE TABLE IF NOT EXISTS incidents (
        incidentId TEXT PRIMARY KEY,
        projectId TEXT NOT NULL,
        service TEXT NOT NULL,
        environment TEXT NOT NULL,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        fingerprint TEXT,
        fingerprintKey TEXT,
        occurrenceCount INTEGER NOT NULL DEFAULT 1,
        firstSeenAt TEXT NOT NULL,
        lastSeenAt TEXT NOT NULL,
        relatedEventIdsJson TEXT NOT NULL DEFAULT '[]',
        burstTimestampsJson TEXT NOT NULL DEFAULT '[]',
        correlationJson TEXT,
        evidenceKey TEXT,
        aiJobStatus TEXT NOT NULL DEFAULT 'pending',
        latestAnalysisId TEXT,
        aiModel TEXT,
        analyzedAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incidents_project_updated
        ON incidents (projectId, updatedAt DESC);
      CREATE INDEX IF NOT EXISTS idx_incidents_fingerprint
        ON incidents (fingerprintKey, status, updatedAt DESC);

      CREATE TABLE IF NOT EXISTS heartbeats (
        projectId TEXT NOT NULL,
        agentId TEXT NOT NULL,
        status TEXT NOT NULL,
        connectorsJson TEXT NOT NULL DEFAULT '[]',
        connectorHealthJson TEXT NOT NULL DEFAULT '{}',
        lastCollectionAt TEXT,
        version TEXT NOT NULL DEFAULT '0.1.0',
        hostname TEXT,
        timestamp TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (projectId, agentId)
      );

      CREATE TABLE IF NOT EXISTS analysis_results (
        incidentId TEXT NOT NULL,
        analysisId TEXT NOT NULL,
        projectId TEXT NOT NULL,
        summary TEXT NOT NULL,
        probableRootCauseJson TEXT NOT NULL,
        evidenceJson TEXT NOT NULL,
        suggestedFixesJson TEXT NOT NULL,
        relatedServicesJson TEXT NOT NULL,
        limitationsJson TEXT NOT NULL,
        hypothesesJson TEXT NOT NULL,
        model TEXT NOT NULL,
        provider TEXT NOT NULL,
        generatedAt TEXT NOT NULL,
        receivedAt TEXT NOT NULL,
        PRIMARY KEY (incidentId, analysisId),
        FOREIGN KEY (incidentId) REFERENCES incidents(incidentId) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS local_queue_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        queueType TEXT NOT NULL,
        payloadJson TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        lastError TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_local_queue_status
        ON local_queue_jobs (queueType, status, id ASC);
    `);
  }
};
