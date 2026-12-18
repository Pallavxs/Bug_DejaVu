export function createHealthService({ config, fetchImpl = fetch } = {}) {
  return {
    async getHealth() {
      const usingMemoryFallback = Boolean(config.useLocalMemoryFallback && !config.isProduction);
      const usingSqlite = config.storageProvider === 'sqlite' && !usingMemoryFallback;

      const aiProvider = {
        configured: config.ollamaEnabled,
        model: config.ollamaModel || 'qwen2.5-coder:3b',
        status: config.ollamaEnabled ? 'unknown' : 'disabled'
      };

      if (config.ollamaEnabled) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 1500);
          const res = await fetchImpl(`${config.ollamaBaseUrl}/api/tags`, {
            signal: controller.signal
          });
          clearTimeout(timer);
          aiProvider.status = res.ok ? 'available' : 'unavailable';
        } catch {
          aiProvider.status = 'unavailable';
        }
      }

      const resolveSubsystem = (awsValue, sqliteLabel) => {
        if (usingMemoryFallback) return 'local-memory-fallback';
        if (usingSqlite) return sqliteLabel;
        return awsValue ? 'aws-configured' : 'aws-not-configured';
      };

      const persistenceAdapter = usingMemoryFallback
        ? 'local-memory-fallback'
        : usingSqlite
          ? 'sqlite+filesystem'
          : 'aws-sdk-v3';

      return {
        status: 'ok',
        service: config.serviceName,
        environment: config.nodeEnv,
        storageProvider: config.storageProvider,
        persistenceAdapter,
        awsStatus: usingMemoryFallback || usingSqlite ? 'aws-not-configured' : 'aws-configured',
        timestamp: new Date().toISOString(),
        subsystems: {
          sqsLogQueue: resolveSubsystem(config.sqsLogQueueUrl, 'sqlite-local-queue'),
          dynamoHeartbeats: resolveSubsystem(config.dynamoHeartbeatsTable, 'sqlite'),
          s3EvidenceBucket: resolveSubsystem(config.s3EvidenceBucket, 'local-filesystem'),
          ollama: aiProvider
        }
      };
    }
  };
}
