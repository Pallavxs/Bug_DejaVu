import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { startAgent } from '../agent/src/index.js';
import { OllamaProvider } from '../ai-worker/src/providers/ollamaProvider.js';
import { createContextRetriever } from '../ai-worker/src/context/contextRetriever.js';
import { createBackendClient } from '../ai-worker/src/transport/backendClient.js';
import { processAnalysisJob } from '../ai-worker/src/index.js';

const PORT = 4098;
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
  throw new Error('Backend failed to start');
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

  let agent = null;
  try {
    await waitForHealth();
    console.log('1. Backend listening on', BASE_URL);

    const projRes = await fetch(`${BASE_URL}/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'docker-e2e', name: 'Docker E2E', environment: 'development' })
    });
    assert.equal(projRes.status, 201);

    agent = await startAgent({
      ...process.env,
      BTM_PROJECT_ID: 'docker-e2e',
      BTM_AGENT_ID: 'agent-docker-e2e',
      BTM_BACKEND_URL: BASE_URL,
      BTM_AGENT_API_KEY: AGENT_KEY,
      BTM_BATCH_SIZE: '10',
      BTM_FLUSH_INTERVAL_MS: '500',
      BTM_HEARTBEAT_INTERVAL_MS: '5000',
      LOG_LEVEL: 'warn'
    }, { registerSignals: false });

    // Wait for real Docker container logs from btm-log-test to stream, flush, and process
    await new Promise((r) => setTimeout(r, 3500));

    const agentsRes = await fetch(`${BASE_URL}/v1/projects/docker-e2e/agents`);
    const agentsData = await agentsRes.json();
    assert.equal(agentsData.count, 1);
    assert.ok(agentsData.agents[0].connectors.includes('docker'));
    console.log('2. Agent heartbeat verified:', {
      agentId: agentsData.agents[0].agentId,
      connectors: agentsData.agents[0].connectors,
      lastCollectionAt: agentsData.agents[0].lastCollectionAt
    });

    const logsRes = await fetch(`${BASE_URL}/v1/projects/docker-e2e/logs?service=btm-log-test&limit=50`);
    const logsData = await logsRes.json();
    assert.ok(logsData.count >= 2, `Expected >=2 logs from btm-log-test, got ${logsData.count}`);
    console.log('3. Real Docker logs persisted:', logsData.count, 'Sample:', {
      service: logsData.logs[0].service,
      level: logsData.logs[0].level,
      message: logsData.logs[0].message,
      containerId: logsData.logs[0].containerId,
      stream: logsData.logs[0].metadata?.stream
    });

    const incRes = await fetch(`${BASE_URL}/v1/projects/docker-e2e/incidents`);
    const incData = await incRes.json();
    const incident = incData.incidents.find((i) => i.service === 'btm-log-test') || incData.incidents[0];
    assert.ok(incident, 'Expected at least 1 deduplicated incident from btm-log-test errors');
    console.log('4. Deduplicated incident verified:', {
      incidentId: incident.incidentId,
      title: incident.title,
      severity: incident.severity,
      occurrenceCount: incident.occurrenceCount
    });

    await agent.shutdown();
    agent = null;

    // Run real Ollama investigation on the real Docker incident
    const provider = new OllamaProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5-coder:3b',
      requestTimeoutMs: 120000,
      maxRetries: 1
    });
    const ollamaHealth = await provider.healthCheck();
    assert.ok(ollamaHealth.ok && ollamaHealth.modelAvailable, 'Ollama qwen2.5-coder:3b must be available');

    const backendClient = createBackendClient({ backendUrl: BASE_URL, workerApiKey: WORKER_KEY });
    const contextRetriever = createContextRetriever({ backendClient, maxLogs: 20, windowMinutes: 30 });
    const analysis = await processAnalysisJob(
      { incident, logs: logsData.logs },
      { provider, contextRetriever, backendClient }
    );
    console.log('5. Real Ollama analysis persisted:', {
      incidentId: analysis.incidentId,
      summary: analysis.summary,
      confidence: analysis.probableRootCause.confidence,
      evidenceCount: analysis.evidence.length
    });
  } finally {
    if (agent) await agent.shutdown();
    serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('Docker E2E verification failed:', err);
  process.exit(1);
});
