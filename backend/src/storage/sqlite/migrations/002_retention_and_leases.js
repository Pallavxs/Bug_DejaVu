export const migration002RetentionAndLeases = {
  version: 2,
  name: '002_retention_and_leases',
  up(db) {
    db.exec(`
      ALTER TABLE logs ADD COLUMN expiresAt INTEGER;
      CREATE INDEX IF NOT EXISTS idx_logs_expires ON logs (expiresAt);

      ALTER TABLE local_queue_jobs ADD COLUMN leaseExpiresAt TEXT;
      CREATE INDEX IF NOT EXISTS idx_local_queue_lease
        ON local_queue_jobs (queueType, status, leaseExpiresAt);
    `);
  }
};

