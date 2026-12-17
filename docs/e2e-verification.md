# Bug Time Machine — End-to-End Acceptance Test Procedure

## Local Integration Path (Simulated SQS / DynamoDB / S3 + Real Ollama)

When AWS is not deployed, `backend/src/localServer.js` simulates SQS, DynamoDB, and S3 using in-memory adapters (`USE_LOCAL_MEMORY_FALLBACK=true`), while exercising the real agent normalizer/redactor, real `LogProcessor`, real `OllamaProvider` (`qwen2.5-coder:3b`), and real HTTP APIs.

### Automated Reproducible Script
Run against local backend + real Ollama (`qwen2.5-coder:3b`):
```bash
node scripts/e2e-local-verify.mjs
```

### Manual Step-by-Step Procedure
1. **Start Backend** (`http://localhost:4000`):
   ```bash
   npm run dev:backend
   ```
2. **Start Ollama & Verify Model**:
   ```bash
   ollama serve
   ollama list   # confirm qwen2.5-coder:3b is present
   ```
3. **Start Frontend** (`http://localhost:5173`):
   ```bash
   npm run dev:client
   ```
4. **Start Log Collector Agent**:
   ```bash
   npm run dev:agent
   ```
5. **Start a Test Docker Container** (when Docker Engine is running):
   ```bash
   docker run -d --name btm-test-app alpine sh -c 'echo "INFO app started"; echo "WARN slow cache"; echo "ERROR Redis ECONNREFUSED" >&2; echo "ERROR Redis ECONNREFUSED" >&2; sleep 60'
   ```
6. **Verify in Dashboard (`http://localhost:5173`)**:
   - **Sources**: Docker shows `connected` with fresh heartbeat.
   - **Agent Monitor**: `agent-local-1` shows `healthy` and `lastCollectionAt`.
   - **Live Logs**: Shows ingested logs with secrets redacted.
   - **Incidents**: Shows deduplicated incident with `occurrenceCount: 2`.
   - **AI Investigations**: Shows `Summary`, `Probable Root Cause` (labeled as hypothesis), `Evidence` (`eventId`s), `Suggested Fixes`, and `Limitations`.
