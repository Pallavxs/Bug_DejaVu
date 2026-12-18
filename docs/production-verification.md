# Bug Time Machine — Production End-to-End Verification Guide

## Local vs Cloud Architecture Distinction

- **Cloud AWS Stack (`infrastructure/template.yaml`)**: Runs API Gateway, Lambda (`IngestLogsFunction`, `LogProcessorFunction`, query handlers, `AnalysisResultsFunction`), SQS (`LogIngestionQueue`, `IncidentAnalysisQueue` + DLQs), DynamoDB, S3, Cognito, and Secrets Manager.
- **AI Worker (`ai-worker/`)**: Runs independently where Ollama (`qwen2.5-coder:3b`) or a cloud LLM endpoint is reachable. A cloud Lambda **cannot** reach Ollama running on a developer's laptop unless exposed via a secure tunnel or hosted on a dedicated inference instance.

## Verification Checklist (Live AWS)

1. **Stack & Health**: `GET $ApiBase/v1/health` returns `200 OK` with `sqsLogQueue: "configured"`, `dynamoHeartbeats: "configured"`, `s3EvidenceBucket: "configured"`.
2. **Unauthorized Access Blocked**:
   - `GET $ApiBase/v1/projects` without Cognito JWT returns `401`.
   - `POST $ApiBase/v1/ingest/logs` without `X-Agent-Key` returns `401`.
   - `POST $ApiBase/v1/internal/incidents/:id/analysis-results` with `X-Agent-Key` (instead of `X-Worker-Key`) returns `401`.
   - User B querying User A's project logs/incidents/analysis returns `403 Forbidden`.
3. **Log Ingestion & Persistence**:
   - Agent sends redacted logs to `POST $ApiBase/v1/ingest/logs` (`202`).
   - `LogProcessorFunction` consumes from `LogIngestionQueue`, stores logs in `LogsTable`, and writes evidence to `EvidenceBucket` (S3).
   - Duplicate `eventId`s are ignored by `ProcessedEventsTable`.
4. **Incident Deduplication & DLQ**:
   - Repeated identical errors increment `occurrenceCount` on a single incident.
   - Malformed SQS records trigger `batchItemFailures` and land in `LogIngestionDLQ` after 3 retries, firing `LogIngestionDLQAlarm`.
5. **AI Investigation & Dashboard**:
   - `ai-worker` consumes `IncidentAnalysisQueue`, validates `eventId` evidence references, and submits to `POST $ApiBase/v1/internal/incidents/:id/analysis-results`.
   - React dashboard displays real AWS-backed logs, incidents, and AI analysis.
