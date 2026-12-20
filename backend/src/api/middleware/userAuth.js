import { AppError, AuthenticationError, NotFoundError } from '../../shared/index.js';

/**
 * Extract authenticated Cognito/OIDC user context from API Gateway HTTP API JWT authorizer claims.
 * Fails closed in production when requireUserAuth is true.
 */
export function extractUserContext(event, { requireUserAuth = false } = {}) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims || null;
  const sub = typeof claims?.sub === 'string' && claims.sub.trim() !== '' ? claims.sub.trim() : null;

  if (!sub) {
    if (requireUserAuth) {
      throw new AuthenticationError('Valid Cognito/OIDC JWT token is required');
    }
    return { authenticated: false, userId: 'local-dev-user', email: null };
  }

  return {
    authenticated: true,
    userId: sub,
    email: typeof claims.email === 'string' ? claims.email : null
  };
}

/**
 * Enforce project-level ownership isolation so users cannot access another user's
 * logs, incidents, agents, or analysis results by guessing IDs.
 */
export function assertProjectOwnership(project, userContext, auditLogger = null, resource = '') {
  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (!userContext?.authenticated) {
    return;
  }

  if (!project.ownerId || project.ownerId !== userContext.userId) {
    auditLogger?.record?.('OWNERSHIP_DENIED', {
      actorId: userContext.userId,
      resource: resource || `project:${project.projectId}`,
      outcome: 'denied',
      reason: 'Project ownerId mismatch'
    });
    throw new AppError('Forbidden: you do not have access to this project', {
      statusCode: 403,
      code: 'FORBIDDEN'
    });
  }
}
