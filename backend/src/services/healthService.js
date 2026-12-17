export function createHealthService({ config, fetchImpl = fetch } = {}) {
  return {
    async getHealth() {
      let aiProvider = {
        configured: config.ollamaEnabled,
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

      return {
        status: 'ok',
        service: config.serviceName,
        environment: config.nodeEnv,
        timestamp: new Date().toISOString(),
        subsystems: {
          sqsLogQueue: config.sqsLogQueueUrl ? 'configured' : 'local-fallback',
          dynamoHeartbeats: config.dynamoHeartbeatsTable ? 'configured' : 'local-fallback',
          s3EvidenceBucket: config.s3EvidenceBucket ? 'configured' : 'local-fallback',
          ollama: aiProvider
        }
      };
    }
  };
}
