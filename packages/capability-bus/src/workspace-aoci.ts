import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { WorkspaceAociStatus } from '@hlhaya-porta/contracts';
import type { Workspace } from './workspace.js';
import { requireOk } from './file-data.js';
import { runProcess } from './process.js';

const count = z.number().int().nonnegative();
const counts = z.object({ missing: count, stale: count, unbaselined: count, orphan: count.optional() });
const statusSchema = z.object({
  root: z.string(),
  index_entries: count,
  layout_mode: z.string().optional(),
  governance: counts.extend({ result: z.string().min(1) }).optional(),
  deep: counts.optional(),
});

// rc2 can migrate a missing locale and write a Legacy fingerprint cache during status.
// Hold the verified config against replacement through command exit; disable the cache for this child only.
// All payload data travels on stdin. Neither the callback nor the workspace can supply PowerShell code or args.
const inspect = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$cfgPath = [IO.Path]::Combine($request.root, '.aoci', 'config.json')
$held = [IO.File]::Open($cfgPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
try {
  if ($held.Length -gt 262144) { exit 12 }
  $reader = [IO.StreamReader]::new($held, [Text.UTF8Encoding]::new($false,$true))
  try {
    $cfg = $reader.ReadToEnd() | ConvertFrom-Json
    if ($cfg.locale -cnotin 'zh-CN','en-US' -or $cfg.version -ne 2 -or $cfg.index_path -cne 'aoci.txt') { exit 12 }
    $env:AOCI_FINGERPRINT_CACHE = 'off'
    $env:GIT_OPTIONAL_LOCKS = '0'
    $env:PATHEXT = '.EXE'
    $aociArgs = @('--repo', $request.root, '--json', 'status')
    if ($request.deep) { $aociArgs += '--deep' }
    & $request.program @aociArgs | ForEach-Object { [Console]::Out.WriteLine($_) }
    exit $LASTEXITCODE
  } finally { $reader.Dispose() }
} finally { $held.Dispose() }
`;
const encoded = Buffer.from(inspect, 'utf16le').toString('base64');

async function metadataJson(root: string, relative: string, limit: number): Promise<unknown> {
  const name = path.join(root, relative);
  const before = await lstat(name, { bigint: true });
  requireOk(
    before.isFile() &&
      !before.isSymbolicLink() &&
      before.nlink === 1n &&
      before.size <= BigInt(limit) &&
      (await realpath(name)) === name,
    'AOCI_UNSAFE_METADATA',
  );
  const file = await open(name, 'r');
  try {
    const opened = await file.stat({ bigint: true });
    requireOk(
      opened.ino === before.ino &&
        opened.dev === before.dev &&
        opened.size === before.size &&
        opened.nlink === 1n &&
        (await realpath(name)) === name,
      'AOCI_UNSAFE_METADATA',
    );
    const buffer = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      requireOk(bytesRead > 0, 'AOCI_INCOMPLETE_METADATA');
      offset += bytesRead;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  } finally {
    await file.close();
  }
}

export async function workspaceAoci(
  workspace: Workspace,
  workspaceId: string,
  program: string | undefined,
  signal: AbortSignal,
): Promise<WorkspaceAociStatus> {
  const base = { workspaceId, rootPath: workspace.root, checkedAt: new Date().toISOString() };
  await workspace.verify();
  const directory = path.join(workspace.root, '.aoci');
  try {
    const entry = await lstat(directory).catch((e) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (!entry) return { ...base, status: 'not_indexed' };
    requireOk(
      entry.isDirectory() && !entry.isSymbolicLink() && (await realpath(directory)) === directory,
      'AOCI_UNSAFE_METADATA',
    );
    requireOk(program && path.isAbsolute(program), 'AOCI_NOT_CONFIGURED');
    const present = new Set<string>();
    for (const file of [
      'aoci.txt',
      'aoci.code.txt',
      'aoci.database.txt',
      'aoci.meta.txt',
      '.aoci/config.json',
      '.aoci/config.local.json',
      '.aoci/baseline.json',
    ]) {
      const name = path.join(workspace.root, file);
      const info = await lstat(name).catch((e) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      if (!info) continue;
      requireOk(
        info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && (await realpath(name)) === name,
        'AOCI_UNSAFE_METADATA',
      );
      present.add(file);
    }
    requireOk(
      ['aoci.txt', '.aoci/config.json', '.aoci/baseline.json'].every((f) => present.has(f)),
      'AOCI_INCOMPLETE_METADATA',
    );
    const configSchema = z.object({
      version: z.literal(2),
      locale: z.enum(['zh-CN', 'en-US']),
      index_path: z.literal('aoci.txt'),
    });
    const baselineSchema = z.object({ version: z.literal(1), files: z.record(z.string(), z.unknown()) });
    configSchema.parse(await metadataJson(workspace.root, '.aoci/config.json', 256 * 1024));
    baselineSchema.parse(await metadataJson(workspace.root, '.aoci/baseline.json', 16 * 1024 * 1024));
    if (present.has('.aoci/config.local.json')) {
      z.object({ index_path: z.literal('aoci.txt').optional() }).parse(
        await metadataJson(workspace.root, '.aoci/config.local.json', 256 * 1024),
      );
    }
    requireOk(process.platform === 'win32' && process.env.SystemRoot, 'AOCI_READONLY_UNAVAILABLE');
    const shell = path.join(
      process.env.SystemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const call = async (deep: boolean) => {
      await workspace.verify();
      const { bytes, code } = await runProcess(
        shell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        workspace.root,
        signal,
        256 * 1024,
        false,
        { input: Buffer.from(JSON.stringify({ program, root: workspace.root, deep })) },
      );
      requireOk(code === 0, 'AOCI_STATUS_FAILED');
      const result = statusSchema.parse(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
      await workspace.verify();
      requireOk(
        path.isAbsolute(result.root) && (await realpath(result.root)) === workspace.root,
        'AOCI_ROOT_MISMATCH',
      );
      return result;
    };
    const compact = await call(false);
    if (compact.layout_mode === 'volumes-v1') {
      const state = compact.governance;
      requireOk(state, 'AOCI_INCOMPLETE_STATUS');
      return {
        ...base,
        status: 'ok',
        source: 'volumes-v1',
        stage: state.result,
        managedFiles: compact.index_entries,
        missing: state.missing,
        stale: state.stale,
        unbaselined: state.unbaselined,
        orphan: state.orphan,
      };
    }
    requireOk(!compact.layout_mode || compact.layout_mode === 'legacy', 'AOCI_UNKNOWN_LAYOUT');
    const deep = await call(true),
      state = deep.deep;
    requireOk(state, 'AOCI_INCOMPLETE_STATUS');
    return {
      ...base,
      status: 'ok',
      source: 'cli-deep',
      stage: state.missing + state.stale + state.unbaselined + (state.orphan ?? 0) ? 'drift' : 'aligned',
      managedFiles: deep.index_entries,
      missing: state.missing,
      stale: state.stale,
      unbaselined: state.unbaselined,
      orphan: state.orphan,
    };
  } catch (e) {
    signal.throwIfAborted();
    const code = (e as { code?: unknown }).code;
    return {
      ...base,
      status: 'unavailable',
      errorCode: typeof code === 'string' && code.startsWith('AOCI_') ? code : 'AOCI_STATUS_FAILED',
    };
  }
}
