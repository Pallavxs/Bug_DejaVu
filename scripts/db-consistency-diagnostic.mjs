import { DatabaseSync } from 'node:sqlite';
import { loadBackendConfig } from '../backend/src/config/env.js';
import { createSqliteRepository } from '../backend/src/storage/sqlite/repositories/sqliteRepository.js';
import { createQueryService } from '../backend/src/core/services/queryService.js';
import { computeAgentHealth } from '../backend/src/shared/index.js';

const dbPathArgIdx = process.argv.indexOf('--db');
const config = loadBackendConfig({
  ...process.env,
  STORAGE_PROVIDER: 'sqlite',
  ...(dbPathArgIdx !== -1 && process.argv[dbPathArgIdx + 1]
    ? { SQLITE_DB_PATH: process.argv[dbPathArgIdx + 1] }
    : {})
});

const projectId =
  process.argv.indexOf('--project') !== -1 && process.argv[process.argv.indexOf('--project') + 1]
    ? process.argv[process.argv.indexOf('--project') + 1]
    : 'default-project';

const db = new DatabaseSync(config.sqliteDbPath, { readOnly: true });
const sqliteDb = {
  db,
  runInTransaction(fn) {
    return fn(db);
  }
};
const repo = createSqliteRepository({ sqliteDb });
const queryService = createQueryService({ dynamoRepository: repo, config });

const checks = [];
function addCheck(name, dbCount, apiCount, notes = '') {
  const diff = Number(apiCount) - Number(dbCount);
  checks.push({
    check: name,
    dbCount: Number(dbCount),
    apiCount: Number(apiCount),
    diff,
    status: diff === 0 ? 'PASS' : 'FAIL',
    notes
  });
}

