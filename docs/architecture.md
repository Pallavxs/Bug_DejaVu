# Bug Time Machine (BTM) — System Architecture

## 1. End-to-End Data Flow

```mermaid
flowchart TD
    DC["Docker Containers (stdout / stderr)"] --> AG["BTM Agent (agent/src/index.js)"]
    RW["Railway Deployments (GraphQL v2)"] --> AG
    AG -->|"Log Normalizer + Secret Redactor"| BT["Batch Transport (POST /v1/ingest/logs)"]
    AG -->|"Periodic Heartbeat"| HB["Heartbeat Endpoint (POST /v1/ingest/heartbeat)"]
    BT --> BE["Backend API (localServer.js / API Gateway + Lambda)"]
    HB --> BE
    BE -->|"202 Accepted -> Async Queue"| LP["Log Processor (logProcessor.js)"]
    LP -->|"Idempotency + Storage"| DB["DynamoDB / Local Memory Store + S3"]
    LP -->|"Fingerprint + Burst + Correlation"| ID["Incident Detection & Deduplication"]
    ID -->|"New Incident Job"| AIQ["IncidentAnalysisQueue (SQS / Local Queue)"]
    AIQ --> AW["AI Worker (ai-worker/src/index.js)"]
    AW -->|"Bounded Context + Untrusted-Log Prompt"| OL["Local Ollama (qwen2.5-coder:3b)"]
    OL -->|"Validated JSON + eventId Check"| AW
    AW -->|"X-Worker-Key Auth"| AR["POST /v1/internal/incidents/:id/analysis-results"]
    AR --> DB
    DB -->|"REST Polling (4-10s)"| UI["React + Redux Toolkit Dashboard (client/)"]
```

## 2. Step-by-Step Pipeline

1. **Collection (`agent/`)**:
   - `DockerConnector` connects to the local Docker named pipe (`//./pipe/docker_engine` on Windows) or Unix socket (`/var/run/docker.sock`), discovers running containers, demultiplexes 8-byte Docker stream headers into `stdout`/`stderr`, and watches container lifecycle events.
   - `RailwayConnector` polls Railway's GraphQL API v2 (`deploymentLogs`), maps severity levels, tracks a timestamp `checkpoint`, and deduplicates entries.
2. **Normalization & Redaction (`agent/`)**:
   - `redactor.js` strips Bearer tokens, AWS keys (`AKIA...`/`ASIA...`), embedded DB passwords, and `key=value` secrets **before** logs leave the agent.
   - `logNormalizer.js` normalizes events into `@btm/shared`'s `UnifiedLogEvent` contract (UTC ISO-8601 timestamp, UUID `eventId`, payload size limits).
3. **Ingestion (`backend/`)**:
   - `POST /v1/ingest/logs` authenticates the agent (`X-Agent-Key`), validates the batch, and enqueues it asynchronously, returning `202 Accepted` immediately without waiting for AI inference.
   - `POST /v1/ingest/heartbeat` records agent status, active `connectors`, `connectorHealth`, and `lastCollectionAt`.
4. **Processing, Incident Detection & Correlation (`backend/`)**:
   - `logProcessor.js` claims each `eventId` idempotently, stores logs, computes normalized error fingerprints, deduplicates repeated errors into a single incident (incrementing `occurrenceCount` and escalating severity on bursts), correlates related events (`traceId`, `requestId`, `service`, `deploymentId`, time window), and writes evidence bundles.
5. **AI Investigation (`ai-worker/`)**:
   - `contextRetriever.js` gathers bounded context (`maxLogs`, `windowMinutes`) without unrestricted scans.
   - `incidentPromptBuilder.js` treats all log text as untrusted data and instructs `qwen2.5-coder:3b` to separate confirmed facts from hypotheses.
   - `responseValidator.js` rejects non-JSON output or hallucinated `eventId` references, then submits via `POST /v1/internal/incidents/:incidentId/analysis-results` (`X-Worker-Key`).
6. **Dashboard (`client/`)**:
   - React + Redux Toolkit polls backend endpoints (`GET /v1/health`, `/v1/projects`, `/v1/projects/:id/logs`, `/v1/projects/:id/incidents`, `/v1/incidents/:id/analysis-results`, `/v1/projects/:id/agents`) with visibility-aware `usePolling`.

## 3. Local Development vs Planned AWS Architecture

| Component | Local Development (`USE_LOCAL_MEMORY_FALLBACK=true`) | Planned AWS SAM Architecture (`infrastructure/template.yaml`) |
| --- | --- | --- |
| **HTTP API** | `backend/src/localServer.js` (`node:http` on `:4000`) | API Gateway HTTP API + Cognito JWT Authorizer |
| **Compute** | In-process handlers + `setImmediate` async processor | 9 AWS Lambda functions (`nodejs20.x`, `arm64`) |
| **Queues** | In-memory arrays (`memoryLogQueue`, `memoryAiQueue`) | Amazon SQS (`LogIngestionQueue`, `IncidentAnalysisQueue` + DLQs) |
| **Database** | In-memory `Map`/array state (`createDynamoMemoryState`) | 6 Amazon DynamoDB tables with GSIs & TTL |
| **Evidence Storage** | In-memory `Map` (`s3Repository.memoryObjects`) | Amazon S3 `EvidenceBucket` (AES256, 90d lifecycle) |
| **Auth Secrets** | `BTM_AGENT_API_KEY` / `BTM_WORKER_API_KEY` env vars | AWS Secrets Manager (`AgentApiKeySecret`, `WorkerApiKeySecret`) |
| **Status** | **Verified locally** | **Not deployed / Not live-verified** |
