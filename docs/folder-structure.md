# Bug Time Machine — Folder & File Structure

## Top-Level Directories

| Folder | Responsibility |
| --- | --- |
| `client/` | React + Vite + Redux Toolkit + Tailwind CSS observability dashboard. |
| `backend/` | Node.js ESM API handlers, services, incident processor, and AWS SDK v3 repositories. |
| `agent/` | Standalone log collector for Docker containers and Railway deployments (plus CloudWatch stub). |
| `ai-worker/` | Incident investigation worker that builds bounded prompts and queries local Ollama (`qwen2.5-coder:3b`). |
| `shared/` | Canonical schemas, constants, and typed `AppError` classes shared across workspaces. |
| `infrastructure/` | AWS SAM (`template.yaml`, `samconfig.toml`) definitions (planned; deployment paused). |
| `scripts/` | Local E2E verification scripts and Lambda bundle staging script. |
| `docs/` | Technical architecture, setup, environment variable, and troubleshooting guides. |

---

## Detailed Breakdown

### `shared/` (`@btm/shared`)
- `src/constants/` — `sources.js` (`docker`, `railway`, `cloudwatch`), `severity.js`, `events.js` (payload limits, statuses, `/v1/*` routes).
- `src/errors/AppError.js` — `AppError`, `ValidationError`, `AuthenticationError`, `NotFoundError`, `PayloadTooLargeError`, `ExternalServiceError`.
- `src/schemas/` — `logEventSchema.js` (`normalizeLogEvent`, `validateLogBatch`), `incidentSchema.js`, `aiAnalysisSchema.js`, `heartbeatSchema.js`.
- `tests/schemas.test.js` — schema & size-limit tests.

### `backend/` (`@btm/backend`)
- `src/localServer.js` — local `node:http` server wrapping Lambda handlers with in-memory async log processing.
- `src/config/` — `env.js` (`loadBackendConfig`, `validateProductionConfig`), `secrets.js` (cached Secrets Manager loader).
- `src/handlers/` — Lambda entry points (`healthHandler.js`, `ingestLogsHandler.js`, `ingestHeartbeatHandler.js`, `sqsLogProcessorHandler.js`, `projectsHandler.js`, `queryLogsHandler.js`, `queryIncidentsHandler.js`, `queryAgentsHandler.js`, `analysisResultsHandler.js`, `placeholderHandlers.js`).
- `src/middleware/` — `agentAuth.js` (`X-Agent-Key`), `workerAuth.js` (`X-Worker-Key`), `userAuth.js` (Cognito JWT & project ownership), `errorHandler.js`.
- `src/validators/ingestValidator.js` — JSON body parsing and batch/heartbeat validation.
- `src/services/` — `healthService.js`, `ingestService.js`, `projectService.js`, `queryService.js`, `analysisResultService.js`, `incidentDetector.js` (fingerprinting & burst escalation), `incidentCorrelator.js`.
- `src/processors/logProcessor.js` — idempotent SQS batch processor with partial batch failure reporting.
- `src/queues/` — `logQueuePublisher.js`, `aiJobPublisher.js`.
- `src/repositories/` — `dynamoRepository.js`, `s3Repository.js`, `sqsRepository.js` (AWS SDK v3 + local memory fallbacks).
- `src/utils/` — `logger.js` (JSON logger), `auditLogger.js`.
- `tests/` — 7 test files covering health, ingestion, processor, queries, analysis results, concurrency/DLQ, and security.

