# Bug Time Machine — Environment Variable Reference

## 1. Where Each `.env` File Belongs

| File | Loaded By | Required Locally? | Commit to Git? |
| --- | --- | --- | --- |
| `.env` (root) | Reference only (not auto-loaded by npm scripts; `--env-file-if-exists` is used in `scripts/verify-local-combined.mjs` for `agent/.env`) | No | **No** |
| `backend/.env` | `backend/package.json` (`node --env-file-if-exists=.env src/localServer.js`) | Optional (defaults work for local memory mode) | **No** |
| `agent/.env` | `agent/package.json` (`node --env-file-if-exists=.env src/index.js`) | Optional for Docker; **Required** for Railway | **No** |
| `ai-worker/.env` | `ai-worker/package.json` (`node --env-file-if-exists=.env src/index.js`) | Optional (defaults to `localhost:11434` & `qwen2.5-coder:3b`) | **No** |
| `client/.env` | Vite (`import.meta.env.VITE_*`) | Optional (defaults to `http://localhost:4000`) | **No** |

*(All `.env` files are ignored by `.gitignore`; only `.env.example` templates are committed.)*

---

## 2. Root Reference Configuration (`.env.example`)
The root `.env.example` documents shared baseline variables (`NODE_ENV`, `AWS_REGION`, `BTM_AGENT_API_KEY`, `BTM_WORKER_API_KEY`, `RAILWAY_*`), though each workspace reads its own `<workspace>/.env`.

---

## 3. Backend Configuration (`backend/.env`)

| Variable | Used by | Required? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | `backend/src/config/env.js` | Optional | `development` | Runtime mode (`production`/`prod` enforces strict AWS checks) | `development` |
| `PORT` | `backend/src/config/env.js` | Optional | `4000` | HTTP port for `localServer.js` | `4000` |
| `SERVICE_NAME` | `backend/src/config/env.js` | Optional | `btm-backend` | Service name in structured JSON logs and `/v1/health` | `btm-backend` |
| `LOG_LEVEL` | `backend/src/config/env.js`, `utils/logger.js` | Optional | `info` | Minimum log level (`debug`, `info`, `warn`, `error`) | `info` |
| `USE_LOCAL_MEMORY_FALLBACK` | `backend/src/config/env.js`, `localServer.js` | Optional | `false` (`true` in `localServer.js`) | Uses in-memory DynamoDB/SQS/S3 adapters locally; forbidden in production | `true` |
| `ENABLE_LOCAL_ASYNC_PIPELINE` | `backend/src/localServer.js` | Optional | `true` (any value != `'false'`) | Triggers `logProcessor` asynchronously after `POST /v1/ingest/logs` in local mode | `true` |
| `BTM_AGENT_API_KEY` | `backend/src/config/env.js`, `localServer.js` | Local: Optional (`local-dev-agent-key`) / Prod: via Secrets Manager | `''` | Shared secret for `X-Agent-Key` / `Bearer` agent authentication | `local-dev-agent-key` |
| `BTM_WORKER_API_KEY` | `backend/src/config/env.js`, `localServer.js` | Local: Optional (`local-dev-worker-key`) / Prod: via Secrets Manager | `''` | Shared secret for `X-Worker-Key` internal analysis-results auth | `local-dev-worker-key` |
| `REQUIRE_USER_AUTH` | `backend/src/config/env.js` | Optional (`true` in prod) | `false` | Enforces Cognito JWT claims and project ownership checks | `false` |
| `CORS_ALLOW_ORIGIN` | `backend/src/config/env.js`, `shared/httpResponse.js` | Optional (Required in prod) | `*` (dev), `''` (prod) | Allowed `Access-Control-Allow-Origin` header value | `http://localhost:5173` |
| `LOG_TTL_DAYS` | `backend/src/config/env.js` | Optional | `30` | DynamoDB `expiresAt` TTL days for `LogsTable` items | `30` |
| `INCIDENT_BURST_THRESHOLD` | `backend/src/config/env.js` | Optional | `3` | Error count within burst window to escalate severity to `fatal` | `3` |
| `INCIDENT_BURST_WINDOW_MS` | `backend/src/config/env.js` | Optional | `60000` | Sliding burst & correlation window in milliseconds | `60000` |
| `S3_EVIDENCE_THRESHOLD_BYTES` | `backend/src/config/env.js` | Optional | `4096` | Payload byte size above which raw logs are offloaded to S3 | `4096` |
| `OLLAMA_ENABLED` | `backend/src/config/env.js` | Optional | `false` | Enables optional `/api/tags` probe inside `GET /v1/health` | `false` |
| `OLLAMA_BASE_URL` | `backend/src/config/env.js` | Optional | `http://localhost:11434` | Ollama URL probed when `OLLAMA_ENABLED=true` | `http://localhost:11434` |

