import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { EngineConfig } from './engine-rpc.js';

const windows = process.platform === 'win32';
const codexName = windows ? 'codex.exe' : 'codex';
// 010 的协议适配只覆盖 0.153.4。固定官方入口字节，绝不读取或解释 npm 生成的批处理内容。
const npmEntrySha = '61b0194f3bb6534439c8d26a3ed57d0805f84b884588b761795323eeb92fcf70';
const windowsX64Release = {
  bytes: 295408944n,
  sha256: '444a3f0008050605cae73cd9b7a2dcac61294062dfaab56dd20430fd6498518b',
};
let lastVerifiedNative: string | undefined;
export interface EngineProgram extends EngineConfig {
  npmEntry?: string;
  fileIdentity: string;
  preserveBillingIdentity: boolean;
}

function samePath(a: string, b: string) {
  return path.relative(a, b) === '';
}
function inside(root: string, item: string) {
  const rel = path.relative(root, item);
  return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
function localAbsolute(name: string) {
  if (
    !path.isAbsolute(name) ||
    name.includes('\0') ||
    name.split(/[\\/]/).some((s) => s === '..' || s === '.')
  )
    return false;
  return !windows || (/^[a-z]:[\\/]/i.test(name) && !name.slice(2).includes(':'));
}
function physical(name: string) {
  if (!localAbsolute(name)) throw Error('ENGINE_INVALID_EXECUTABLE');
  const actual = realpathSync.native(name);
  const expected = path.normalize(name);
  if (!samePath(actual, expected) || (windows && actual.toLowerCase() !== expected.toLowerCase()))
    throw Error('ENGINE_INVALID_EXECUTABLE');
  return actual;
}
function inspectNative(name: string, publishedNpm = false) {
  const fd = openSync(name, 'r');
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size < 64n || (!windows && !(stat.mode & 0o111n)))
      throw Error('ENGINE_INVALID_EXECUTABLE');
    const bytes = Buffer.alloc(64);
    if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) throw Error('ENGINE_INVALID_EXECUTABLE');
    if (windows) {
      const offset = bytes.readUInt32LE(60);
      if (
        bytes.readUInt16LE() !== 0x5a4d ||
        offset < 64 ||
        BigInt(offset + 4) > stat.size ||
        readSync(fd, bytes, 0, 4, offset) !== 4 ||
        bytes.readUInt32LE() !== 0x4550
      )
        throw Error('ENGINE_INVALID_EXECUTABLE');
    } else if (
      ![0x7f454c46, 0xcafebabe, 0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(bytes.readUInt32BE())
    ) {
      throw Error('ENGINE_INVALID_EXECUTABLE');
    }
    const identity = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    if (publishedNpm && identity !== lastVerifiedNative) {
      if (process.arch !== 'x64' || stat.size !== windowsX64Release.bytes)
        throw Error('ENGINE_RELEASE_UNVERIFIED');
      const block = Buffer.allocUnsafe(1024 * 1024);
      const hash = createHash('sha256');
      for (let offset = 0; BigInt(offset) < stat.size; ) {
        const count = readSync(fd, block, 0, block.length, offset);
        if (!count) throw Error('ENGINE_RELEASE_UNVERIFIED');
        hash.update(block.subarray(0, count));
        offset += count;
      }
      if (
        hash.digest('hex') !== windowsX64Release.sha256 ||
        fstatSync(fd, { bigint: true }).ctimeNs !== stat.ctimeNs
      )
        throw Error('ENGINE_RELEASE_UNVERIFIED');
      lastVerifiedNative = identity;
    }
    return identity;
  } finally {
    closeSync(fd);
  }
}

function fixedFile(root: string, relative: string, limit: number) {
  const file = physical(path.join(root, relative));
  const st = lstatSync(file);
  if (!st.isFile() || st.nlink !== 1 || st.size > limit) throw Error('ENGINE_INVALID_EXECUTABLE');
  return { file, bytes: readFileSync(file) };
}

