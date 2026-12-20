export const migration004AiDurableQueue = {
  version: 4,
  name: '004_ai_durable_queue',
  up(db) {
    db.exec(`
      ALTER TABLE local_queue_jobs ADD COLUMN jobId TEXT;
      ALTER TABLE local_queue_jobs ADD COLUMN incidentId TEXT;
      ALTER TABLE local_queue_jobs ADD COLUMN projectId TEXT;
      ALTER TABLE local_queue_jobs ADD COLUMN correlationId TEXT;
      ALTER TABLE local_queue_jobs ADD COLUMN requestId TEXT;
      ALTER TABLE local_queue_jobs ADD COLUMN maxAttempts INTEGER NOT NULL DEFAULT 3;
      ALTER TABLE local_queue_jobs ADD COLUMN nextRetryAt TEXT;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_local_queue_job_id
        ON local_queue_jobs (queueType, jobId)
        WHERE jobId IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_local_queue_retry
        ON local_queue_jobs (queueType, status, nextRetryAt, id ASC);
    `);
  }
};
