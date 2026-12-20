import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAgent } from '../collectors/index.js';

export { startAgent, startAgent as startCollectors };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startAgent();
}
