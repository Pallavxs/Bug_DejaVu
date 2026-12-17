import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'infrastructure', '.build', 'backend');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// Copy backend/src
fs.cpSync(path.join(root, 'backend', 'src'), path.join(outDir, 'src'), { recursive: true });

// Copy shared/ into vendor_shared and rewrite @btm/shared dependency for standalone SAM build
const sharedDest = path.join(outDir, 'vendor_shared');
fs.cpSync(path.join(root, 'shared', 'src'), path.join(sharedDest, 'src'), { recursive: true });
fs.copyFileSync(path.join(root, 'shared', 'package.json'), path.join(sharedDest, 'package.json'));

const backendPkg = JSON.parse(fs.readFileSync(path.join(root, 'backend', 'package.json'), 'utf8'));
backendPkg.dependencies['@btm/shared'] = 'file:./vendor_shared';
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(backendPkg, null, 2));

console.log(`Staged Lambda bundle at ${outDir}`);
