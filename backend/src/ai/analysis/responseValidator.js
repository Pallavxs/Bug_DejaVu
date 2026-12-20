import { ValidationError, validateAiAnalysisResponse } from '../../shared/index.js';

export function parseAndValidateAiResponse(
  rawText,
  { incidentId, model, provider = 'ollama', validEventIds = null }
) {
  let parsed;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  } catch {
    throw new ValidationError('AI provider returned non-JSON output');
  }

  return validateAiAnalysisResponse(
    {
      ...parsed,
      incidentId,
      model,
      provider
    },
    { validEventIds }
  );
}
