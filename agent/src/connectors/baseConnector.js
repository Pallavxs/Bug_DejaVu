/**
 * Common interface for all log source connectors (Docker, Railway, CloudWatch).
 */
export class BaseConnector {
  constructor({ source, logger }) {
    if (new.target === BaseConnector) {
      throw new Error('BaseConnector is abstract and cannot be instantiated directly');
    }
    this.source = source;
    this.logger = logger;
    this.connected = false;
  }

  async connect() {
    throw new Error(`${this.constructor.name}.connect() must be implemented`);
  }

  /**
   * @param {(rawRecord: Record<string, unknown>) => void} onLog
   */
  async start(onLog) {
    throw new Error(`${this.constructor.name}.start(onLog) must be implemented`);
  }

  async stop() {
    this.connected = false;
  }

  getStatus() {
    return {
      source: this.source,
      connected: this.connected
    };
  }
}
