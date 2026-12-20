export function jsonResponse(statusCode, body, extraHeaders = {}) {
  const allowOrigin = process.env.CORS_ALLOW_ORIGIN || '*';
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': allowOrigin,
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Agent-Key, X-Worker-Key, X-Correlation-Id, X-Request-Id',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  };
}
