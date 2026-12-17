# Bug Time Machine (BTM) — Architecture Overview

## 1. Monorepo Modules & Responsibilities

| Module | Stack | Responsibility |
| --- | --- | --- |
| `shared/` | Node.js ESM | Canonical schemas (log event, incident, heartbeat, AI analysis), constants, and typed `AppError` hierarchy. |
| `backend/` | Node.js ESM, AWS Lambda, SDK v3 | API Gateway handlers (`handler -> service -> repository`), agent auth, async SQS log ingestion, DynamoDB & S3 adapters. |
| `client/` | React, Vite, Redux Toolkit, Tailwind CSS | Feature-based UI shell, API client, Redux store, and System & Agent Health view. |
| `agent/` | Node.js ESM, Dockerode | Independent log collector with pluggable connectors (`docker`, `railway`, `cloudwatch`), secret redaction, normalization, batch transport, and heartbeats. |
| `ai-worker/` | Node.js ESM, Ollama (`qwen2.5-coder:3b`), SQS | Asynchronous incident investigation worker using a swappable AI provider abstraction. |
| `infrastructure/` | AWS SAM / CloudFormation | Infrastructure-as-code for HTTP API, Lambdas, SQS + DLQs, DynamoDB tables, S3 evidence bucket, and least-privilege IAM. |

## 2. Data Flow (Foundation Phase)

1. **Collection (`agent/`)**: Connectors stream logs locally (Docker via local socket/named pipe, never unauthenticated TCP). `redactor.js` strips tokens/keys/passwords, and `logNormalizer.js` maps events to `@btm/shared`.
2. **Ingestion (`backend/`)**: `POST /v1/ingest/logs` authenticates the agent (`X-Agent-Key` / `Bearer`), validates and normalizes the batch, and enqueues it onto `LogIngestionQueue` (SQS) returning `202 Accepted` immediately without waiting for AI inference.
3. **Heartbeat (`agent/` -> `backend/`)**: `POST /v1/ingest/heartbeat` records agent connectivity and active connectors in `AgentHeartbeatsTable` (DynamoDB).
4. **AI Investigation (`ai-worker/`)**: Consumes jobs from `IncidentAnalysisQueue` (SQS), builds evidence-based prompts treating log messages as untrusted data, queries Ollama (`qwen2.5-coder:3b`), validates structured hypotheses, and submits results to the backend.

## 3. Key Architectural Decisions

- **No TypeScript**: Consistent JavaScript ES Modules across all workspaces for zero-build backend/agent/worker execution.
- **Independent Local Components**: The AWS backend never depends on the user's laptop or Ollama being online. `GET /v1/health` succeeds even when Ollama is disabled or unreachable.
- **AI Safety Boundaries**: `ai-worker/` never executes shell commands, modifies source code, or deploys fixes; root causes are framed strictly as hypotheses backed by `eventId` evidence.
- **Local Development Fallback**: When `USE_LOCAL_MEMORY_FALLBACK=true` and AWS resource env vars are empty, `backend/src/localServer.js` uses in-memory queue/store adapters so ingestion and health checks can be verified locally without AWS credentials.
