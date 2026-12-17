# Bug Time Machine — API Contracts (`/v1`)

## Implemented in Foundation Phase

### `GET /v1/health`
- **Auth**: Public
- **Response `200 OK`**:
```json
{
  "status": "ok",
  "service": "btm-backend",
  "environment": "development",
  "timestamp": "2026-12-17T17:00:00.000Z",
  "subsystems": {
    "sqsLogQueue": "local-fallback",
    "dynamoHeartbeats": "local-fallback",
    "s3EvidenceBucket": "local-fallback",
    "ollama": { "configured": false, "status": "disabled" }
  }
}
```

### `POST /v1/ingest/logs`
- **Auth**: `X-Agent-Key: <key>` or `Authorization: Bearer <key>`
- **Request**: `{ "events": [UnifiedLogEvent] }` (max 100 events, 16 KB message, 32 KB event)
- **Response `202 Accepted`**: `{ "accepted": 1, "messageId": "...", "mode": "sqs|memory-fallback", "status": "queued" }`

### `POST /v1/ingest/heartbeat`
- **Auth**: `X-Agent-Key: <key>` or `Authorization: Bearer <key>`
- **Request**: `{ "agentId": "...", "projectId": "...", "status": "healthy", "connectors": ["docker"] }`
- **Response `200 OK`**: `{ "status": "recorded", "agentId": "...", "projectId": "...", "timestamp": "..." }`

### `GET /v1/projects` & `POST /v1/projects`
- List projects (`Query` via `ByEntityType` GSI) or register a new project (`{ "name": "...", "environment": "development" }`).

### `GET /v1/projects/:projectId/logs`
- Query project logs chronologically with optional `service`, `from`, `to`, and `limit` query parameters.

### `GET /v1/projects/:projectId/incidents`
- Query project incidents with optional `status` and `limit` query parameters.

### `GET /v1/incidents/:incidentId`
- Retrieve a single incident record by ID (via `ByIncidentId` GSI).

## Planned Endpoints (Contract Placeholders in `placeholderHandlers.js`)
- `POST /v1/incidents/:incidentId/analyze`
- `POST /v1/incidents/:incidentId/resolve`
