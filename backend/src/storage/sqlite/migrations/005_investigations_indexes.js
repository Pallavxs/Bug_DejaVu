export const migration005InvestigationsIndexes = {
  version: 5,
  name: '005_investigations_indexes',
  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_analysis_incident_received
        ON analysis_results (incidentId, receivedAt DESC);

      CREATE INDEX IF NOT EXISTS idx_local_queue_incident_latest
        ON local_queue_jobs (queueType, incidentId, updatedAt DESC, id DESC)
        WHERE incidentId IS NOT NULL;
    `);
  }
};
