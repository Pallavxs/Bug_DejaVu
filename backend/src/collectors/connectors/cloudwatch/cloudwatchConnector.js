import { LOG_SOURCES } from '../../../shared/index.js';
import { BaseConnector } from '../baseConnector.js';

/**
 * Prepared AWS CloudWatch Logs connector interface.
 * Will poll or subscribe to CloudWatch log groups in a future phase.
 */
export class CloudWatchConnector extends BaseConnector {
  constructor({ logger }) {
    super({ source: LOG_SOURCES.CLOUDWATCH, logger });
  }

  async connect() {
    this.logger.info('CloudWatch connector is prepared (stub) — awaiting log group configuration');
    this.connected = false;
  }

  async start() {
    this.logger.debug('CloudWatch connector start skipped in foundation phase');
  }
}
