import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { startAgent } from '../agent/src/index.js';
import { OllamaProvider } from '../ai-worker/src/providers/ollamaProvider.js';
import { createContextRetriever } from '../ai-worker/src/context/contextRetriever.js';
import { createBackendClient } from '../ai-worker/src/transport/backendClient.js';
import { processAnalysisJob } from '../ai-worker/src/index.js';

const BASE_URL = (process.env.BTM_BACKEND_URL || 'http://127.0.0.1:4000').replace(/\/$/, '');
const TARGET_PORT = new URL(BASE_URL).port || '4000';
const PROJECT_ID = process.env.BTM_PROJECT_ID || 'default-project';
const AGENT_ID = process.env.BTM_AGENT_ID || 'agent-local-1';
const AGENT_KEY = process.env.BTM_AGENT_API_KEY || 'local-dev-agent-key';
const WORKER_KEY = process.env.BTM_WORKER_API_KEY || 'local-dev-worker-key';

async function isBackendHealthy() {
  try {
    const res = await fetch(`${BASE_URL}/v1/health`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function waitForHealth() {
  for (let i = 0; i < 20; i += 1) {
    const h = await isBackendHealthy();
    if (h) return h;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Backend at ${BASE_URL} failed to become healthy`);
}

async function run() {
  const hasRailwayCreds = Boolean(
    process.env.RAILWAY_API_TOKEN && process.env.RAILWAY_PROJECT_ID && process.env.RAILWAY_SERVICE_ID
  );

  let serverProc = null;
  const existingHealth = await isBackendHealthy();
  if (existingHealth) {
    console.log(`1. Using already-running backend at ${BASE_URL} (status=${existingHealth.status})`);
  } else {
    serverProc = spawn('node', ['backend/src/localServer.js'], {
      env: {
        ...process.env,
        PORT: String(TARGET_PORT),
        BTM_AGENT_API_KEY: AGENT_KEY,
        BTM_WORKER_API_KEY: WORKER_KEY,
        USE_LOCAL_MEMORY_FALLBACK: 'true'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth();
    console.log(`1. Started local backend at ${BASE_URL}`);
  }

  let agent = null;
  try {
    // Ensure target project exists without creating random UUID duplicates
    const listRes = await fetch(`${BASE_URL}/v1/projects`);
    const listData = await listRes.json();
    const exists = (listData.projects || []).some((p) => p.projectId === PROJECT_ID);
    if (!exists) {
      const projRes = await fetch(`${BASE_URL}/v1/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: PROJECT_ID,
          name: PROJECT_ID === 'default-project' ? 'Default Project' : PROJECT_ID,
          environment: process.env.BTM_ENVIRONMENT || 'development'
        })
      });
      assert.equal(projRes.status, 201);
    }

    agent = await startAgent(
      {
        ...process.env,
        BTM_PROJECT_ID: PROJECT_ID,
        BTM_AGENT_ID: AGENT_ID,
        BTM_BACKEND_URL: BASE_URL,
        BTM_AGENT_API_KEY: AGENT_KEY,
        BTM_BATCH_SIZE: '10',
        BTM_FLUSH_INTERVAL_MS: '500',
        BTM_HEARTBEAT_INTERVAL_MS: '5000',
        ENABLE_DOCKER_CONNECTOR: 'true',
        ENABLE_RAILWAY_CONNECTOR: 'true',
        RAILWAY_CHECKPOINT_FILE: '',
        LOG_LEVEL: 'warn'
      },
      { registerSignals: false }
    );

    await new Promise((r) => setTimeout(r, 3500));

    const agentsRes = await fetch(`${BASE_URL}/v1/projects/${encodeURIComponent(PROJECT_ID)}/agents`);
    const agentsData = await agentsRes.json();
    assert.ok(agentsData.count >= 1);
    const hb = agentsData.agents.find((a) => a.agentId === AGENT_ID) || agentsData.agents[0];
    console.log('2. Combined agent heartbeat:', {
      projectId: PROJECT_ID,
      connectors: hb.connectors,
      dockerConnected: hb.connectorHealth?.docker?.connected,
      railwayConnected: hb.connectorHealth?.railway?.connected,
      railwayStatus: hasRailwayCreds ? 'configured' : 'BLOCKED (no RAILWAY_API_TOKEN in agent/.env)'
    });
    assert.equal(hb.connectorHealth?.docker?.connected, true);

    const logsRes = await fetch(`${BASE_URL}/v1/projects/${encodeURIComponent(PROJECT_ID)}/logs?limit=50`);
    const logsData = await logsRes.json();
    const dockerLogs = logsData.logs.filter((l) => l.source === 'docker');
    let railwayCount = logsData.logs.filter((l) => l.source === 'railway').length;
    if (hasRailwayCreds && railwayCount === 0) {
      const rwService = process.env.RAILWAY_SERVICE_NAME || 'railway-service';
      const rwRes = await fetch(
        `${BASE_URL}/v1/projects/${encodeURIComponent(PROJECT_ID)}/logs?service=${encodeURIComponent(rwService)}&limit=10`
      );
      const rwData = await rwRes.json();
      railwayCount = rwData.count || 0;
    }
    console.log('3. Logs persisted:', { projectId: PROJECT_ID, totalRecent: logsData.count, docker: dockerLogs.length, railway: railwayCount });
    assert.ok(dockerLogs.length >= 2);
    if (hasRailwayCreds) {
      assert.ok(railwayCount >= 1, 'Expected live Railway logs when credentials are configured');
    }

    const incRes = await fetch(`${BASE_URL}/v1/projects/${encodeURIComponent(PROJECT_ID)}/incidents`);
    const incData = await incRes.json();
    const incident = incData.incidents.find((i) => i.service === 'btm-log-test') || incData.incidents[0];
    assert.ok(incident, 'Expected deduplicated incident');
    console.log('4. Incident detected:', {
      incidentId: incident.incidentId,
      title: incident.title,
      occurrenceCount: incident.occurrenceCount
    });

    await agent.shutdown();
    agent = null;

    const provider = new OllamaProvider({
      baseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
      model: process.env.OLLAMA_MODEL || 'qwen2.5-coder:3b',
      requestTimeoutMs: 120000,
      maxRetries: 1
    });
    const backendClient = createBackendClient({ backendUrl: BASE_URL, workerApiKey: WORKER_KEY });
    const contextRetriever = createContextRetriever({ backendClient, maxLogs: 10, windowMinutes: 30 });
    const btmLogs = logsData.logs.filter((l) => l.service === 'btm-log-test').slice(0, 10);

    let analysis;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        analysis = await processAnalysisJob(
          { incident, logs: btmLogs },
          { provider, contextRetriever, backendClient }
        );
        break;
      } catch (err) {
        if (attempt === 2) throw err;
        console.log('5a. Retrying Ollama after validation error:', err.message);
      }
    }
    console.log('5. Real Ollama analysis persisted:', {
      incidentId: analysis.incidentId,
      summary: analysis.summary,
      evidenceCount: analysis.evidence.length
    });
  } finally {
    if (agent) await agent.shutdown();
    if (serverProc) serverProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('Combined local E2E failed:', err);
  process.exit(1);
});
