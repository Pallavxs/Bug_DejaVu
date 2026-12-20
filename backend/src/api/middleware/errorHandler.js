import { AppError } from '../../shared/index.js';
import { jsonResponse } from '../httpResponse.js';

export function handleHandlerError(err, logger) {
  if (err instanceof AppError) {
    logger?.warn?.('Request failed with application error', {
      code: err.code,
      statusCode: err.statusCode,
      message: err.message
    });
    return jsonResponse(err.statusCode, {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {})
      }
    });
  }

  logger?.error?.('Unhandled error in Lambda handler', {
    message: err?.message,
    stack: err?.stack
  });

  return jsonResponse(500, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected internal error occurred'
    }
  });
}