---

## 4. Agent Configuration (`agent/.env`)

| Variable | Used by | Required? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | `agent/src/config/env.js` | Optional | `development` | Agent runtime environment | `development` |
| `LOG_LEVEL` | `agent/src/config/env.js` | Optional | `info` | Agent structured log level | `info` |
| `BTM_AGENT_ID` | `agent/src/config/env.js` | Optional | `agent-<hostname>` | Unique identifier for this agent instance | `agent-local-1` |
| `BTM_PROJECT_ID` | `agent/src/config/env.js` | Optional | `default-project` | Target BTM project ID for ingested logs and heartbeats | `default-project` |
| `BTM_ENVIRONMENT` | `agent/src/config/env.js` | Optional | `development` | Environment tag attached to normalized log events | `development` |
| `BTM_BACKEND_URL` | `agent/src/config/env.js` | Optional | `http://localhost:4000` | Backend API base URL | `http://localhost:4000` |
| `BTM_AGENT_API_KEY` | `agent/src/config/env.js` | Required for backend auth | `''` | API key sent in `X-Agent-Key` header | `local-dev-agent-key` |
| `BTM_BATCH_SIZE` | `agent/src/config/env.js` | Optional | `25` | Max events per `POST /v1/ingest/logs` batch | `25` |
| `BTM_MAX_BUFFER_SIZE` | `agent/src/config/env.js` | Optional | `500` | Max queued events before oldest is dropped (backpressure) | `500` |
| `BTM_FLUSH_INTERVAL_MS` | `agent/src/config/env.js` | Optional | `5000` | Interval to flush buffered log batches | `5000` |
| `BTM_HEARTBEAT_INTERVAL_MS` | `agent/src/config/env.js` | Optional | `30000` | Interval to send `POST /v1/ingest/heartbeat` | `30000` |
| `ENABLE_CLOUDWATCH_CONNECTOR` | `agent/src/config/env.js` | Optional | `false` | Enables CloudWatch stub connector (not implemented) | `false` |

---

## 5. Docker Connector (`agent/.env`)

| Variable | Used by | Required? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `ENABLE_DOCKER_CONNECTOR` | `agent/src/config/env.js` | Optional | `true` (unless `'false'`) | Enables local Docker container log collection | `true` |
| `DOCKER_SOCKET_PATH` | `agent/src/config/env.js` | Optional | `//./pipe/docker_engine` (Win) / `/var/run/docker.sock` (Unix) | Local Docker socket/pipe path (`http://` is rejected) | `//./pipe/docker_engine` |
| `DOCKER_POLL_INTERVAL_MS` | `agent/src/config/env.js` | Optional | `15000` | Fallback container discovery interval in ms | `15000` |
| `DOCKER_RECONNECT_INTERVAL_MS` | `agent/src/config/env.js` | Optional | `3000` | Initial backoff delay when reconnecting to Docker daemon | `3000` |

---

## 6. Railway Connector (`agent/.env`)

