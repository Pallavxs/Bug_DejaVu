import { ValidationError, validateAiAnalysisResponse } from '../../shared/index.js';
import { createAiTraceLogger, sanitizeErrorMessage } from '../utils/aiTraceLogger.js';

const WRAPPER_KEYS = ['analysis', 'result', 'response', 'data', 'incidentAnalysis'];

function stripCodeFences(rawText) {
  const trimmed = rawText.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function unwrapCandidateObject(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return parsed;
  }
  if (typeof parsed.summary === 'string' && parsed.summary.trim() !== '') {
    return parsed;
  }
  for (const key of WRAPPER_KEYS) {
    const inner = parsed[key];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      if (typeof inner.summary === 'string' || inner.probableRootCause || inner.evidence) {
        return inner;
      }
    }
  }
  return parsed;
}

export function parseAndValidateAiResponse(
  rawText,
  {
    incidentId,
    model,
    provider = 'ollama',
    validEventIds = null,
    httpStatus = null,
    logger = null,
    correlationId = null,
    jobId = null
  }
) {
  const trace = createAiTraceLogger({
    logger,
    component: 'VALIDATOR',
    baseContext: { correlationId, incidentId, jobId, provider, model }
  });

  const responseType = rawText === null ? 'null' : Array.isArray(rawText) ? 'array' : typeof rawText;
  trace.info('analysis.validation_started', {
    status: 'started',
    responseType,
    ...(httpStatus ? { httpStatus } : {})
  });

  let parsed;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(stripCodeFences(rawText)) : rawText;
  } catch {
    trace.error('analysis.json_parse_failed', {
      status: 'failed',
      responseType,
      ...(httpStatus ? { httpStatus } : {}),
      errorCode: 'VALIDATION_ERROR'
    });
    const err = new ValidationError('AI provider returned non-JSON output');
    err.isSchemaValidationError = true;
    throw err;
  }

  const candidate = unwrapCandidateObject(parsed);
  const parsedKeys =
    candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      ? Object.keys(candidate)
      : [];
  const rawSummary = typeof candidate?.summary === 'string' ? candidate.summary.trim() : '';
  const hasSummary = rawSummary.length > 0;
  const summaryLength = rawSummary.length;

  try {
    const validated = validateAiAnalysisResponse(
      {
        ...(candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : {}),
        incidentId,
        model,
        provider
      },
      { validEventIds }
    );

    trace.info('analysis.validation_completed', {
      status: 'success',
      ...(httpStatus ? { httpStatus } : {}),
      responseType,
      parsedKeys,
      hasSummary,
      summaryLength,
      suggestedFixesCount: validated.suggestedFixes.length,
      relatedServicesCount: validated.relatedServices.length,
      validEvidenceCount: validated.evidence.length
    });

    return validated;
  } catch (err) {
    const invalidCount = Array.isArray(err?.details?.invalidEventIds)
      ? err.details.invalidEventIds.length
      : undefined;

    err.isSchemaValidationError = true;

    trace.error(
      invalidCount ? 'analysis.evidence_validation_failed' : 'analysis.schema_validation_failed',
      {
        status: 'failed',
        ...(httpStatus ? { httpStatus } : {}),
        responseType,
        parsedKeys,
        hasSummary,
        summaryLength,
        errorCode: err?.code || 'VALIDATION_ERROR',
        ...(invalidCount !== undefined ? { invalidEvidenceCount: invalidCount } : {}),
        reason: sanitizeErrorMessage(err)
      }
    );
    throw err;
  }
}