export function resolveEngine(
  config: EngineConfig,
  fromHost: boolean,
  workspaces: Iterable<string>,
): EngineProgram | undefined {
  try {
    const executable = physical(config.executable);
    // 010 的明确宿主配置已由部署者批准。自动或手选的路径不能来自工具可写的项目。
    const grants = fromHost ? [] : Array.from(workspaces);
    if (grants.some((root) => inside(root, executable))) return;
    const base = path.basename(executable).toLowerCase();
    if (windows && base === 'codex.cmd') {
      if (!lstatSync(executable).isFile()) return;
      const root = path.join(path.dirname(executable), 'node_modules', '@openai', 'codex');
      if (grants.some((grant) => inside(grant, root) || inside(root, grant))) return;
      const manifest = JSON.parse(fixedFile(root, 'package.json', 64 * 1024).bytes.toString('utf8'));
      if (
        manifest.name !== '@openai/codex' ||
        manifest.version !== '0.153.4' ||
        manifest.bin?.codex !== 'bin/codex.js'
      )
        return;
      const { file, bytes } = fixedFile(root, 'bin/codex.js', 128 * 1024);
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (hash !== npmEntrySha) return;
      const triple = { x64: 'x86_64', arm64: 'aarch64' }[process.arch as 'x64' | 'arm64'];
      if (!triple) return;
      let vendor = path.join(root, 'vendor');
      let dependency: string | undefined;
      try {
        dependency = createRequire(file).resolve('@openai/codex-win32-' + process.arch + '/package.json');
      } catch {
        /* 某些正式发行包把同一份原生程序直接放在 vendor。 */
      }
      if (dependency) {
        const manifestFile = physical(dependency);
        if (!inside(path.join(path.dirname(executable), 'node_modules'), manifestFile)) return;
        vendor = path.join(path.dirname(manifestFile), 'vendor');
      }
      const native = physical(path.join(vendor, triple + '-pc-windows-msvc', 'bin', 'codex.exe'));
      if (grants.some((grant) => inside(grant, native))) return;
      return {
        ...config,
        executable,
        npmEntry: file,
        fileIdentity: hash + ':' + inspectNative(native, true),
        preserveBillingIdentity: false,
      };
    }
    if (!(fromHost ? !windows || base.endsWith('.exe') : base === codexName)) return;
    if (/^(?:cmd|powershell|pwsh|wscript|cscript|mshta|bash|sh|zsh)(?:\.exe)?$/i.test(base)) return;
    return {
      ...config,
      executable,
      fileIdentity: inspectNative(executable),
      preserveBillingIdentity: fromHost,
    };
  } catch {
    return;
  }
}

export function discoverEngine(model: string, workspaces: Iterable<string>): EngineProgram | undefined {
  const env = process.env;
  const grants = Array.from(workspaces);
  const dirs = (env.PATH ?? '').split(path.delimiter).filter(localAbsolute);
  const roots = windows
    ? [
        env.ProgramFiles,
        env['ProgramFiles(x86)'],
        env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'),
        env.APPDATA && path.join(env.APPDATA, 'npm'),
        path.dirname(process.execPath),
      ]
    : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', path.dirname(process.execPath)];
  const allowed = roots.filter((s): s is string => !!s && localAbsolute(s));
  const fallback = windows && env.APPDATA && path.join(env.APPDATA, 'npm');
  if (fallback && localAbsolute(fallback)) dirs.push(fallback);
  for (const dir of new Set(dirs)) {
    const trusted = allowed.some((root) => inside(root, dir));
    // 非标准 npm 全局目录也可能在 PATH 上。这里仅接受双摘要匹配的官方包，不启动同名 EXE。
    const names = trusted ? (windows ? [codexName, 'codex.cmd'] : [codexName]) : windows ? ['codex.cmd'] : [];
    for (const name of names) {
      const program = resolveEngine({ executable: path.join(dir, name), model }, false, grants);
      if (program) return program;
    }
  }
}
