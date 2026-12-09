import { app } from 'electron';
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { workspaceGrants } from './workspace-grants.js';
import { savePickedEngine } from './picked-engine.js';
import { managedRef, Vault } from './vault.js';

const request = z.strictObject({
  type: z.literal('resolve-credential'),
  id: z.uuid(),
  ref: z.string().min(1).max(256),
});
const erase = z.strictObject({
  type: z.literal('erase-managed-credential'),
  id: z.uuid(),
  ref: z.string().regex(managedRef),
});
const ready = z.strictObject({ type: z.literal('ready'), port: z.number().int().min(1).max(65535) });
const configRefs = z.object({
  trustedRoots: z.array(z.string()).default([]),
  channels: z.array(z.object({ credentialRef: z.string().min(1).max(256), enabled: z.boolean() })).default([]),
  mediaChannels: z
    .array(z.object({ credentialRef: z.string().min(1).max(256).optional(), enabled: z.boolean() }))
    .default([]),
});
export async function startHost(dataDir: string, configFile?: string) {
  await mkdir(dataDir, { recursive: true });
  const config = configFile
    ? configRefs.parse(JSON.parse(await readFile(configFile, 'utf8')))
    : { channels: [], mediaChannels: [], trustedRoots: [] };
  const refs = [...config.channels, ...config.mediaChannels].flatMap((c) =>
    c.enabled && c.credentialRef ? [c.credentialRef] : [],
  );
  const reservedRefs = [...config.channels, ...config.mediaChannels].flatMap((c) =>
    c.credentialRef ? [c.credentialRef] : [],
  );
  const vault = new Vault(path.join(dataDir, 'credentials.sqlite'), new Set(refs), new Set(reservedRefs));
  const token = randomBytes(32).toString('base64url');
  const allowed = new Set([
    'systemroot',
    'windir',
    'path',
    'pathext',
    'comspec',
    'temp',
    'tmp',
    'localappdata',
    'appdata',
    'programfiles',
    'userprofile',
    'home',
    'codex_home',
    'xdg_config_home',
    'xdg_cache_home',
    'hlhaya_porta_cli_home',
    'lang',
    'systemdrive',
  ]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.has(k.toLowerCase())));
  const cli = fileURLToPath(new URL('./cli.js', import.meta.resolve('@hlhaya-porta/core')));
  const child = fork(cli, [], {
    execPath: process.execPath,
    execArgv: [],
    silent: true,
    env: {
      ...env,
      ELECTRON_RUN_AS_NODE: '1',
      ...(app.isPackaged && process.resourcesPath === path.join(path.dirname(process.execPath), 'resources')
        ? { HLHAYA_PORTA_PACKAGED_GIT: '1' }
        : {}),
      HLHAYA_PORTA_HOST_BRIDGE: '1',
      HLHAYA_PORTA_HANDSHAKE: path.join(dataDir, 'runtime.json'),
      HLHAYA_PORTA_PORT: '0',
      HLHAYA_PORTA_DB: path.join(dataDir, 'core.sqlite'),
      HLHAYA_PORTA_BOOT_TOKEN: token,
      ...(process.env.HLHAYA_PORTA_MEDIA_DIR
        ? { HLHAYA_PORTA_MEDIA_DIR: process.env.HLHAYA_PORTA_MEDIA_DIR }
        : {}),
      ...(process.env.HLHAYA_PORTA_FFMPEG_DIR
        ? { HLHAYA_PORTA_FFMPEG_DIR: process.env.HLHAYA_PORTA_FFMPEG_DIR }
        : {}),
      ...(process.env.HLHAYA_PORTA_FFMPEG_SCRATCH
        ? { HLHAYA_PORTA_FFMPEG_SCRATCH: process.env.HLHAYA_PORTA_FFMPEG_SCRATCH }
        : {}),
      ...(configFile ? { HLHAYA_PORTA_CONFIG: configFile } : {}),
    },
  });
  const grants = workspaceGrants(child, config.trustedRoots);
  child.stdout?.resume();
  child.stderr?.resume();
  const exited = new Promise<void>((resolve) => {
    child.once('close', async () => {
      await vault.close();
      resolve();
    });
  });
  // Core may finish a persisted deletion during startup, before it announces its port.
  child.on('message', async (raw) => {
    const removing = erase.safeParse(raw);
    if (removing.success) {
      const { id, ref } = removing.data;
      const ok = await vault.eraseManaged(ref).then(
        () => true,
        () => false,
      );
      if (child.connected) child.send({ type: 'erase-managed-credential-result', id, ok }, () => {});
      return;
    }
    const parsed = request.safeParse(raw);
    if (!parsed.success) return;
    const { id, ref } = parsed.data;
    const value = await vault.resolve(ref).catch(() => null);
    if (child.connected) child.send({ type: 'credential-result', id, value }, () => {});
  });
  let port: number;
  try {
    port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Core startup timed out')), 30000);
      const fail = () => finish(new Error('Core exited before ready'));
      function finish(error?: Error, value?: number) {
        clearTimeout(timer);
        child.off('close', fail);
        child.off('error', fail);
        child.off('message', receive);
        if (error) reject(error);
        else resolve(value!);
      }
      function receive(m: unknown) {
        const r = ready.safeParse(m);
        if (r.success) finish(undefined, r.data.port);
      }
      child.once('close', fail);
      child.once('error', fail);
      child.on('message', receive);
    });
  } catch (e) {
    child.kill();
    await exited;
    throw e;
  }
  const origin = 'http://127.0.0.1:' + port;
  async function api(p: string, body?: unknown, methodOverride?: 'GET' | 'POST' | 'DELETE') {
    const inspection =
      /^\/api\/schedules\/[\da-f-]+\/actions$/i.test(p) &&
      typeof body === 'object' &&
      body !== null &&
      'action' in body &&
      body.action === 'run';
    const slowRead =
      inspection || /^\/api\/sessions\/[^/]+\/extensions\/aoci$/.test(p) || p.startsWith('/api/diagnostics?');
    const timeout = p.startsWith('/api/studio/timeline/') || p.startsWith('/api/studio/hyperframes/')
      ? 180000
      : p.startsWith('/api/switchboard/')
        ? 120000
        : p.startsWith('/api/pipelines') || p.startsWith('/api/eval/')
          ? 60000
          : p.startsWith('/api/attachments/') ||
              p.startsWith('/api/media/') ||
              p.startsWith('/api/studio/') ||
              p.startsWith('/api/knowledge/') ||
              p.startsWith('/api/remote-bridge/')
            ? 30000
            : slowRead
              ? 75000
              : 10000;
    const method = methodOverride ?? (body === undefined ? 'GET' : 'POST');
    const response = await fetch(origin + p, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    const envelope = z
      .discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), data: z.unknown() }),
        z.object({ ok: z.literal(false), error: z.object({ code: z.string() }) }),
      ])
      .parse(await response.json());
    if (!envelope.ok) throw new Error(envelope.error.code);
    return envelope.data;
  }
  let closing: Promise<void> | undefined;
  function close() {
    return (closing ??= (async () => {
      if (child.connected) child.send('shutdown', () => {});
      const timeout = setTimeout(() => child.kill(), 5000);
      try {
        await exited;
      } finally {
        clearTimeout(timeout);
      }
    })());
  }
  const casRoot = process.env.HLHAYA_PORTA_MEDIA_DIR
    ? path.resolve(process.env.HLHAYA_PORTA_MEDIA_DIR)
    : path.join(dataDir, 'media');
  const dragStagingRoot = path.join(dataDir, 'drag-exports');
  return {
    origin,
    casRoot,
    dragStagingRoot,
    get trustedRoots() {
      return [...grants.roots];
    },
    registerWorkspace: grants.register,
    setPickedEngine: (model: string, executable: string) => savePickedEngine(child, model, executable),
    stream: (runId: string, signal: AbortSignal) =>
      fetch(origin + '/api/runs/' + runId + '/events', {
        headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
        redirect: 'error',
        signal,
      }),
    checkStream: (workspaceId: string, runId: string, signal: AbortSignal) =>
      fetch(
        origin +
          '/api/workspaces/' +
          encodeURIComponent(workspaceId) +
          '/checks/runs/' +
          encodeURIComponent(runId) +
          '/events',
        {
          headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
          redirect: 'error',
          signal,
        },
      ),
    arenaStream: (sessionId: string, arenaGroupId: string, signal: AbortSignal) =>
      fetch(
        origin +
          '/api/sessions/' +
          encodeURIComponent(sessionId) +
          '/arena/' +
          encodeURIComponent(arenaGroupId) +
          '/events',
        {
          headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
          redirect: 'error',
          signal,
        },
      ),
    refs: [...new Set(refs)],
    api,
    async mediaBytes(sessionId: string, id: string) {
      if (!z.uuid().safeParse(sessionId).success || !z.uuid().safeParse(id).success)
        throw Error('INVALID_MEDIA_ID');
      const response = await fetch(origin + '/api/media/assets/' + id + '/bytes?sessionId=' + sessionId, {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw Error('MEDIA_BYTES_UNAVAILABLE');
      }
      const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
      const limit = 24 * 1024 * 1024;
      const reader = response.body.getReader();
      try {
        if (
          ![
            'image/png',
            'image/webp',
            'image/jpeg',
            'video/mp4',
            'video/webm',
            'video/x-msvideo',
            'audio/wav',
            'audio/mpeg',
            'audio/ogg',
          ].includes(mimeType) ||
          Number(response.headers.get('content-length')) > limit
        )
          throw Error('UNSUPPORTED_MEDIA_BYTES');
        const parts: Uint8Array[] = [];
        let length = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          length += chunk.value.byteLength;
          if (length > limit) throw Error('MEDIA_BYTES_LIMIT');
          parts.push(chunk.value);
        }
        if (!length) throw Error('MEDIA_BYTES_EMPTY');
        const bytes = Buffer.concat(parts, length);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        if (
          response.headers.get('x-porta-sha256') !== sha256 ||
          Number(response.headers.get('content-length')) !== length
        )
          throw Error('ASSET_HASH_MISMATCH');
        return { mimeType, bytesBase64: bytes.toString('base64'), sha256 };
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },
    async saveSwitchCredential(channelId: string, value: string, generation?: string, expectedBase?: string) {
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(channelId)) throw Error('INVALID_CHANNEL_ID');
      const ref = 'switchboard/' + channelId;
      async function current() {
        const state = z
          .object({
            channels: z.array(
              z.object({
                id: z.string(),
                credentialRef: z.string().optional(),
                credentialRevision: z.uuid().optional(),
                baseUrl: z.string().optional(),
              }),
            ),
          })
          .parse(await api('/api/switchboard/state'));
        const row = state.channels.find((c) => c.id === channelId && c.credentialRef === ref);
        const canonical = (url: string) => new URL(url).href.replace(/\/+$/, '');
        if (
          !row?.credentialRevision ||
          (expectedBase && (!row.baseUrl || canonical(row.baseUrl) !== canonical(expectedBase)))
        )
          throw Error('UNAUTHORIZED_CREDENTIAL');
        return row.credentialRevision;
      }
      const receipt = generation ?? (await current());
      await vault.saveManaged(ref, value, async () => {
        if ((await current()) !== receipt) throw Error('CREDENTIAL_BINDING_CHANGED');
      });
    },
    saveRemoteBridgeToken: (value: string) => vault.saveManaged('remote-bridge/bot', value, async () => {}),
    save: (ref: string, value: string) => vault.save(ref, value),
    close,
    exited,
  };
}
