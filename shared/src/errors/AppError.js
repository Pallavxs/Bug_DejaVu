export class AppError extends Error {
  /**
   * @param {string} message
   * @param {{ statusCode?: number, code?: string, details?: unknown }} [options]
   */
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', details = null } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, { statusCode: 400, code: 'VALIDATION_ERROR', details });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, { statusCode: 401, code: 'AUTHENTICATION_ERROR' });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, { statusCode: 404, code: 'NOT_FOUND' });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = 'Payload exceeds allowed size limit', details = null) {
    super(message, { statusCode: 413, code: 'PAYLOAD_TOO_LARGE', details });
  }
}

export class ExternalServiceError extends AppError {
  constructor(message = 'External service failure', details = null) {
    super(message, { statusCode: 502, code: 'EXTERNAL_SERVICE_ERROR', details });
  }
}
