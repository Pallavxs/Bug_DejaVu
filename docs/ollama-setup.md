# Bug Time Machine — Ollama & AI Worker Setup

## 1. Role in Bug Time Machine
`ai-worker/` uses local **Ollama** with **`qwen2.5-coder:3b`** (`OLLAMA_MODEL` default) to investigate correlated incidents, summarize what happened, propose probable root-cause **hypotheses** backed by `eventId` evidence, and list suggested debugging steps and limitations.

- **Safety Rules**: All log messages are treated as **untrusted data**. `ai-worker/` never executes shell commands, never modifies source code, and rejects any AI response that omits required fields or references hallucinated `eventId`s not in the retrieved context.
- **Backend Independence**: `GET /v1/health` works even when Ollama is stopped or disabled (`OLLAMA_ENABLED=false`).

## 2. Install & Run Ollama (Windows PowerShell)

```powershell
# 1. Pull the configured model
ollama pull qwen2.5-coder:3b

# 2. Verify model is available
ollama list

# 3. Start Ollama server (listens on http://localhost:11434)
ollama serve
```

## 3. Configuration (`ai-worker/.env`)

Defaults in `ai-worker/src/config/env.js`:
- `OLLAMA_BASE_URL=http://localhost:11434`
- `OLLAMA_MODEL=qwen2.5-coder:3b`
- `AI_CONNECT_TIMEOUT_MS=5000`
- `AI_REQUEST_TIMEOUT_MS=30000`
- `AI_MAX_RETRIES=2`
- `CONTEXT_MAX_LOGS=30`
- `CONTEXT_WINDOW_MINUTES=30`
- `BTM_WORKER_API_KEY=local-dev-worker-key`

## 4. Verification

```powershell
# Run AI worker unit tests (mocked Ollama/SQS/backend)
npm run test:ai-worker

# Run live Ollama E2E investigation against local backend
node scripts/e2e-local-verify.mjs
```
