import { mkdirSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveTestRoot } from './portable-paths.mjs';
import { createPrivateTestDirectory } from './test-private-directory.mjs';

const parent = resolveTestRoot('test-homes');
mkdirSync(parent, { recursive: true });
const home = createPrivateTestDirectory(parent, 'run-');
const env = {};
const inherit = new Set([
  'path',
  'systemroot',
  'windir',
  'systemdrive',
  'comspec',
  'pathext',
  'programfiles',
  'programfiles(x86)',
  'programdata',
  'number_of_processors',
  'processor_architecture',
  'lang',
  'ci',
  'hlhaya_porta_build_root',
  'hlhaya_porta_cache_root',
  'hlhaya_porta_electron',
  'hlhaya_porta_ffmpeg_dir',
  'hlhaya_porta_aoci_path',
  'hlhaya_porta_test_aoci',
  'pnpm_config_store_dir',
]);
for (const [k, v] of Object.entries(process.env)) if (inherit.has(k.toLowerCase())) env[k] = v;
for (const [key, sub] of Object.entries({
  HOME: 'home',
  USERPROFILE: 'home',
  // Windows PowerShell 5.1 resolves known folders under USERPROFILE when a child rebuilds its environment.
  APPDATA: 'home/AppData/Roaming',
  LOCALAPPDATA: 'home/AppData/Local',
  CODEX_HOME: 'codex',
  XDG_CONFIG_HOME: 'xdg',
  XDG_CACHE_HOME: 'cache',
  PNPM_HOME: 'pnpm',
  TEMP: 'tmp',
  TMP: 'tmp',
  HLHAYA_PORTA_TEST_ROOT: 'tests',
  HLHAYA_PORTA_CLI_HOME: 'home',
  npm_config_cache: 'cache/npm',
})) {
  env[key] = path.join(home, sub);
  mkdirSync(env[key], { recursive: true });
}
// Direct PowerShell test helpers can also skip their asynchronous module cache entirely.
if (process.platform === 'win32') env.PSModuleAnalysisCachePath = 'NUL';
// An isolated test run may validate dependencies but must never re-install into a live worktree.
env.pnpm_config_verify_deps_before_run = 'error';
env.GIT_CONFIG_GLOBAL = path.join(home, 'home', '.gitconfig');
env.GIT_CONFIG_NOSYSTEM = '1';
env.npm_config_userconfig = path.join(home, 'home', '.npmrc');
const pnpm = process.env.npm_execpath;
if (!pnpm || !path.isAbsolute(pnpm)) throw Error('请从 pnpm test 运行');
const native = /\.exe$/i.test(pnpm);
try {
  const result = spawnSync(
    native ? pnpm : process.execPath,
    [...(native ? [] : [pnpm]), 'run', 'test:workspace'],
    { env, stdio: 'inherit', windowsHide: true },
  );
  process.exitCode = result.status ?? 1;
} finally {
  const target = realpathSync(home);
  if (path.dirname(target) !== realpathSync(parent) || !path.basename(target).startsWith('run-'))
    throw Error('测试目录校验失败');
  rmSync(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
