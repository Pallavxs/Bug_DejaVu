import crypto from 'node:crypto';
import { NotFoundError, ValidationError, validateAiAnalysisResponse } from '../../shared/index.js';
import { assertProjectOwnership } from '../../api/middleware/userAuth.js';

export function createAnalysisResultService({ dynamoRepository, config, logger, auditLogger = null }) {
  const useMemory = config.useLocalMemoryFallback && !config.isProduction;
  const projectsTable = useMemory ? '' : config.dynamoProjectsTable;
  const incidentsTable = useMemory ? '' : config.dynamoIncidentsTable;
  const resultsTable = useMemory ? '' : config.dynamoAnalysisResultsTable;

  return {
    async submitAnalysisResult(incidentId, payload) {
      if (!incidentId) {
        throw new ValidationError('incidentId path parameter is required');
      }

      if (payload?.incidentId && payload.incidentId !== incidentId) {
        throw new ValidationError('Payload incidentId does not match path parameter');
      }

      const validated = validateAiAnalysisResponse({
        ...payload,
        incidentId
      });

      const incident = await dynamoRepository.getIncidentById(incidentsTable, incidentId);
      if (!incident) {
        throw new NotFoundError(`Incident "${incidentId}" not found`);
      }

      const analysisId =
        typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim() !== ''
          ? payload.idempotencyKey.trim()
          : typeof payload.analysisId === 'string' && payload.analysisId.trim() !== ''
            ? payload.analysisId.trim()
            : crypto
                .createHash('sha256')
                .update(`${incidentId}:${validated.model}:${validated.generatedAt}`)
                .digest('hex')
                .slice(0, 24);

      const record = {
        incidentId,
        analysisId,
        projectId: incident.projectId,
        ...validated,
        status: 'completed',
        ...(payload.jobId ? { jobId: String(payload.jobId) } : {}),
        ...(payload.correlationId ? { correlationId: String(payload.correlationId) } : {}),
        ...(typeof payload.latencyMs === 'number' ? { latencyMs: payload.latencyMs } : {}),
        ...(typeof payload.retryCount === 'number' ? { retryCount: payload.retryCount } : {}),
        ...(typeof payload.fallbackUsed === 'boolean' ? { fallbackUsed: payload.fallbackUsed } : {}),
        ...(payload.tokenUsage ? { tokenUsage: payload.tokenUsage } : {}),
        receivedAt: new Date().toISOString()
      };

      const saved = await dynamoRepository.putAnalysisResultIdempotent(resultsTable, record);

      if (!saved.duplicate) {
        await dynamoRepository.updateIncidentAnalysisStatus(incidentsTable, {
          projectId: incident.projectId,
          incidentId,
          aiJobStatus: 'completed',
          analysisId,
          model: validated.model
        });
      }

      logger.info('Processed internal AI analysis result submission', {
        incidentId,
        analysisId,
        duplicate: saved.duplicate,
        model: validated.model
      });

      return {
        status: saved.duplicate ? 'duplicate' : 'recorded',
        duplicate: saved.duplicate,
        incidentId,
        analysisId,
        receivedAt: saved.item.receivedAt
      };
    },

    async getAnalysisResults(incidentId, userContext = null) {
      if (!incidentId) {
        throw new ValidationError('incidentId path parameter is required');
      }
      if (userContext?.authenticated) {
        const incident = await dynamoRepository.getIncidentById(incidentsTable, incidentId);
        if (!incident) throw new NotFoundError(`Incident "${incidentId}" not found`);
        const project = await dynamoRepository.getProjectById(projectsTable, incident.projectId);
        assertProjectOwnership(project, userContext, auditLogger, `incident:${incidentId}:analysis`);
      }
      const results = await dynamoRepository.getAnalysisResultsByIncidentId(resultsTable, incidentId);
      return {
        incidentId,
        results,
        latest: results[0] || null,
        count: results.length
      };
    }
  };
}
