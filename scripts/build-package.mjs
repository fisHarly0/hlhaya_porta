import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const fallback =
  process.platform === 'win32' ? 'F:/dev/build/hlhaya_porta' : path.join(tmpdir(), 'hlhaya_porta-build');
const target = path.resolve(
  process.env.HLHAYA_PORTA_BUILD_ROOT || path.join(fallback, path.basename(path.resolve(root))),
);
const built = path.join(target, 'packages', path.basename(process.cwd()));
const dist = path.join(built, 'dist');
mkdirSync(dist, { recursive: true });
function linkDirectory(source, link) {
  mkdirSync(path.dirname(link), { recursive: true });
  if (!existsSync(link)) symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  else if (!lstatSync(link).isSymbolicLink() || realpathSync(link) !== realpathSync(source)) {
    throw new Error('Build directory already belongs to another target: ' + link);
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
  cpSync(source, path.join(built, 'node_modules', name), {
    recursive: true,
    filter: (p) => path.basename(p) !== 'node_modules',
  });
}
console.log(built);
