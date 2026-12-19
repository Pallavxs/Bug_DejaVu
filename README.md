# Bug_DejaVu

**Bug_DejaVu** is a local-first, AI-powered real-time log monitoring, incident detection, and root-cause investigation platform built with JavaScript (ES Modules).

---

## 1. Project Overview

Bug_DejaVu collects application and infrastructure logs from **Docker containers** and **Railway deployments**, redacts sensitive credentials before transmission, normalizes events into a unified contract, deduplicates repeated errors into correlated incidents, investigates incidents using **local Ollama (`qwen2.5-coder:3b`)**, and presents evidence-backed hypotheses in a **React + Redux Toolkit** observability dashboard.

---

## 2. Core Features

- **Multi-Source Log Collection (`agent/`)**: Streams `stdout`/`stderr` from local Docker containers (via Dockerode) and polls Railway deployment logs (via Railway GraphQL v2) with independent connector lifecycles.
- **Secret Redaction & Normalization**: Strips Bearer tokens, AWS keys, DB passwords, and `key=value` secrets before logs leave the agent; enforces payload size limits and UTC ISO-8601 timestamps via `@btm/shared`.
- **Incident Detection & Correlation (`backend/`)**: Normalizes error signatures into SHA-256 fingerprints, deduplicates repeated errors into a single incident with `occurrenceCount` tracking, escalates severity on error bursts, and correlates events via `traceId`, `requestId`, `service`, `deploymentId`, and time windows.
- **AI-Powered Investigation (`ai-worker/`)**: Retrieves bounded log context, treats log content as untrusted data, queries `qwen2.5-coder:3b` via Ollama, validates structured JSON output (rejecting hallucinated `eventId` references), and persists results via an authenticated internal endpoint.
- **Observability Dashboard (`client/`)**: Light-mode UI with Overview, Projects, Sources, Live Logs, Incidents, Incident Detail, AI Investigations, Agent Monitor, and Settings views using visibility-aware REST polling.

---

## 3. Technology Stack

| Layer | Technology |
| --- | --- |
| **Language** | JavaScript (ES Modules, Node.js `>= 20.0.0`, no TypeScript) |
| **Frontend** | React 19, Vite 6 (`@rollup/wasm-node`), Redux Toolkit, React Router, Tailwind CSS v4 |
| **Backend** | Node.js `node:http` local server & AWS Lambda-compatible handlers, AWS SDK v3 |
| **Log Agent** | Node.js, Dockerode, native `fetch` (Railway GraphQL v2) |
| **AI Worker** | Node.js, Ollama (`qwen2.5-coder:3b`), Amazon SQS consumer boundary |
| **Infrastructure (Planned)** | AWS SAM (`infrastructure/template.yaml`), API Gateway, Lambda, SQS + DLQs, DynamoDB, S3, Cognito, Secrets Manager |

---

## 4. System Architecture

```text
Docker Containers (stdout/stderr) ──┐
                                    ├──▶ Local Agent (agent/) ──▶ Redactor + Normalizer
Railway Deployments (GraphQL v2) ───┘                                     │
                                                                          ▼
React Dashboard (client/) ◀── REST Polling ── Backend API (backend/localServer.js)
        ▲                                                 │
        │                                                 ▼
        │                                      Log Processor + Incident Detection
        │                                                 │
        │                                                 ▼
        └── Analysis Results ◀── AI Worker (ai-worker/) ◀── AI Queue / Local Job
                                        │
                                        ▼
                               Ollama (qwen2.5-coder:3b)
```

For the full Mermaid diagram, step-by-step data flow, and local vs planned AWS comparison, see [Architecture](docs/architecture.md).

---

## 5. Repository Folder Structure

