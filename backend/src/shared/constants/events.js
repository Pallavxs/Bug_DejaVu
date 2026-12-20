export const EVENT_LIMITS = Object.freeze({
  MAX_MESSAGE_BYTES: 16 * 1024, // 16 KB per log message
  MAX_METADATA_BYTES: 8 * 1024, // 8 KB per metadata object
  MAX_EVENT_BYTES: 32 * 1024, // 32 KB per event
  MAX_BATCH_SIZE: 100 // Max events per ingestion request
});

export const INCIDENT_STATUSES = Object.freeze({
  OPEN: 'open',
  INVESTIGATING: 'investigating',
  ANALYZED: 'analyzed',
  RESOLVED: 'resolved'
});

export const AI_JOB_STATUSES = Object.freeze({
  PENDING: 'pending',
  COLLECTING_CONTEXT: 'collecting_context',
  QUEUED: 'queued',
  INVESTIGATING: 'investigating',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  DEAD_LETTER: 'dead_letter'
});

export const API_ENDPOINTS = Object.freeze({
  HEALTH: '/v1/health',
  INGEST_LOGS: '/v1/ingest/logs',
  INGEST_HEARTBEAT: '/v1/ingest/heartbeat',
  PROJECTS: '/v1/projects',
  PROJECT_LOGS: '/v1/projects/:projectId/logs',
  PROJECT_LOGS_STREAM: '/v1/projects/:projectId/logs/stream',
  PROJECT_INCIDENTS: '/v1/projects/:projectId/incidents',
  INCIDENT_DETAIL: '/v1/incidents/:incidentId',
  INCIDENT_ANALYZE: '/v1/incidents/:incidentId/analyze',
  INCIDENT_RESOLVE: '/v1/incidents/:incidentId/resolve',
  INTERNAL_INCIDENT_ANALYSIS_RESULTS: '/v1/internal/incidents/:incidentId/analysis-results'
});
