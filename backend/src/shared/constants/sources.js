export const LOG_SOURCES = Object.freeze({
  DOCKER: 'docker',
  RAILWAY: 'railway',
  CLOUDWATCH: 'cloudwatch'
});

export const ALLOWED_LOG_SOURCES = Object.freeze(Object.values(LOG_SOURCES));