| Folder | Responsibility |
| --- | --- |
| `client/` | React + Vite + Redux Toolkit + Tailwind CSS observability dashboard |
| `backend/` | Lambda-compatible HTTP handlers, services, incident processor, and AWS SDK v3 / memory repositories |
| `agent/` | Standalone log collector (`DockerConnector`, `RailwayConnector`, `CloudWatchConnector` stub, redactor, batch transport, heartbeats) |
| `ai-worker/` | AI incident investigation worker, bounded context retriever, prompt builder, and Ollama provider |
| `shared/` | Canonical schemas (`logEventSchema`, `incidentSchema`, `aiAnalysisSchema`, `heartbeatSchema`), constants, and `AppError` classes |
| `infrastructure/` | AWS SAM template (`template.yaml`) and `samconfig.toml` (deployment paused) |
| `scripts/` | Local E2E verification scripts and Lambda staging script (`stage-lambda.mjs`) |
| `docs/` | Architecture, setup, environment variable, verification, and troubleshooting guides |

See [Folder Structure](docs/folder-structure.md) for a file-by-file breakdown.

---

## 6. Quick Start (Windows PowerShell)

```powershell
# 1. Install all monorepo workspace dependencies
npm install

# 2. Verify Ollama & pull the required local model
ollama pull qwen2.5-coder:3b
ollama list

# 3. Run all 54 unit/integration tests across 5 workspaces
npm test

# 4. Build the frontend production bundle
npm run build:client
```

---

## 7. Environment Configuration

Each workspace loads its own `.env` file (`node --env-file-if-exists=.env` for Node workspaces, `import.meta.env` for Vite):

| File | Purpose | Required Locally? |
| --- | --- | --- |
| `backend/.env` | Backend port, `STORAGE_PROVIDER` (`sqlite`\|`aws`), auth keys, TTL | Optional (defaults to `sqlite` at `data/btm-local.db`) |
| `agent/.env` | Agent identity, Docker socket, and Railway credentials | Optional for Docker; **Required** for Railway |
| `ai-worker/.env` | Ollama URL/model, timeouts, context bounds, and `BTM_WORKER_API_KEY` | Optional (defaults to `localhost:11434` & `qwen2.5-coder:3b`) |
| `client/.env` | `VITE_API_BASE_URL` (defaults to `http://localhost:4000`) | Optional |

- **Docker-only local development**: Works out of the box with `.env.example` defaults (`ENABLE_DOCKER_CONNECTOR=true`).
- **Railway integration**: Requires `ENABLE_RAILWAY_CONNECTOR=true`, `RAILWAY_API_TOKEN`, `RAILWAY_PROJECT_ID`, and `RAILWAY_SERVICE_ID` in `agent/.env`.
- **Ollama**: Configured via `OLLAMA_BASE_URL` (`http://localhost:11434`) and `OLLAMA_MODEL` (`qwen2.5-coder:3b`).

See [Environment Variables](docs/environment-variables.md) for the complete reference (**60 unique environment variables** across **70 component-level entries**).

---

## 8. Starting All Local Services

Open separate PowerShell terminals at `C:\Github Projects\Bug_DejaVu`:

**Terminal 1 — Ollama** (skip if Ollama service is already running):
```powershell
ollama serve
```

**Terminal 2 — Backend API (`http://localhost:4000`)**:
```powershell
npm run dev:backend
```

**Terminal 3 — Frontend Dashboard (`http://localhost:5173`)**:
```powershell
npm run dev:client
```

**Terminal 4 — Log Collector Agent (Docker + optional Railway)**:
```powershell
npm run dev:agent
```

**Terminal 5 — AI Worker (optional; polls AWS SQS when `SQS_AI_QUEUE_URL` is configured)**:
```powershell
npm run dev:ai-worker
```

*(In local memory mode without AWS SQS, use the E2E verification scripts below to trigger local Ollama investigations.)*

---

## 9. Testing and Verification

```powershell
# Run all 54 tests across shared (5), backend (22), agent (13), ai-worker (7), client (7)
npm test

# Individual workspace tests
npm run test:shared
npm run test:backend
npm run test:agent
npm run test:ai-worker
npm --workspace=client test

# Build frontend production bundle
npm run build:client

# Run live Docker (btm-log-test) -> Agent -> Backend -> Ollama E2E
node scripts/verify-docker-e2e.mjs

# Run combined Docker + Railway + Ollama local verification (reads agent/.env if present)
node --env-file-if-exists=agent/.env scripts/verify-local-combined.mjs
```

