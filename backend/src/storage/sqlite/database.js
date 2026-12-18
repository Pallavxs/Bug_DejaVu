import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Open and configure a SQLite database connection with WAL mode and foreign keys.
 * Automatically creates parent directories if needed and never deletes existing data.
 */
export function openSqliteDatabase(dbPath = 'data/btm-local.db') {
  const isMemory = dbPath === ':memory:';
  const resolvedPath = isMemory ? ':memory:' : path.resolve(dbPath);

  if (!isMemory) {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  function checkpointWal(mode = 'TRUNCATE') {
    if (!db.isOpen) return null;
    try {
      return db.prepare(`PRAGMA wal_checkpoint(${mode})`).get();
    } catch {
      return null;
    }
  }

  function runInTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn(db);
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback error if transaction already closed
      }
      throw err;
    }
  }

  function close() {
    if (db.isOpen) {
      checkpointWal('TRUNCATE');
      db.close();
    }
  }

  return {
    db,
    dbPath: resolvedPath,
    checkpointWal,
    runInTransaction,
    close
  };
}
