# Bug Time Machine — Troubleshooting Guide (Windows PowerShell)

## 1. Docker Engine Connection Failure
**Symptom**: `ENOENT //./pipe/docker_engine` or `500 Internal Server Error` from `dockerDesktopLinuxEngine`.
**Diagnose**:
```powershell
docker version
docker info
```
**Fix**: Ensure Docker Desktop is running and switched to the **Linux Engine** (WSL2). If `dockerConnector.js` cannot connect, the agent logs a warning and continues running other connectors while scheduling automatic reconnects.

## 2. Railway Authentication Failure (`HTTP 401` / `403`)
**Symptom**: `Railway authentication failed: HTTP 401`.
**Diagnose**: Verify `agent/.env` contains a valid `RAILWAY_API_TOKEN`, `RAILWAY_PROJECT_ID`, and `RAILWAY_SERVICE_ID` (never print token values). Confirm you are running `npm run dev:agent` (which passes `--env-file-if-exists=.env`).

## 3. Railway Rate Limiting (`HTTP 429`)
**Symptom**: `Railway rate limit exceeded (HTTP 429)`.
**Fix**: `RailwayConnector` automatically honors `Retry-After` and retries with backoff. If persistent, increase `RAILWAY_POLL_INTERVAL_MS` in `agent/.env` (e.g. `15000`).

## 4. Missing Environment Variables
**Symptom**: `Missing Railway configuration: ...` or `FATAL: Missing required production configuration: ...`.
**Fix**: Check [environment-variables.md](environment-variables.md) and ensure variables are in the matching workspace `.env` (`backend/.env`, `agent/.env`, `ai-worker/.env`, `client/.env`).

## 5. Backend Connection Refused (`ECONNREFUSED 127.0.0.1:4000`)
**Diagnose**:
```powershell
Invoke-RestMethod -Uri "http://localhost:4000/v1/health" -Method Get
```
**Fix**: Start the backend with `npm run dev:backend` before starting the agent or opening the dashboard.

## 6. Ollama Unavailable (`127.0.0.1:11434`)
**Diagnose**:
```powershell
Invoke-RestMethod -Uri "http://localhost:11434/api/tags" -Method Get
```
**Fix**: Start Ollama with `ollama serve`. Backend health and log ingestion continue working normally even when Ollama is offline.

## 7. Model Not Found (`qwen2.5-coder:3b`)
**Diagnose**:
```powershell
ollama list
```
**Fix**: Run `ollama pull qwen2.5-coder:3b`.

## 8. Port Already Allocated (`EADDRINUSE :4000` or `:5173`)
**Diagnose**:
```powershell
Get-NetTCPConnection -LocalPort 4000,5173 -ErrorAction SilentlyContinue | Select-Object LocalPort, OwningProcess
```
**Fix**: Stop the conflicting process or change `PORT` in `backend/.env` (and update `VITE_API_BASE_URL` in `client/.env`).

## 9. Duplicate Logs or Repeated Incidents
**Fix**:
- Log deduplication uses `eventId` in `ProcessedEventsTable` (or in-memory `processedEvents` locally).
- Railway avoids re-ingesting old logs via `RAILWAY_CHECKPOINT_FILE`.
- Repeated identical errors are grouped by normalized fingerprint into one incident with an incrementing `occurrenceCount`.

## 10. AI Investigation Validation Failure (`ValidationError`)
**Symptom**: `AI analysis response requires a non-empty summary` or `unknown eventIds`.
**Fix**: Small local models (`qwen2.5-coder:3b`) occasionally emit incomplete JSON or cite invalid `eventId`s. `responseValidator.js` rejects malformed output rather than persisting bad data; in SQS mode, the message is retried automatically. Locally, keep `CONTEXT_MAX_LOGS` bounded (e.g. `10`–`30`).

## 11. Windows Application Control Blocks Rollup (`ERR_DLOPEN_FAILED`)
**Fix**: Root `package.json` already pins `rollup` to `npm:@rollup/wasm-node@^4.71.1`. If `npm run build:client` ever hits native Rollup errors after a clean install, re-run `npm install`.
