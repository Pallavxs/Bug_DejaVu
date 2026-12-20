import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAiWorker } from '../ai/index.js';

export { startAiWorker };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startAiWorker();
}
