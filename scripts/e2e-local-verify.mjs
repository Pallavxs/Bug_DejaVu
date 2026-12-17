import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { normalizeAgentLog } from '../agent/src/normalizer/logNormalizer.js';
import { OllamaProvider } from '../ai-worker/src/providers/ollamaProvider.js';
import { createContextRetriever } from '../ai-worker/src/context/contextRetriever.js';
import { createBackendClient } from '../ai-worker/src/transport/backendClient.js';
import { processAnalysisJob } from '../ai-worker/src/index.js';

const PORT = 4099;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const AGENT_KEY = 'local-dev-agent-key';
const WORKER_KEY = 'local-dev-worker-key';

async function waitForHealth() {
  for (let i = 0; i < 20; i += 1) {
    try {
      const res = await fetch(`${BASE_URL}/v1/health`);
      if (res.ok) return res.json();
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error('Local backend server failed to become healthy');
}

async function run() {
  const serverProc = spawn('node', ['backend/src/localServer.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      BTM_AGENT_API_KEY: AGENT_KEY,
      BTM_WORKER_API_KEY: WORKER_KEY,
      USE_LOCAL_MEMORY_FALLBACK: 'true'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    const health = await waitForHealth();
    console.log('1. Backend health OK:', health.status);

    // 2. Create project
    const projRes = await fetch(`${BASE_URL}/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'e2e-project', name: 'E2E Verification App', environment: 'development' })
    });
    assert.equal(projRes.status, 201);
    console.log('2. Project created: e2e-project');

    // 3. Agent heartbeat
    const hbRes = await fetch(`${BASE_URL}/v1/ingest/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Key': AGENT_KEY },
      body: JSON.stringify({
        agentId: 'agent-e2e-1',
        projectId: 'e2e-project',
        status: 'healthy',
        connectors: ['docker'],
        lastCollectionAt: new Date().toISOString()
      })
    });
    assert.equal(hbRes.status, 200);
    console.log('3. Agent heartbeat recorded');

    // 4. Normalize + redact realistic logs (info, warn, 2x repeated error with stack trace & fake secrets)
    const agentConfig = { projectId: 'e2e-project', environment: 'development', agentId: 'agent-e2e-1' };
    const events = [
      normalizeAgentLog(
        { source: 'docker', service: 'orders-api', level: 'info', message: 'Server listening on 8080', traceId: 'tr-1' },
        agentConfig
      ),
      normalizeAgentLog(
        { source: 'docker', service: 'orders-api', level: 'warn', message: 'High latency talking to redis', traceId: 'tr-1' },
        agentConfig
      ),
      normalizeAgentLog(
        {
          source: 'docker',
          service: 'orders-api',
          level: 'error',
          traceId: 'tr-1',
          requestId: 'req-101',
          message: 'Error: Redis ECONNREFUSED at connectSocket (redis.js:42) using AKIA1234567890ABCDEF Bearer secret-jwt-token',
          metadata: { deploymentId: 'deploy-e2e-1' }
        },
        agentConfig
      ),
      normalizeAgentLog(
        {
          source: 'docker',
          service: 'orders-api',
          level: 'error',
          traceId: 'tr-2',
          requestId: 'req-102',
          message: 'Error: Redis ECONNREFUSED at connectSocket (redis.js:42) using AKIA1234567890ABCDEF Bearer secret-jwt-token',
          metadata: { deploymentId: 'deploy-e2e-1' }
        },
        agentConfig
      )
    ];

    const ingestRes = await fetch(`${BASE_URL}/v1/ingest/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Key': AGENT_KEY },
      body: JSON.stringify({ events })
    });
    assert.equal(ingestRes.status, 202);
    console.log('4. Ingested 4 normalized & redacted logs (202 Accepted)');

    // 5. Wait for local async LogProcessor to persist logs and deduplicate incident
    await new Promise((r) => setTimeout(r, 400));

    const logsRes = await fetch(`${BASE_URL}/v1/projects/e2e-project/logs`);
    const logsData = await logsRes.json();
    assert.equal(logsData.count, 4);
    assert.ok(logsData.logs.every((l) => !l.message.includes('AKIA1234567890ABCDEF')));
    assert.ok(logsData.logs.every((l) => !l.message.includes('secret-jwt-token')));
    console.log('5. Verified 4 logs persisted and secrets redacted');

    const incRes = await fetch(`${BASE_URL}/v1/projects/e2e-project/incidents`);
    const incData = await incRes.json();
    assert.equal(incData.count, 1);
    const incident = incData.incidents[0];
    assert.equal(incident.occurrenceCount, 2);
    console.log(`6. Verified incident deduplication: ${incident.incidentId} (occurrenceCount=${incident.occurrenceCount})`);

    // 6. Real Ollama inference
    const provider = new OllamaProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5-coder:3b',
      requestTimeoutMs: 120000,
      maxRetries: 1
    });
    const ollamaHealth = await provider.healthCheck();
    if (!ollamaHealth.ok || !ollamaHealth.modelAvailable) {
      console.log('7. Ollama unavailable or model missing:', ollamaHealth);
      process.exitCode = 2;
      return;
    }

    const backendClient = createBackendClient({ backendUrl: BASE_URL, workerApiKey: WORKER_KEY });
    const contextRetriever = createContextRetriever({ backendClient, maxLogs: 20, windowMinutes: 30 });

    const analysis = await processAnalysisJob(
      { incident, logs: logsData.logs },
      { provider, contextRetriever, backendClient }
    );
    console.log('7. Real Ollama (qwen2.5-coder:3b) analysis validated & persisted:', {
      summary: analysis.summary,
      confidence: analysis.probableRootCause.confidence,
      evidenceCount: analysis.evidence.length
    });

    const getAnalysisRes = await fetch(`${BASE_URL}/v1/incidents/${incident.incidentId}/analysis-results`);
    const getAnalysisData = await getAnalysisRes.json();
    assert.equal(getAnalysisData.count, 1);
    console.log('8. Verified persisted analysis via GET /v1/incidents/:incidentId/analysis-results');
  } finally {
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('E2E verification failed:', err);
  process.exit(1);
});
