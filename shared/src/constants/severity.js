export const SEVERITY_LEVELS = Object.freeze({
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
  FATAL: 'fatal'
});

export const ALLOWED_SEVERITY_LEVELS = Object.freeze(Object.values(SEVERITY_LEVELS));

export const SEVERITY_RANK = Object.freeze({
  [SEVERITY_LEVELS.DEBUG]: 10,
  [SEVERITY_LEVELS.INFO]: 20,
  [SEVERITY_LEVELS.WARN]: 30,
  [SEVERITY_LEVELS.ERROR]: 40,
  [SEVERITY_LEVELS.FATAL]: 50
});
