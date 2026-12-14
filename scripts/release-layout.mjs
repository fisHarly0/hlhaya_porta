import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [buildRoot, portable, includes] = process.argv.slice(2);
if (!buildRoot || !portable || !includes) throw new Error('Expected physical build, portable and installer include directories');
const repo = fileURLToPath(new URL('../', import.meta.url));
const version = readFileSync(path.join(repo, 'VERSION'), 'utf8').trim();
const {build,version:registered}=JSON.parse(readFileSync(path.join(repo,'versions.json'),'utf8')).desktop.at(-1);
if (version!==registered) throw new Error('Unregistered package version');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const app = path.join(portable, 'resources', 'app');
const modules = path.join(app, 'node_modules');
const installed = new Map();

function safeTree(source, dest, published = false) {
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error('Release input contains a link: ' + source);
  if (stat.isDirectory()) {
    mkdirSync(dest, { recursive: true });
    for (const name of readdirSync(source)) {
      if (name === 'node_modules' || (published && /\.(?:map|d\.ts)$/.test(name))) continue;
      safeTree(path.join(source, name), path.join(dest, name), published);
    }
  } else if (stat.isFile()) copyFileSync(source, dest);
  else throw new Error('Unsupported release input ' + source);
}

function stagePackage(label) {
  const source = path.join(buildRoot, 'packages', label);
  const manifest = json(path.join(source, 'package.json'));
  if (manifest.name !== '@hlhaya-porta/' + label || manifest.version !== version)
    throw new Error('Rebuild workspace package ' + label + ' at ' + version);
  const dest = path.join(modules, manifest.name);
  safeTree(path.join(source, 'dist'), path.join(dest, 'dist'), true);
  const { name, type, main, exports, bin, dependencies } = manifest;
  save(path.join(dest, 'package.json'), { name, version, type, main, exports, bin });
  for (const [dep, required] of Object.entries(dependencies || {})) {
    if (required.startsWith('workspace:')) continue;
    const dir = path.join(source, 'node_modules', dep);
    const actual = json(path.join(dir, 'package.json'));
    if (actual.name !== dep || actual.version !== required || Object.keys(actual.dependencies || {}).length)
      throw new Error('Unsupported release dependency ' + dep);
    if (installed.has(dep) && installed.get(dep) !== required) throw new Error('Conflicting dependency ' + dep);
    if (!installed.has(dep)) safeTree(dir, path.join(modules, dep));
    installed.set(dep, required);
  }
  return manifest;
}

for (const item of readdirSync(path.join(repo, 'packages'), { withFileTypes: true }))
  if (item.isDirectory() && existsSync(path.join(repo, 'packages', item.name, 'package.json'))) stagePackage(item.name);
stagePackage('desktop');
const cliMain = path.join(modules, '@hlhaya-porta', 'cli', 'dist', 'main.js');
if (!existsSync(cliMain)) throw new Error('Missing companion CLI in the release build');
writeFileSync(path.join(portable, 'porta.cmd'), [
  '@echo off', 'setlocal', 'set "ELECTRON_RUN_AS_NODE=1"',
  '"%~dp0Porta.exe" "%~dp0resources\\app\\node_modules\\@hlhaya-porta\\cli\\dist\\main.js" %*',
  'exit /b %errorlevel%', '',
].join('\r\n'));
const ui = path.join(modules, '@hlhaya-porta', 'web', 'dist');
safeTree(path.join(buildRoot, 'packages', 'web', 'dist'), ui);
if (!existsSync(path.join(ui, 'index.html'))) throw new Error('Formal workbench missing');
save(path.join(app, 'package.json'), {
  name: 'hlhaya-porta', productName: 'hlhaya porta', version, private: true, type: 'module',
  main: 'node_modules/@hlhaya-porta/desktop/dist/main.js',
});
const notices = path.join(portable, 'notices');
mkdirSync(notices);
for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md'])
  copyFileSync(path.join(repo, name), path.join(notices, name));
const webRequire = createRequire(path.join(repo, 'apps', 'web', 'package.json'));
const domRequire = createRequire(webRequire.resolve('react-dom/package.json'));
for (const name of ['react', 'react-dom', 'scheduler']) {
  const source = path.dirname((name === 'scheduler' ? domRequire : webRequire).resolve(name + '/package.json'));
  copyFileSync(path.join(source, 'LICENSE'), path.join(notices, name + '-LICENSE.txt'));
}
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
function walk(root, rel = '', result = { files: [], dirs: [] }) {
  for (const name of readdirSync(path.join(root, rel)).sort()) {
    if (/[$"\r\n*?]/.test(name)) throw new Error('Unsupported NSIS path: ' + name);
    const relative = path.join(rel, name);
    const file = path.join(root, relative);
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error('Release payload contains a link: ' + relative);
    if (stat.isDirectory()) {
      result.dirs.push(relative);
      walk(root, relative, result);
    } else if (stat.isFile() && stat.nlink === 1) {
      result.files.push({ path: relative.split(path.sep).join('/'), bytes: stat.size, sha256: sha(file) });
    } else throw new Error('Release payload contains a non-regular or hard-linked file: ' + relative);
  }
  return result;
}
const { files, dirs } = walk(portable);
save(path.join(portable, 'release-files.json'), { version, build, platform: 'win32-x64', files });
const nsisPath = (p) => p.replaceAll('/', '\\');
const owned = [...files.map((x) => x.path), 'release-files.json'];
const commands = owned.flatMap((p) => {
  const target = '"$INSTDIR\\' + nsisPath(p) + '"';
  return ['Delete ' + target, 'IfFileExists ' + target + ' uninstall_failed'];
});
for (const dir of dirs.reverse()) commands.push('RMDir "$INSTDIR\\' + dir + '"');
mkdirSync(includes, { recursive: true });
writeFileSync(path.join(includes, 'release-delete.nsh'), commands.join('\n') + '\n');
const links = dirs.map((p) => '!insertmacro RejectReparse "$INSTDIR\\' + p + '"');
writeFileSync(path.join(includes, 'release-guard.nsh'), links.join('\n') + '\n');
console.log(files.length + ' regular, individually hashed payload files at ' + version);
