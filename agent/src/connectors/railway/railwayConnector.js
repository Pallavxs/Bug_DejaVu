import { LOG_SOURCES } from '@btm/shared';
import { BaseConnector } from '../baseConnector.js';

/**
 * Prepared Railway log connector interface.
 * Will connect to Railway GraphQL/log streaming API in a future phase.
 */
export class RailwayConnector extends BaseConnector {
  constructor({ logger }) {
    super({ source: LOG_SOURCES.RAILWAY, logger });
  }

  async connect() {
    this.logger.info('Railway connector is prepared (stub) — awaiting API token configuration');
    this.connected = false;
  }

  async start() {
    this.logger.debug('Railway connector start skipped in foundation phase');
  }
}
