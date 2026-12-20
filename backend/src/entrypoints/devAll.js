import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..', '..');
const logger = createLogger('btm-dev-runner', process.env.LOG_LEVEL || 'info');

const PROCESSES = [
  {
    name: 'api',
    script: 'src/entrypoints/apiServer.js',
    env: {
      ENABLE_LOCAL_AI_WORKER: process.env.ENABLE_LOCAL_AI_WORKER || 'true'
    }
  },
  {
    name: 'collectors',
    script: 'src/entrypoints/collectors.js',
    env: {}
  },
  {
    name: 'ai-worker',
    script: 'src/entrypoints/aiWorker.js',
    env: {}
  }
];

export function startDevAll() {
  const children = new Map();
  let shuttingDown = false;

  logger.info('Starting Bug_DejaVu backend runtime (API server, collectors, AI worker)');

  for (const spec of PROCESSES) {
    const child = spawn(
      process.execPath,
      ['--env-file-if-exists=.env', spec.script],
      {
        cwd: backendRoot,
        env: { ...process.env, ...spec.env },
        stdio: 'inherit'
      }
    );

    children.set(spec.name, child);
    logger.info('Spawned backend process', { process: spec.name, pid: child.pid });

    child.on('exit', (code, signal) => {
      children.delete(spec.name);
      if (!shuttingDown && code !== 0) {
        logger.error('Backend child process exited unexpectedly', {
          process: spec.name,
          code,
          signal
        });
      } else {
        logger.info('Backend child process stopped', {
          process: spec.name,
          code,
          signal
        });
      }
    });

    child.on('error', (err) => {
      logger.error('Failed to start backend child process', {
        process: spec.name,
        message: err.message
      });
    });
  }

  function shutdown(signal = 'SIGTERM') {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down all backend processes', { signal });
    for (const [name, child] of children.entries()) {
      if (!child.killed) {
        logger.info('Stopping child process', { process: name });
        child.kill('SIGTERM');
      }
    }
    setTimeout(() => {
      for (const child of children.values()) {
        if (!child.killed) child.kill('SIGKILL');
      }
      process.exit(0);
    }, 3000).unref();
  }

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('exit', () => {
    for (const child of children.values()) {
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore already exited child
        }
      }
    }
  });

  return { children, shutdown };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startDevAll();
}
