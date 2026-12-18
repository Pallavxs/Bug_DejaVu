import { createDynamoRepository } from '../repositories/dynamoRepository.js';
import { createS3Repository } from '../repositories/s3Repository.js';
import { openSqliteDatabase } from './sqlite/database.js';
import { runSqliteMigrations } from './sqlite/migrations/runner.js';
import { createSqliteRepository } from './sqlite/repositories/sqliteRepository.js';
import { createFilesystemEvidenceRepository } from './filesystem/evidenceRepository.js';

/**
 * Create the configured storage provider ('sqlite' or 'aws').
 * Never silently falls back from 'aws' to 'sqlite' or to in-memory storage.
 */
export function createStorageProvider(config, deps = {}) {
  const provider = config.storageProvider;

  if (!['sqlite', 'aws'].includes(provider)) {
    throw new Error(`Unsupported STORAGE_PROVIDER "${provider}". Expected "sqlite" or "aws".`);
  }

  if (config.isProduction && provider !== 'aws') {
    throw new Error(`STORAGE_PROVIDER="${provider}" is forbidden in production; must be "aws".`);
  }

  if (provider === 'aws') {
    if (config.useLocalMemoryFallback) {
      throw new Error('USE_LOCAL_MEMORY_FALLBACK=true cannot be combined with STORAGE_PROVIDER=aws');
    }

    const dataRepository =
      deps.dynamoRepository || createDynamoRepository({ region: config.awsRegion });
    const evidenceRepository =
      deps.s3Repository || createS3Repository({ region: config.awsRegion });

    return {
      provider: 'aws',
      dataRepository,
      evidenceRepository,
      sqliteDb: null,
      close() {}
    };
  }

  const sqliteDb = openSqliteDatabase(config.sqliteDbPath);
  const migrationResult = runSqliteMigrations(sqliteDb);
  const dataRepository = createSqliteRepository({ sqliteDb });
  const evidenceRepository = createFilesystemEvidenceRepository({
    baseDir: config.localEvidenceDir
  });

  return {
    provider: 'sqlite',
    migrationResult,
    sqliteDb,
    dataRepository,
    evidenceRepository,
    close() {
      sqliteDb.close();
    }
  };
}
