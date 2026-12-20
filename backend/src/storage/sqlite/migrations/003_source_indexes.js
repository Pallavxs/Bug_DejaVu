export const migration003SourceIndexes = {
  version: 3,
  name: '003_source_indexes',
  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_logs_project_source_ts
        ON logs (projectId, source, timestamp DESC, eventId DESC);
      CREATE INDEX IF NOT EXISTS idx_logs_project_level_ts
        ON logs (projectId, level, timestamp DESC, eventId DESC);
    `);
  }
};
