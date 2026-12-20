import { migration001Initial } from './001_initial.js';
import { migration002RetentionAndLeases } from './002_retention_and_leases.js';
import { migration003SourceIndexes } from './003_source_indexes.js';
import { migration004AiDurableQueue } from './004_ai_durable_queue.js';
import { migration005InvestigationsIndexes } from './005_investigations_indexes.js';

const MIGRATIONS = [
  migration001Initial,
  migration002RetentionAndLeases,
  migration003SourceIndexes,
  migration004AiDurableQueue,
  migration005InvestigationsIndexes
];

export function runSqliteMigrations(sqliteDb, migrations = MIGRATIONS) {
  const { db, runInTransaction } = sqliteDb;

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      appliedAt TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map((r) => Number(r.version)));

  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const newlyApplied = [];

  for (const migration of sorted) {
    if (applied.has(migration.version)) continue;

    runInTransaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, appliedAt) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString()
      );
    });

    newlyApplied.push(migration.version);
  }

  return {
    currentVersion: sorted.length > 0 ? sorted[sorted.length - 1].version : 0,
    newlyApplied
  };
}
