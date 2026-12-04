#!/usr/bin/env node
import { switchCommand } from './switch.js';
import { realpathSync } from 'node:fs';
import { open, lstat, realpath } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
interface Handshake {
  host: string;
  port: number;
  bootToken: string;
  pid: number;
}
const uuid = (s: string | undefined) => !!s && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
async function discover(file: string): Promise<Handshake> {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat({ bigint: true });
    const visible = await lstat(file, { bigint: true });
    if (visible.isSymbolicLink() || info.dev !== visible.dev || info.ino !== visible.ino)
      throw Error('UNSAFE_HANDSHAKE');
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.nlink !== 1n ||
      info.size > 4096n ||
      path.resolve(await realpath(file)).toLowerCase() !== path.resolve(file).toLowerCase()
    )
      throw Error('UNSAFE_HANDSHAKE');
    if (process.platform === 'win32') {
      const ps = path.join(
        process.env.SystemRoot ?? 'C:/Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      );
      const script = `$ErrorActionPreference='Stop'; $acl=Get-Acl -LiteralPath $env:PORTA_DISCOVERY_FILE;
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;
    if($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid -or !$acl.AreAccessRulesProtected){exit 1};
    $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]));
    if($rules.Count -lt 1 -or @($rules | Where-Object {$_.IdentityReference.Value -ne $sid}).Count){exit 1}`;
      try {
        execFileSync(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
          windowsHide: true,
          stdio: 'ignore',
          env: {
            ...process.env,
            PSModulePath: path.join(
              process.env.SystemRoot ?? 'C:/Windows',
              'System32/WindowsPowerShell/v1.0/Modules',
            ),
            PORTA_DISCOVERY_FILE: file,
          },
        });
      } catch {
        throw Error('UNSAFE_HANDSHAKE_ACL');
      }
    } else if ((info.mode & 0o077n) !== 0n || Number(info.uid) !== process.getuid?.())
      throw Error('UNSAFE_HANDSHAKE_ACL');
    const after = await lstat(file, { bigint: true });
    if (
      after.dev !== info.dev ||
      after.ino !== info.ino ||
      after.size !== info.size ||
      after.isSymbolicLink()
    )
      throw Error('UNSAFE_HANDSHAKE');
    const bytes = Buffer.alloc(4097);
    const read = await handle.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== Number(info.size)) throw Error('UNSAFE_HANDSHAKE');
    const h = JSON.parse(bytes.subarray(0, read.bytesRead).toString('utf8'));
    if (
      h.host !== '127.0.0.1' ||
      !Number.isInteger(h.port) ||
      h.port < 1 ||
      h.port > 65535 ||
      !Number.isInteger(h.pid) ||
      h.pid <= 0 ||
      typeof h.bootToken !== 'string' ||
      h.bootToken.length < 16 ||
      h.bootToken.length > 1024
    )
      throw Error('INVALID_HANDSHAKE');
    process.kill(h.pid, 0);
    return h;
  } finally {
    await handle.close();
  }
}
async function connectManagement() {
  const file =
    process.env.HLHAYA_PORTA_HANDSHAKE ??
    path.join(
      process.env.HLHAYA_PORTA_PROFILE_DIR ?? path.join(process.env.APPDATA ?? homedir(), 'hlhaya_porta'),
      'runtime.json',
    );
  let h: Handshake;
  try {
    h = await discover(file);
  } catch (e) {
    if (
      (e as NodeJS.ErrnoException).code !== 'ENOENT' ||
      process.env.HLHAYA_PORTA_HANDSHAKE ||
      process.env.HLHAYA_PORTA_PROFILE_DIR
    )
      throw e;
    h = await discover(path.join(process.env.LOCALAPPDATA ?? homedir(), 'hlhaya_porta', 'runtime.json'));
  }
  return async (p: string, data?: object, signal?: AbortSignal) => {
    const res = await fetch('http://127.0.0.1:' + h.port + p, {
      method: data ? 'POST' : 'GET',
      headers: { 'X-Porta-Token': h.bootToken, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
      redirect: 'error',
      signal: AbortSignal.any([
        AbortSignal.timeout(p.endsWith('/extensions/aoci') || p === '/api/mcp/call' ? 75000 : 15000),
        ...(signal ? [signal] : []),
      ]),
    });
    const e = await res.json();
    if (!res.ok || !object(e) || e.ok !== true || !('data' in e)) {
      const code = object(e) && object(e.error) && e.error.code;
      throw Error(
        p.startsWith('/api/mcp/') && typeof code === 'string' && /^[A-Z_]{2,60}$/.test(code)
          ? code
          : 'DAEMON_REQUEST_FAILED',
      );
    }
    if (p === '/api/mcp/call') {
      const binding =
        data && 'bindingId' in data && typeof data.bindingId === 'string' ? data.bindingId : undefined;
      const secrets = binding ? [h.bootToken, binding] : [h.bootToken];
      return JSON.parse(
        JSON.stringify(e.data, (key, value) => {
          if (key === 'bindingId' || key === 'bootToken') return undefined;
          return typeof value === 'string'
            ? secrets.reduce((s, secret) => s.replaceAll(secret, '[redacted]'), value)
            : value;
        }),
      );
    }
    return e.data;
  };
}

export async function run(args: string[]) {
  if (!args.length || args[0] === '--help')
    return 'porta status | doctor | sessions | ask --session <id> <text> | team list | aoci <session> | quota | switch [<client> <model|native> [--effort <level>] [--yes] | profile <name> [--yes]] | cli-switch [<client> <model|native> [--effort <level>] [--yes]] | cli-switch --apply <previewId> | profile use <name> [--yes] | mcp-serve [--workspace <absolute-path>]';
  if (args[0] === 'doctor' && args.length === 1) {
    const request = await connectManagement();
    const health = (await request('/health')) as { status?: string; version?: string };
    const activity = (await request('/api/activity')) as { state?: string };
    let channelsCount = 0;
    let enabledChannelsCount = 0;
    let profiles: string[] = [];
    try {
      const sb = (await request('/api/switchboard/state')) as {
        channels?: Array<{ enabled?: boolean }>;
        profiles?: string[];
      };
      channelsCount = sb.channels?.length ?? 0;
      enabledChannelsCount = sb.channels?.filter((c) => c.enabled).length ?? 0;
      profiles = sb.profiles ?? [];
    } catch {
      // 独立无路由板模式下保留基础健康状态
    }
    return {
      ok: health.status === 'ok',
      version: health.version ?? 'unknown',
      state: activity.state ?? 'idle',
      channelsCount,
      enabledChannelsCount,
      profiles,
      mcpReady: true,
    };
  }
  if (args[0] === 'switch') {
    const normalized =
      args[1] === 'profile' && args[2]
        ? ['profile', 'use', ...args.slice(2)]
        : ['cli-switch', ...args.slice(1)];
    const request = await connectManagement();
    return switchCommand(normalized, request);
  }
  if (args[0] === 'mcp-serve') {
    const workspace = args[2];
    if (
      args.length !== 1 &&
      !(args.length === 3 && args[1] === '--workspace' && workspace && path.isAbsolute(workspace))
    )
      throw Error('INVALID_COMMAND');
    const request = await connectManagement();
    const { serve } = await import('./mcp-serve.js');
    await serve(workspace, request);
    return;
  }
  let route: string, body: object | undefined;
  const usingSwitch = ['quota', 'cli-switch', 'profile'].includes(args[0]!);
  if (usingSwitch) route = '/api/switchboard/state';
  else if (args[0] === 'status' && args.length === 1) route = '/api/activity';
  else if (args[0] === 'sessions' && args.length === 1) route = '/api/sessions';
  else if (args[0] === 'team' && args[1] === 'list' && args.length === 2)
    route = '/api/collaboration/overview';
  else if (args[0] === 'aoci' && uuid(args[1]) && args.length === 2)
    route = '/api/sessions/' + args[1] + '/extensions/aoci';
  else if (args[0] === 'ask' && args[1] === '--session' && uuid(args[2]) && args.slice(3).join(' ').trim()) {
    route = '/api/sessions/' + args[2] + '/turns';
    body = { clientTurnId: randomUUID(), text: args.slice(3).join(' ') };
  } else throw Error('INVALID_COMMAND');
  const request = await connectManagement();
  if (usingSwitch) return switchCommand(args, request);
  const result = await request(route, body);
  if (!body) return result;
  const runId = object(result) && object(result.run) ? result.run.runId : undefined;
  if (typeof runId !== 'string' || !uuid(runId)) throw Error('INVALID_RUN_RECEIPT');
  // 只查询已受理回合，等待审批时立即交还终端，用户可在桌面批准。
  for (let i = 0; i < 120; i++) {
    const r = await request('/api/runs/' + runId);
    if (!object(r) || typeof r.status !== 'string') throw Error('INVALID_RUN_RECEIPT');
    if (r.status === 'waiting_approval') return { runId, status: r.status };
    if (r.status !== 'running') {
      const session = await request('/api/sessions/' + args[2]);
      if (!object(session) || !Array.isArray(session.messages)) throw Error('INVALID_SESSION_RECEIPT');
      const message: unknown = session.messages.find(
        (m: unknown) => object(m) && m.id === r.assistantMessageId,
      );
      const parts: unknown[] = object(message) && Array.isArray(message.parts) ? message.parts : [];
      const text = parts
        .flatMap((p) => (object(p) && p.type === 'text' && typeof p.text === 'string' ? [p.text] : []))
        .join('');
      return { runId, status: r.status, text };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { runId, status: 'running' };
}
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  run(process.argv.slice(2))
    .then((v) => {
      if (v !== undefined) console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
    })
    .catch((e) => {
      console.error('Porta CLI · ' + (/^[A-Z_]{2,60}$/.test(e.message) ? e.message : 'DAEMON_UNAVAILABLE'));
      process.exitCode = 1;
    });
}
