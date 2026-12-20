import { ValidationError } from '../errors/AppError.js';

const ALLOWED_CONFIDENCE = ['low', 'medium', 'high'];

function normalizeEvidenceList(rawEvidence, validEventIds) {
  if (!Array.isArray(rawEvidence) || rawEvidence.length === 0) {
    throw new ValidationError('AI analysis response requires at least one evidence reference');
  }

  const normalized = rawEvidence.map((item) => {
    if (typeof item === 'string' && item.trim() !== '') {
      return { eventId: item.trim(), excerpt: '' };
    }
    if (item && typeof item === 'object' && typeof item.eventId === 'string' && item.eventId.trim() !== '') {
      return {
        eventId: item.eventId.trim(),
        excerpt: typeof item.excerpt === 'string' ? item.excerpt.trim() : ''
      };
    }
    throw new ValidationError('Each evidence entry must include a valid eventId');
  });

  if (validEventIds) {
    const allowedSet = validEventIds instanceof Set ? validEventIds : new Set(validEventIds);
    const invalid = normalized.filter((e) => !allowedSet.has(e.eventId)).map((e) => e.eventId);
    if (invalid.length > 0) {
      throw new ValidationError(
        `AI analysis referenced unknown eventIds not in retrieved context: ${invalid.join(', ')}`,
        { invalidEventIds: invalid }
      );
    }
  }

  return normalized;
}

function normalizeProbableRootCause(response) {
  const prc = response.probableRootCause;
  if (prc && typeof prc === 'object' && !Array.isArray(prc)) {
    if (typeof prc.statement !== 'string' || prc.statement.trim() === '') {
      throw new ValidationError('probableRootCause requires a non-empty statement');
    }
    const confidence = prc.confidence || 'medium';
    if (!ALLOWED_CONFIDENCE.includes(confidence)) {
      throw new ValidationError(`Invalid probableRootCause confidence "${confidence}"`);
    }
    return {
      statement: prc.statement.trim(),
      confidence,
      reasoning: typeof prc.reasoning === 'string' ? prc.reasoning.trim() : ''
    };
  }

  if (typeof prc === 'string' && prc.trim() !== '') {
    return { statement: prc.trim(), confidence: 'medium', reasoning: '' };
  }

  // Backward compatibility for Phase 1 hypotheses-only shape
  if (Array.isArray(response.hypotheses) && response.hypotheses.length > 0) {
    const first = response.hypotheses[0];
    if (typeof first?.statement === 'string' && ALLOWED_CONFIDENCE.includes(first?.confidence)) {
      return {
        statement: first.statement.trim(),
        confidence: first.confidence,
        reasoning: ''
      };
    }
  }

  throw new ValidationError('AI analysis response requires probableRootCause');
}

/**
 * Validate structured AI investigation output.
 * Root causes are explicitly framed as hypotheses backed by verified log eventIds.
 * @param {Record<string, unknown>} response
 * @param {{ validEventIds?: Set<string> | string[] | null }} [options]
 */
export function validateAiAnalysisResponse(response, { validEventIds = null } = {}) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new ValidationError('AI analysis response must be a JSON object');
  }

  if (typeof response.incidentId !== 'string' || response.incidentId.trim() === '') {
    throw new ValidationError('AI analysis response requires a non-empty incidentId');
  }

  if (typeof response.summary !== 'string' || response.summary.trim() === '') {
    throw new ValidationError('AI analysis response requires a non-empty summary');
  }

  const probableRootCause = normalizeProbableRootCause(response);

  // Support either top-level evidence array or hypotheses[0].evidence
  const rawEvidence = Array.isArray(response.evidence)
    ? response.evidence
    : Array.isArray(response.hypotheses?.[0]?.evidence)
      ? response.hypotheses[0].evidence
      : null;
  const evidence = normalizeEvidenceList(rawEvidence, validEventIds);

  const suggestedFixes = Array.isArray(response.suggestedFixes)
    ? response.suggestedFixes
    : Array.isArray(response.suggestedActions)
      ? response.suggestedActions
      : null;
  if (!suggestedFixes) {
    throw new ValidationError('AI analysis response requires a suggestedFixes array');
  }

  const relatedServices = Array.isArray(response.relatedServices)
    ? response.relatedServices
    : Array.isArray(response.affectedServices)
      ? response.affectedServices
      : null;
  if (!relatedServices) {
    throw new ValidationError('AI analysis response requires a relatedServices array');
  }

  const limitations = Array.isArray(response.limitations)
    ? response.limitations
    : Array.isArray(response.hypotheses)
      ? []
      : null;
  if (!limitations) {
    throw new ValidationError('AI analysis response requires a limitations array');
  }

  const timeline = Array.isArray(response.timeline)
    ? response.timeline
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          timestamp: typeof item.timestamp === 'string' ? item.timestamp : '',
          service: typeof item.service === 'string' ? item.service : '',
          summary: typeof item.summary === 'string' ? item.summary : ''
        }))
        .filter((item) => item.summary !== '')
    : [];

  return {
    incidentId: response.incidentId.trim(),
    summary: response.summary.trim(),
    probableRootCause,
    evidence,
    suggestedFixes: suggestedFixes.map((s) => String(s)),
    relatedServices: relatedServices.map((s) => String(s)),
    limitations: limitations.map((s) => String(s)),
    ...(timeline.length > 0 ? { timeline } : {}),
    hypotheses: Array.isArray(response.hypotheses)
      ? response.hypotheses
      : [
          {
            statement: probableRootCause.statement,
            confidence: probableRootCause.confidence,
            evidence: evidence.map((e) => e.eventId)
          }
        ],
    model: typeof response.model === 'string' ? response.model : 'unknown',
    provider: typeof response.provider === 'string' ? response.provider : 'ollama',
    generatedAt: response.generatedAt ?? new Date().toISOString()
  };
}
