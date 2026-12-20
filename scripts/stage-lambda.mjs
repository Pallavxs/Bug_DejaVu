import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'infrastructure', '.build', 'backend');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// Copy self-contained backend/src (including ai/ and shared/), excluding collectors/ and entrypoints/
fs.cpSync(path.join(root, 'backend', 'src'), path.join(outDir, 'src'), {
  recursive: true,
  filter: (srcPath) => {
    const rel = path.relative(path.join(root, 'backend', 'src'), srcPath).replace(/\\/g, '/');
    return (
      rel !== 'collectors' &&
      !rel.startsWith('collectors/') &&
      rel !== 'entrypoints' &&
      !rel.startsWith('entrypoints/')
    );
  }
});

const backendPkg = JSON.parse(fs.readFileSync(path.join(root, 'backend', 'package.json'), 'utf8'));
if (backendPkg.dependencies) {
  delete backendPkg.dependencies.dockerode;
}
fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(backendPkg, null, 2));

console.log(`Staged Lambda bundle at ${outDir}`);