---

## 10. Complete Documentation Index

### Getting Started
- [Local Development Guide](docs/local-development.md)

### Architecture and Technical Reference
- [Architecture Overview](docs/architecture.md)
- [Dual Storage Architecture](docs/storage-architecture.md)
- [Folder Structure](docs/folder-structure.md)
- [API Contracts](docs/api-contracts.md)

### Environment Configuration
- [Environment Variables Reference](docs/environment-variables.md)

### Integrations
- [Docker Setup](docs/docker-setup.md)
- [Railway Setup](docs/railway-setup.md)
- [Ollama & AI Worker Setup](docs/ollama-setup.md)

### Testing and Verification
- [End-to-End Verification](docs/e2e-verification.md)
- [Production Verification Guide](docs/production-verification.md)

### Infrastructure and Deployment
- [AWS Deployment Guide](docs/aws-deployment.md)
- [AWS Cost Estimate](docs/cost-estimate.md)

### Project History
- [Phase 7 Audit Report](docs/phase-7-report.md)

### Troubleshooting
- [Troubleshooting Guide](docs/troubleshooting.md)

---

## 11. AWS Infrastructure Status

The `infrastructure/` directory contains an AWS SAM template ([template.yaml](infrastructure/template.yaml)) and [samconfig.toml](infrastructure/samconfig.toml) defining API Gateway, Cognito, Secrets Manager, 9 Lambda functions, 6 DynamoDB tables, SQS + DLQs, S3 `EvidenceBucket`, and CloudWatch alarms. **AWS deployment is currently paused and not live-verified** (`aws` and `sam` CLIs are not installed in this environment).

---

## 12. Security Considerations

- **Server-Side Credentials**: `BTM_AGENT_API_KEY`, `BTM_WORKER_API_KEY`, and `RAILWAY_API_TOKEN` must remain in server-side `.env` files (or AWS Secrets Manager) and never in `client/.env` or frontend code.
- **Git Exclusion**: All `.env` files are excluded via `.gitignore`; only `.env.example` templates are committed.
- **Pre-Transmission Redaction**: `agent/src/redaction/redactor.js` redacts Bearer tokens, AWS keys, DB passwords, and `key=value` secrets before logs leave the agent.
- **Untrusted Log Input & AI Safety**: Logs are treated strictly as untrusted data in `incidentPromptBuilder.js`; AI-generated root causes are framed as hypotheses requiring human review, and suggested commands are never executed automatically.

---

## 13. Current Project Status

| Area | Status | Notes |
| --- | --- | --- |
| **Docker Local Integration** | **Verified** | Live `btm-log-test` container → Agent → Backend → Incident deduplication verified |
| **Combined Local Pipeline** | **Verified** | `verify-local-combined.mjs` verified Docker + Railway isolation + Backend + Ollama |
| **Ollama Investigation** | **Verified** | Real `qwen2.5-coder:3b` structured analysis validated and persisted locally |
| **Automated Tests (`npm test`)** | **54 / 54 Passing** | `shared` (5), `backend` (22), `agent` (13), `ai-worker` (7), `client` (7) |
| **Frontend Build (`npm run build:client`)** | **Passing** | Built via Vite + `@rollup/wasm-node` |
| **Railway Live Integration** | **Pending Credentials** | GraphQL v2 connector verified with mocks; live run awaits `agent/.env` token & IDs |
| **AWS Deployment** | **Paused / Not Live-Verified** | SAM template & `stage:lambda` ready; no AWS resources deployed |

---

## 14. Future Development

1. Configure `agent/.env` with live Railway credentials and verify live Railway deployment log streaming alongside Docker.
2. Implement `POST /v1/incidents/:incidentId/analyze` and `POST /v1/incidents/:incidentId/resolve` (currently `501` placeholders) and wire Cognito login into `client/`.
3. Implement `CloudWatchConnector` in `agent/src/connectors/cloudwatch/cloudwatchConnector.js`.
4. Resume AWS SAM validation and deployment using [AWS Deployment Guide](docs/aws-deployment.md).
