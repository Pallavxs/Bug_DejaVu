export function createAuditLogger(logger) {
  return {
    record(action, { actorId = 'anonymous', resource = '', outcome = 'allowed', reason = null } = {}) {
      logger?.info?.('SECURITY_AUDIT', {
        audit: true,
        action,
        actorId,
        resource,
        outcome,
        ...(reason ? { reason } : {})
      });
    }
  };
}
