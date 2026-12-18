# Bug Time Machine — Railway Log Integration Setup

## 1. Obtaining Railway Credentials & IDs

1. **Generate an API Token (`RAILWAY_API_TOKEN`)**:
   - Open Railway Dashboard → **Account Settings → Tokens** (or **Project Settings → Tokens** for a project-scoped token).
   - Click **Create Token**, copy it once, and store it only in `agent/.env`.
2. **Find `RAILWAY_PROJECT_ID`, `RAILWAY_SERVICE_ID`, and `RAILWAY_ENVIRONMENT_ID`**:
   - Open your project in the Railway Dashboard and press `Cmd/Ctrl + K` → **Copy Project ID** / **Copy Service ID** / **Copy Environment ID**, or inspect the URL:
     `https://railway.com/project/<RAILWAY_PROJECT_ID>/service/<RAILWAY_SERVICE_ID>?environmentId=<RAILWAY_ENVIRONMENT_ID>`
   - Alternatively, using Railway CLI:
     ```powershell
     npm install -g @railway/cli
     railway login
     railway status
     ```

## 2. Configure `agent/.env`

Never commit `agent/.env`, never log `RAILWAY_API_TOKEN`, and never place it in `client/.env`:

```env
ENABLE_RAILWAY_CONNECTOR=true
RAILWAY_API_TOKEN=your_railway_api_token
RAILWAY_PROJECT_ID=your_project_uuid
RAILWAY_SERVICE_ID=your_service_uuid
RAILWAY_ENVIRONMENT_ID=your_environment_uuid
RAILWAY_SERVICE_NAME=railway-api
RAILWAY_POLL_INTERVAL_MS=5000
RAILWAY_CHECKPOINT_FILE=./.railway-checkpoint.json
```

## 3. How `RailwayConnector` Works (`agent/src/connectors/railway/railwayConnector.js`)

1. **Authentication & Verification (`connect()`)**: Sends `Authorization: Bearer <RAILWAY_API_TOKEN>` to `https://backboard.railway.com/graphql/v2` with `project(id: $projectId)`. Missing variables fail immediately with a diagnostic naming the missing keys (without printing any token).
2. **Deployment & Log Retrieval (`pollLogs()`)**:
   - Queries `deployments(first: 1, input: { projectId, serviceId, environmentId })` to find the active `deploymentId`.
   - Queries `deploymentLogs(deploymentId: $deploymentId, limit: 100)` for `timestamp`, `message`, and `severity`.
3. **Incremental Collection, Checkpoints & Deduplication**:
   - Skips entries with `timestamp <= this.checkpoint`.
   - Tracks a bounded `seenKeys` set (`2000` entries) keyed by `${deploymentId}:${ts}:${message}`.
   - Persists `lastTimestamp` to `RAILWAY_CHECKPOINT_FILE` so restarts resume cleanly.
4. **Error & Rate-Limit Handling**:
   - **HTTP `401` / `403`**: Fails fast without retrying (`retryable = false`).
   - **HTTP `429`**: Honors the `Retry-After` header (minimum `500ms`) and retries up to `maxRetries` (`3`).
   - **HTTP `5xx` / Network Errors**: Retries with exponential backoff + jitter.

## 4. Verify Railway Connectivity

```powershell
# Start agent (reads agent/.env automatically)
npm run dev:agent

# Or run combined Docker + Railway + Ollama verification
node --env-file-if-exists=agent/.env scripts/verify-local-combined.mjs
```