### `agent/` (`@btm/agent`)
- `src/index.js` — orchestrates connectors, normalizer, transport, heartbeat, and `SIGINT`/`SIGTERM` shutdown.
- `src/config/env.js` — loads Docker, Railway, batching, and backend target settings.
- `src/connectors/baseConnector.js` — abstract connector interface (`connect`, `start`, `stop`, `getStatus`).
- `src/connectors/docker/dockerConnector.js` — Dockerode connector with 8-byte stream demuxing, lifecycle event watching, label sanitization, and reconnect backoff.
- `src/connectors/railway/railwayConnector.js` — Railway GraphQL v2 connector with `429` handling, backoff, checkpoints, and deduplication.
- `src/connectors/cloudwatch/cloudwatchConnector.js` — interface stub for future AWS CloudWatch integration.
- `src/redaction/redactor.js` — strips Bearer tokens, AWS keys, DB passwords, and `key=value` secrets.
- `src/normalizer/logNormalizer.js` — infers severity and normalizes events via `@btm/shared`.
- `src/transport/batchTransport.js` — bounded buffer (`maxBufferSize`) with retry + exponential backoff + jitter.
- `src/heartbeat/heartbeatReporter.js` — periodic heartbeat with per-connector `connectorHealth` and `lastCollectionAt`.
- `tests/` — `redactorAndNormalizer.test.js`, `dockerConnector.test.js`, `railwayConnector.test.js`, `multiConnector.test.js`.

### `ai-worker/` (`@btm/ai-worker`)
- `src/index.js` — worker initialization and `processAnalysisJob` pipeline.
- `src/providers/` — `baseProvider.js` (abstract interface), `ollamaProvider.js` (Ollama HTTP client for `qwen2.5-coder:3b` with timeouts & retries).
- `src/context/contextRetriever.js` — bounded retrieval of logs, stack traces, trace/request IDs, deployments, and incident history.
- `src/prompts/incidentPromptBuilder.js` — untrusted-log prompt builder requiring `eventId` citations.
- `src/analysis/responseValidator.js` — validates JSON output and rejects hallucinated `eventId`s.
- `src/queue/sqsJobConsumer.js` — SQS consumer with concurrent duplicate prevention and partial batch failures.
- `src/transport/backendClient.js` — submits results using `X-Worker-Key`.
- `tests/aiWorker.test.js` — 7 unit/integration tests with mocked Ollama/SQS/backend.

### `client/` (`@btm/client`)
- `src/App.jsx` & `src/constants/routes.js` — React Router routes for all 8 views + `/incidents/:incidentId`.
- `src/store/index.js` — Redux Toolkit store (`health`, `projects`, `logs`, `incidents`, `investigations`, `agents`).
- `src/services/` — `apiClient.js` (timeout + error normalization) and resource services (`health.service.js`, `project.service.js`, `log.service.js`, `incident.service.js`, `analysis.service.js`, `agent.service.js`). *(Note: `healthService.js`, `useHealthCheck.js`, `HealthStatusPage.jsx`, `ProjectsPlaceholderPage.jsx`, and `IncidentsPlaceholderPage.jsx` are Phase 1 starter files superseded by the Phase 4 pages.)*
- `src/layouts/AppLayout.jsx` — light-mode sidebar, project selector, search bar, and refresh header.
- `src/hooks/usePolling.js` — visibility-aware REST polling hook without overlapping requests.
- `src/features/` — `dashboard/OverviewPage.jsx`, `projects/ProjectsPage.jsx`, `sources/SourcesPage.jsx`, `logs/LiveLogsPage.jsx`, `incidents/IncidentsPage.jsx`, `incidents/IncidentDetailPage.jsx`, `investigations/InvestigationsPage.jsx`, `investigations/AnalysisResultPanel.jsx`, `agents/AgentMonitorPage.jsx`, `settings/SettingsPage.jsx`.
- `tests/` — `jsxLoader.js` (esbuild + JSDOM) and `dashboard.test.jsx`.

### `scripts/` & `infrastructure/`
- `scripts/e2e-local-verify.mjs` — automated local backend + redaction + real Ollama E2E check.
- `scripts/verify-docker-e2e.mjs` — live `btm-log-test` Docker → Agent → Backend → Ollama E2E check.
- `scripts/verify-local-combined.mjs` — combined Docker + Railway + Ollama local verification.
- `scripts/stage-lambda.mjs` — stages `backend/` + `shared/` into `infrastructure/.build/backend/` for SAM.
- `infrastructure/template.yaml` & `infrastructure/samconfig.toml` — AWS SAM template (deployment paused).