| Variable | Used by | Required? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `ENABLE_RAILWAY_CONNECTOR` | `agent/src/config/env.js` | Optional | `false` | Enables Railway GraphQL v2 log polling | `true` |
| `RAILWAY_API_TOKEN` | `agent/src/config/env.js` | Required if Railway enabled | `''` | Railway Account/Project Bearer token | `your_railway_api_token` |
| `RAILWAY_PROJECT_ID` | `agent/src/config/env.js` | Required if Railway enabled | `''` | Railway Project UUID | `00000000-0000-0000-0000-000000000000` |
| `RAILWAY_SERVICE_ID` | `agent/src/config/env.js` | Required if Railway enabled | `''` | Railway Service UUID | `11111111-1111-1111-1111-111111111111` |
| `RAILWAY_ENVIRONMENT_ID` | `agent/src/config/env.js` | Optional | `''` | Railway Environment UUID (filters deployments) | `22222222-2222-2222-2222-222222222222` |
| `RAILWAY_SERVICE_NAME` | `agent/src/config/env.js` | Optional | `railway-service` | Service name attached to normalized BTM log events | `billing-api` |
| `RAILWAY_POLL_INTERVAL_MS` | `agent/src/config/env.js` | Optional | `5000` | Interval between Railway `deploymentLogs` polls | `5000` |
| `RAILWAY_CHECKPOINT_FILE` | `agent/src/config/env.js` | Optional | `''` | Local JSON file path to persist `lastTimestamp` across restarts | `./.railway-checkpoint.json` |

---

## 7. AI Worker / Ollama (`ai-worker/.env`)

| Variable | Used by | Required? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | `ai-worker/src/config/env.js` | Optional | `development` | Worker runtime environment | `development` |
| `LOG_LEVEL` | `ai-worker/src/config/env.js` | Optional | `info` | Worker structured log level | `info` |
| `BTM_WORKER_ID` | `ai-worker/src/config/env.js` | Optional | `ai-worker-<hostname>` | Worker instance identifier | `ai-worker-local-1` |
| `AI_PROVIDER` | `ai-worker/src/config/env.js` | Optional | `ollama` | AI provider implementation (`ollama`) | `ollama` |
| `OLLAMA_BASE_URL` | `ai-worker/src/config/env.js` | Optional | `http://localhost:11434` | Local Ollama HTTP server URL | `http://localhost:11434` |
| `OLLAMA_MODEL` | `ai-worker/src/config/env.js` | Optional | `qwen2.5-coder:3b` | Ollama model tag used for analysis | `qwen2.5-coder:3b` |
| `AI_CONNECT_TIMEOUT_MS` | `ai-worker/src/config/env.js` | Optional | `5000` | Timeout for Ollama `/api/tags` health check | `5000` |
| `AI_REQUEST_TIMEOUT_MS` | `ai-worker/src/config/env.js` | Optional | `30000` | Timeout for Ollama `/api/generate` inference | `30000` |
| `AI_MAX_RETRIES` | `ai-worker/src/config/env.js` | Optional | `2` | Bounded retry count on transient 5xx/network errors | `2` |
| `CONTEXT_MAX_LOGS` | `ai-worker/src/config/env.js` | Optional | `30` | Max bounded logs retrieved per investigation | `30` |
| `CONTEXT_WINDOW_MINUTES` | `ai-worker/src/config/env.js` | Optional | `30` | Lookback window in minutes for earlier service logs | `30` |
| `AWS_REGION` | `ai-worker/src/config/env.js` | Optional | `us-east-1` | AWS region for SQS `IncidentAnalysisQueue` | `us-east-1` |
| `SQS_AI_QUEUE_URL` | `ai-worker/src/config/env.js` | Required only for AWS SQS polling | `''` | SQS URL for `IncidentAnalysisQueue` | `''` |
| `POLL_INTERVAL_MS` | `ai-worker/src/config/env.js` | Optional | `5000` | SQS poll interval in ms | `5000` |
| `BTM_BACKEND_URL` | `ai-worker/src/config/env.js` | Optional | `http://localhost:4000` | Backend API base URL for context & result submission | `http://localhost:4000` |
| `BTM_WORKER_API_KEY` | `ai-worker/src/config/env.js` | Required for result submission | `''` | Internal worker key sent in `X-Worker-Key` header | `local-dev-worker-key` |

