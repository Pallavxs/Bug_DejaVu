const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(service = 'btm-ai-worker', level = process.env.LOG_LEVEL || 'info') {
  const minLevel = LEVELS[level] ?? LEVELS.info;

  function write(lvl, message, context = {}) {
    if ((LEVELS[lvl] ?? LEVELS.info) < minLevel) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level: lvl,
      service,
      message,
      ...context
    };
    const stream = lvl === 'error' ? console.error : console.log;
    stream(JSON.stringify(entry));
  }

  return {
    debug: (msg, ctx) => write('debug', msg, ctx),
    info: (msg, ctx) => write('info', msg, ctx),
    warn: (msg, ctx) => write('warn', msg, ctx),
    error: (msg, ctx) => write('error', msg, ctx)
  };
}
