import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createFilesystemEvidenceRepository,
  openSqliteDatabase,
  runSqliteMigrations
} from '../backend/src/storage/index.js';

const TABLES = [
  'projects',
  'logs',
  'processed_events',
  'incidents',
  'heartbeats',
  'analysis_results'
];

export async function exportSnapshot({
  dbPath = process.env.SQLITE_DB_PATH || 'data/btm-local.db',
  evidenceDir = process.env.LOCAL_EVIDENCE_DIR || 'data/evidence',
  outPath
}) {
  const sqliteDb = openSqliteDatabase(dbPath);
  runSqliteMigrations(sqliteDb);
  const evidenceRepo = createFilesystemEvidenceRepository({ baseDir: evidenceDir });

  try {
    const tables = sqliteDb.runInTransaction((db) => {
      const data = {};
      for (const table of TABLES) {
        data[table] = db.prepare(`SELECT * FROM ${table}`).all();
      }
      return data;
    });

    const evidenceKeys = await evidenceRepo.listEvidenceKeys();
    const evidence = {};
    for (const key of evidenceKeys) {
      const bundle = await evidenceRepo.getEvidenceBundle('', key);
      if (bundle !== null) {
        evidence[key] = bundle;
      }
    }

    const snapshot = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      tables,
      evidence
    };

    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8');
    return { outPath, evidenceCount: Object.keys(evidence).length };
  } finally {
    sqliteDb.close();
  }
}

export async function importSnapshot({
  dbPath = process.env.SQLITE_DB_PATH || 'data/btm-local.db',
  evidenceDir = process.env.LOCAL_EVIDENCE_DIR || 'data/evidence',
  inPath,
  overwrite = false
}) {
  const sqliteDb = openSqliteDatabase(dbPath);
  runSqliteMigrations(sqliteDb);
  const evidenceRepo = createFilesystemEvidenceRepository({ baseDir: evidenceDir });

  try {
    if (!overwrite) {
      const existingCount = sqliteDb.db.prepare('SELECT COUNT(*) AS c FROM projects').get().c;
      if (existingCount > 0) {
        throw new Error(
          `Database ${dbPath} already contains ${existingCount} project(s). Pass --overwrite to import.`
        );
      }
    }

    const snapshot = JSON.parse(fs.readFileSync(inPath, 'utf8'));

    sqliteDb.runInTransaction((db) => {
      for (const table of TABLES) {
        const rows = snapshot.tables?.[table] || [];
        if (rows.length === 0) continue;
        const cols = Object.keys(rows[0]);
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = db.prepare(
          `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`
        );
        for (const row of rows) {
          stmt.run(...cols.map((c) => row[c]));
        }
      }
    });

    const evidenceEntries = Object.entries(snapshot.evidence || {});
    for (const [key, data] of evidenceEntries) {
      await evidenceRepo.putEvidenceBundle('', key, data);
    }

    return { inPath, restoredEvidenceCount: evidenceEntries.length };
  } finally {
    sqliteDb.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [, , action, filePath, flag] = process.argv;
  if (!action || !filePath || !['export', 'import'].includes(action)) {
    console.error('Usage: node scripts/sqlite-snapshot.mjs <export|import> <snapshot.json> [--overwrite]');
    process.exit(1);
  }

  if (action === 'export') {
    const res = await exportSnapshot({ outPath: filePath });
    console.log(`Exported SQLite + ${res.evidenceCount} evidence bundle(s) to ${res.outPath}`);
  } else {
    const res = await importSnapshot({ inPath: filePath, overwrite: flag === '--overwrite' });
    console.log(`Imported SQLite + ${res.restoredEvidenceCount} evidence bundle(s) from ${res.inPath}`);
  }
}
