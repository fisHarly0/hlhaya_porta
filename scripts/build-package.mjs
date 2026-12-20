import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveBuildRoot } from './portable-paths.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const target = resolveBuildRoot(root);
const built = path.join(target, 'packages', path.basename(process.cwd()));
const dist = path.join(built, 'dist');
mkdirSync(dist, { recursive: true });
function removeLinkOnly(link) {
  if (process.platform === 'win32') rmdirSync(link);
  else unlinkSync(link);
}
function linkDirectory(source, link) {
  mkdirSync(path.dirname(link), { recursive: true });
  let stat = null;
  try {
    stat = lstatSync(link);
  } catch {
    stat = null;
  }
  if (!stat) {
    symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
    return;
  }
  if (!stat.isSymbolicLink()) {
    throw new Error('Build directory already exists as a real directory: ' + link);
  }
  let current = null;
  try {
    current = realpathSync(link);
  } catch {
    current = null;
  }
  if (current !== realpathSync(source)) {
    removeLinkOnly(link);
    symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  }
}
linkDirectory(dist, path.resolve('dist'));
const result = spawnSync(
  process.execPath,
  [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json'],
  { stdio: 'inherit' },
);
if (result.status !== 0) process.exit(result.status ?? 1);
writeFileSync(path.join(built, 'package.json'), JSON.stringify(manifest, null, 2));
linkDirectory(built, path.join(target, 'node_modules', manifest.name));
for (const [name, version] of Object.entries(manifest.dependencies || {})) {
  if (version.startsWith('workspace:')) continue;
  // 当前两个外部运行时依赖均为纯 JS 且无传递依赖。遇到新依赖先显式扩展打包规则。
  const source = realpathSync(path.resolve('node_modules', name));
  const external = JSON.parse(readFileSync(path.join(source, 'package.json'), 'utf8'));
  if (Object.keys(external.dependencies || {}).length)
    throw new Error('Runtime dependency needs transitive packaging: ' + name);
  const destination = path.join(built, 'node_modules', name);
  const receipt=path.join(built, '.runtime-'+name.replaceAll('/','_')+'.sha256');
  const identity=createHash('sha256').update(external.name+'@'+external.version+'\n')
    .update(readFileSync(path.join(root,'pnpm-lock.yaml'))).digest('hex');
  if(existsSync(path.join(destination,'package.json')) && existsSync(receipt) && readFileSync(receipt,'utf8')===identity) continue;
  if (process.platform === 'win32') {
    // 冻结依赖含大量小文件。按大小和时间增量复制，保留裸 Node 产物的独立性。
    const copy = spawnSync(path.join(process.env.SystemRoot, 'System32', 'robocopy.exe'),
      [source, destination, '/E', '/XJ', '/XD', 'node_modules', '/MT:8', '/R:1', '/W:1',
        '/NJH', '/NJS', '/NFL', '/NDL', '/NP'], { windowsHide: true });
    if (copy.status === null || copy.status >= 8) throw Error('Runtime dependency copy failed: ' + name);
  } else {
    cpSync(source, destination, { recursive: true, filter: (p) => path.basename(p) !== 'node_modules' });
  }
  writeFileSync(receipt, identity);
}
console.log(built);