async function main() {
  const overview = await queryService.getProjectOverview(projectId);
  const agentsRes = await queryService.getProjectAgents(projectId);
  const logsRes = await queryService.getProjectLogs(projectId, { limit: 25 });
  const invRes = await queryService.getProjectInvestigations(projectId, { limit: 50 });

  // 1. Projects
  const dbProjects = db.prepare("SELECT COUNT(*) AS cnt FROM projects WHERE entityType = 'PROJECT'").get().cnt;
  addCheck('Projects count', dbProjects, overview.totalProjects);

  // 2. Incidents
  const dbIncTotal = db.prepare('SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ?').get(projectId).cnt;
  const dbIncActive = db
    .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND status IN ('open', 'investigating')")
    .get(projectId).cnt;
  const dbIncFatal = db
    .prepare("SELECT COUNT(*) AS cnt FROM incidents WHERE projectId = ? AND severity = 'fatal'")
    .get(projectId).cnt;

  addCheck('Total incidents (Overview)', dbIncTotal, overview.totalIncidents);
  addCheck('Total incidents (Investigations)', dbIncTotal, invRes.summary.totalIncidents);
  addCheck('Active incidents (Overview)', dbIncActive, overview.activeIncidents);
  addCheck('Critical/fatal incidents', dbIncFatal, overview.criticalIncidents);

  // 3. Logs by source
  const dbLogsTotal = db.prepare('SELECT COUNT(*) AS cnt FROM logs WHERE projectId = ?').get(projectId).cnt;
  const dbDockerLogs = db
    .prepare("SELECT COUNT(*) AS cnt FROM logs WHERE projectId = ? AND LOWER(source) = 'docker'")
    .get(projectId).cnt;
  const dbRailwayLogs = db
    .prepare("SELECT COUNT(*) AS cnt FROM logs WHERE projectId = ? AND LOWER(source) = 'railway'")
    .get(projectId).cnt;

  addCheck('Total logs (Overview)', dbLogsTotal, overview.totalLogs);
  addCheck('Docker stored logs (Facets)', dbDockerLogs, logsRes.facets?.countsBySource?.docker ?? 0);
  addCheck('Railway stored logs (Facets)', dbRailwayLogs, logsRes.facets?.countsBySource?.railway ?? 0);

  // 4. Agents & heartbeats
  const dbAgents = db.prepare('SELECT * FROM heartbeats WHERE projectId = ?').all(projectId);
  addCheck('Agents count', dbAgents.length, agentsRes.agents.length);
  const onlineFromDb = dbAgents.filter((a) => {
    const h = computeAgentHealth({
      ...a,
      connectors: JSON.parse(a.connectorsJson || '[]'),
      connectorHealth: JSON.parse(a.connectorHealthJson || '{}')
    });
    return h.state === 'connected' || h.state === 'degraded';
  }).length;
  addCheck('Online agents (Overview)', onlineFromDb, overview.agentSummary.online);

  // 5. AI integrity anomalies
  const completedWithoutAnalysis = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM incidents i WHERE i.projectId = ? AND i.aiJobStatus = 'completed' AND NOT EXISTS (SELECT 1 FROM analysis_results a WHERE a.incidentId = i.incidentId)"
    )
    .get(projectId).cnt;
  addCheck(
    'Completed incidents missing analysis_results',
    0,
    completedWithoutAnalysis,
    completedWithoutAnalysis > 0 ? 'Run reconcileAiStatuses() to reset stale status' : ''
  );

  const analysisWithoutCompleted = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM incidents i
       WHERE i.projectId = ?
         AND i.aiJobStatus NOT IN ('completed', 'queued', 'collecting_context', 'investigating', 'running')
         AND EXISTS (SELECT 1 FROM analysis_results a WHERE a.incidentId = i.incidentId)
         AND NOT EXISTS (
           SELECT 1 FROM local_queue_jobs q
           WHERE q.queueType = 'ai_analysis' AND q.incidentId = i.incidentId AND q.status IN ('pending', 'processing')
         )`
    )
    .get(projectId).cnt;
  addCheck(
    'Incidents with analysis_results not marked completed',
    0,
    analysisWithoutCompleted,
    analysisWithoutCompleted > 0 ? 'Run reconcileAiStatuses() to sync status' : ''
  );

  const nowIso = new Date().toISOString();
  const expiredLeases = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM local_queue_jobs WHERE status = 'processing' AND (leaseExpiresAt IS NULL OR leaseExpiresAt <= ?)"
    )
    .get(nowIso).cnt;
  addCheck(
    'Expired processing leases',
    0,
    expiredLeases,
    expiredLeases > 0 ? 'Lease recovery will requeue on backend startup' : ''
  );

  const queueCounts = db
    .prepare('SELECT queueType, status, COUNT(*) AS cnt FROM local_queue_jobs GROUP BY queueType, status')
    .all();

  console.log('\n=== Bug_DejaVu Database Consistency Diagnostic ===');
  console.log(`Database: ${config.sqliteDbPath}`);
  console.log(`Project:  ${projectId}\n`);
  console.table(checks);
  console.log('Queue breakdown:', queueCounts);

  if (process.argv.includes('--explain')) {
    const planQueries = [
      ['incidents count', 'SELECT COUNT(*) FROM incidents WHERE projectId = ?'],
      ['incidents active', "SELECT COUNT(*) FROM incidents WHERE projectId = ? AND status IN ('open', 'investigating')"],
      ['logs by source', 'SELECT LOWER(source) AS source, COUNT(*) AS cnt FROM logs WHERE projectId = ? GROUP BY LOWER(source)'],
      ['incidents ordered', 'SELECT * FROM incidents WHERE projectId = ? ORDER BY updatedAt DESC'],
      ['analysis latest', 'SELECT * FROM analysis_results WHERE incidentId = ? ORDER BY receivedAt DESC LIMIT 1']
    ];
    console.log('\n=== SQLite Query Plans ===');
    for (const [label, sql] of planQueries) {
      const param = label === 'analysis latest' ? 'sample-id' : projectId;
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(param);
      console.log(label, '->', plan.map((p) => p.detail).join(' | '));
    }
  }

  const failed = checks.filter((c) => c.status === 'FAIL');
  db.close();
  if (failed.length > 0) {
    console.error(`\nDiagnostic detected ${failed.length} consistency issue(s).`);
    process.exitCode = 1;
  } else {
    console.log('\nAll consistency checks PASSED.');
  }
}

main().catch((err) => {
  console.error('Diagnostic failed:', err.message);
  process.exit(1);
});
