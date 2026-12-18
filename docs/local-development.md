# Bug Time Machine — Local Development Guide (Windows PowerShell)

## 1. Prerequisites

- **Node.js** `>= 20.0.0` (verified with `v24.11.1`) and **npm** `>= 10`
- **Docker Desktop for Windows** (Linux Engine via WSL2) — required for Docker log collection
- **Ollama** — required for AI incident investigation (`qwen2.5-coder:3b`)
- **Railway Account & Token** — optional, required only for live Railway log collection

## 2. Install Monorepo Dependencies

From `C:\Github Projects\Bug_DejaVu`:
```powershell
npm install
```

## 3. Configure `.env` Files

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item agent\.env.example agent\.env
Copy-Item ai-worker\.env.example ai-worker\.env
Copy-Item client\.env.example client\.env
```

- For **Docker + local backend**, the `.env.example` defaults work out of the box.
- For **Railway**, edit `agent/.env` and set `ENABLE_RAILWAY_CONNECTOR=true`, `RAILWAY_API_TOKEN`, `RAILWAY_PROJECT_ID`, and `RAILWAY_SERVICE_ID`.

## 4. Prepare Docker & Ollama

```powershell
# Verify Docker Engine is running
docker version

# Pull and start Ollama model
ollama pull qwen2.5-coder:3b
ollama list
```

## 5. Start the Application (Terminal-by-Terminal)

**Terminal 1 — Ollama** (skip if Ollama Desktop/service is already running):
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

**Terminal 4 — Log Collector Agent**:
```powershell
npm run dev:agent
```

*(Note: `npm run dev:ai-worker` initializes the SQS-based worker; in local memory mode without AWS SQS, use the verification scripts below to trigger Ollama investigations locally.)*

## 6. Run Tests & End-to-End Verification

```powershell
# Run all 54 unit/integration tests across shared, backend, agent, ai-worker, client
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

# Run combined Docker + Railway + Ollama verification (reads agent/.env if present)
node --env-file-if-exists=agent/.env scripts/verify-local-combined.mjs
```
