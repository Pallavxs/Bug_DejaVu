# Bug Time Machine — Dual Storage Architecture

## 1. Overview

Bug Time Machine supports two interchangeable storage providers configured via `STORAGE_PROVIDER`:

| Provider | Metadata & Records | Evidence Bundles | Local Queue | Target Environment |
| --- | --- | --- | --- | --- |
| `sqlite` (default locally) | SQLite (`data/btm-local.db`, WAL mode, `node:sqlite`) | Local filesystem (`data/evidence/`) | `local_queue_jobs` SQLite table | Local development |
| `aws` (required in production) | Amazon DynamoDB (`PAY_PER_REQUEST`, GSIs, TTL) | Amazon S3 (`EvidenceBucket`, AES256) | Amazon SQS + DLQs | AWS Lambda / SAM |

Both providers implement the exact same repository contract (`backend/src/storage/storageFactory.js`), so handlers, services, and `logProcessor.js` remain unchanged.

---

## 2. Storage Selection & Fail-Fast Rules

- **Local Development**: `STORAGE_PROVIDER` defaults to `sqlite`. Data persists across backend restarts in `data/btm-local.db` and `data/evidence/`.
- **Production (`NODE_ENV=production` or `AWS_LAMBDA_FUNCTION_NAME` set)**: `validateProductionConfig()` requires `STORAGE_PROVIDER=aws` and `USE_LOCAL_MEMORY_FALLBACK=false`. Production **never** falls back silently to SQLite or in-memory storage.

---

## 3. SQLite Schema & Migrations

Migrations live in `backend/src/storage/sqlite/migrations/` and are tracked in `schema_migrations`:
- `projects`, `logs` (indexed by `(projectId, timestamp, eventId)`, `(projectId, service, timestamp, eventId)`, `(incidentId, timestamp, eventId)`), `processed_events`, `incidents` (indexed by `(projectId, updatedAt)` and `(fingerprintKey, status, updatedAt)`), `heartbeats`, `analysis_results` (with `FOREIGN KEY (incidentId) REFERENCES incidents(incidentId) ON DELETE CASCADE`), and `local_queue_jobs`.
- `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;` are enabled on every connection.

---

## 4. Local Filesystem Evidence vs Amazon S3

- `backend/src/storage/filesystem/evidenceRepository.js` stores evidence bundles outside the SQLite database in `LOCAL_EVIDENCE_DIR` (`data/evidence/`).
- Filenames are generated as `<sha256(key)>.json`; `resolveSafePath()` rejects `..`, null bytes, absolute paths, and Windows drive-letter escapes.
- The `data/` directory is excluded from Git (`.gitignore`) and is never served by Vite or the frontend.

---

## 5. Backup, Restore & Snapshot Export/Import

```powershell
# Export local SQLite data to a JSON snapshot
node scripts/sqlite-snapshot.mjs export btm-backup.json

# Import into a fresh database (refuses to overwrite existing projects unless --overwrite is passed)
node scripts/sqlite-snapshot.mjs import btm-backup.json
```

For raw SQLite backups, stop `npm run dev:backend` (or checkpoint WAL) and copy `data/btm-local.db` together with `data/evidence/`.

---

## 6. Troubleshooting Database Initialization

- **Permission error creating `data/`**: Ensure the user running `npm run dev:backend` has write access to the repository directory or set `SQLITE_DB_PATH` and `LOCAL_EVIDENCE_DIR` to a writable path.
- **Database locked (`SQLITE_BUSY`)**: `database.js` sets `PRAGMA busy_timeout = 5000;` and WAL mode; ensure only one `localServer.js` process writes to the same `btm-local.db` file.