---

## 8. Client Configuration (`client/.env`)

| Variable | Used by | Required? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `VITE_API_BASE_URL` | `client/src/constants/api.js` | Optional | `http://localhost:4000` | Backend API base URL used by `apiClient.js` | `http://localhost:4000` |

---

## 9. AWS Infrastructure Variables (Lambda Runtime / SAM — Planned, Not Live-Verified)

| Variable | Used by | Required in Prod? | Default | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `AWS_REGION` | `backend/src/config/env.js` | Yes | `us-east-1` | AWS region for SDK v3 clients | `us-east-1` |
| `AWS_LAMBDA_FUNCTION_NAME` | `backend/src/config/env.js`, `ingestService.js`, `logProcessor.js` | Set by AWS Lambda | `undefined` | Indicates Lambda execution environment | `btm-dev-LogProcessorFunction` |
| `SQS_LOG_QUEUE_URL` | `backend/src/config/env.js` | Yes (`IngestLogsFunction`) | `''` | SQS URL for `LogIngestionQueue` | `https://sqs.us-east-1.amazonaws.com/...` |
| `SQS_AI_QUEUE_URL` | `backend/src/config/env.js` | Yes (`LogProcessorFunction`) | `''` | SQS URL for `IncidentAnalysisQueue` | `https://sqs.us-east-1.amazonaws.com/...` |
| `DYNAMO_PROJECTS_TABLE` | `backend/src/config/env.js` | Yes | `''` | DynamoDB `ProjectsTable` name | `btm-projects-dev` |
| `DYNAMO_LOGS_TABLE` | `backend/src/config/env.js` | Yes | `''` | DynamoDB `LogsTable` name | `btm-logs-dev` |
| `DYNAMO_PROCESSED_EVENTS_TABLE` | `backend/src/config/env.js` | Yes | `''` | DynamoDB `ProcessedEventsTable` name | `btm-processed-events-dev` |
| `DYNAMO_INCIDENTS_TABLE` | `backend/src/config/env.js` | Yes | `''` | DynamoDB `IncidentsTable` name | `btm-incidents-dev` |
| `DYNAMO_HEARTBEATS_TABLE` | `backend/src/config/env.js` | Yes | `''` | DynamoDB `AgentHeartbeatsTable` name | `btm-heartbeats-dev` |
| `DYNAMO_ANALYSIS_RESULTS_TABLE` | `backend/src/config/env.js` | Yes | `''` | DynamoDB `AnalysisResultsTable` name | `btm-analysis-results-dev` |
| `S3_EVIDENCE_BUCKET` | `backend/src/config/env.js` | Yes | `''` | S3 bucket for incident evidence bundles | `btm-evidence-dev-123456789012` |
| `AGENT_API_KEY_SECRET_ARN` | `backend/src/config/env.js` | Yes (in AWS) | `''` | Secrets Manager ARN for agent API key | `arn:aws:secretsmanager:...` |
| `WORKER_API_KEY_SECRET_ARN` | `backend/src/config/env.js` | Yes (in AWS) | `''` | Secrets Manager ARN for worker API key | `arn:aws:secretsmanager:...` |

---

## 10. Configuration Audit Notes

- `ENABLE_LOCAL_ASYNC_PIPELINE` is read in `backend/src/localServer.js` (defaulting to enabled when unset) and is not currently listed in `backend/.env.example`.
- `backend/src/localServer.js` forces local defaults for `BTM_AGENT_API_KEY` (`local-dev-agent-key`), `BTM_WORKER_API_KEY` (`local-dev-worker-key`), and `USE_LOCAL_MEMORY_FALLBACK` (`true`) when omitted, allowing zero-config local startup.
- `client/.env` must **never** contain `BTM_AGENT_API_KEY`, `BTM_WORKER_API_KEY`, or `RAILWAY_API_TOKEN` because Vite exposes all `VITE_*` variables to the browser.
