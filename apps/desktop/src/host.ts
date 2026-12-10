import { app } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { startCoreSupervisor } from './core-supervisor.js';
import { savePickedEngine } from './picked-engine.js';
import { createRollingLogger } from './rolling-log.js';
import { Vault } from './vault.js';

const configRefs = z.object({
  trustedRoots: z.array(z.string()).default([]),
  channels: z.array(z.object({ credentialRef: z.string().min(1).max(256), enabled: z.boolean() })).default([]),
  mediaChannels: z
    .array(z.object({ credentialRef: z.string().min(1).max(256).optional(), enabled: z.boolean() }))
    .default([]),
});

export interface StartHostOptions {
  maxRestartsInWindow?: number;
  restartWindowMs?: number;
  coreEntryPath?: string;
}

export async function startHost(dataDir: string, configFile?: string, options?: StartHostOptions) {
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
  const rollingLog = createRollingLogger(path.join(dataDir, 'logs', 'host.log'));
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
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'all_proxy',
    'hlhaya_porta_proxy',
  ]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.has(k.toLowerCase())));
  const cli = options?.coreEntryPath ?? fileURLToPath(new URL('./cli.js', import.meta.resolve('@hlhaya-porta/core')));

  const supervisor = await startCoreSupervisor({
    coreEntryPath: cli,
    trustedRoots: config.trustedRoots,
    rollingLog,
    maxRestartsInWindow: options?.maxRestartsInWindow,
    restartWindowMs: options?.restartWindowMs,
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
    onResolveCredential: (ref) => vault.resolve(ref),
    onEraseManagedCredential: async (ref) =>
      vault.eraseManaged(ref).then(
        () => true,
        () => false,
      ),
    onFinalExit: () => vault.close(),
  });

  async function api(p: string, body?: unknown, methodOverride?: 'GET' | 'POST' | 'DELETE') {
    const inspection =
      /^\/api\/schedules\/[\da-f-]+\/actions$/i.test(p) &&
      typeof body === 'object' &&
      body !== null &&
      'action' in body &&
      body.action === 'run';
    const slowRead =
      inspection ||
      /^\/api\/sessions\/[^/]+\/extensions\/aoci$/.test(p) ||
      p.startsWith('/api/diagnostics?') ||
      /^\/api\/workspaces\/[a-f0-9]{64}\/diagnostics$/.test(p);
    const timeout = p.startsWith('/api/studio/timeline/') || p.startsWith('/api/studio/hyperframes/')
      ? 180000
      : p.startsWith('/api/switchboard/') ||
          /^\/api\/sessions\/[^/]+\/(?:arena\/[^/]+\/wait|messages\/[^/]+\/swipe)$/.test(p)
        ? 120000
        : p.startsWith('/api/pipelines') ||
            p.startsWith('/api/eval/') ||
            p === '/api/knowledge/import-url' ||
            p === '/api/knowledge/sync'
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
    const response = await fetch(supervisor.origin + p, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new Error(response.ok ? 'CORE_INVALID_RESPONSE' : `UPSTREAM_HTTP_${response.status}`);
    }
    const envelope = z
      .discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), data: z.unknown() }),
        z.object({ ok: z.literal(false), error: z.object({ code: z.string() }) }),
      ])
      .parse(rawJson);
    if (!envelope.ok) throw new Error(envelope.error.code);
    return envelope.data;
  }

  const casRoot = process.env.HLHAYA_PORTA_MEDIA_DIR
    ? path.resolve(process.env.HLHAYA_PORTA_MEDIA_DIR)
    : path.join(dataDir, 'media');
  const dragStagingRoot = path.join(dataDir, 'drag-exports');
  return {
    get origin() {
      return supervisor.origin;
    },
    logFilePath: rollingLog.filePath,
    restartStats: () => ({
      recentRestarts: supervisor.restartCount,
      maxRestartsInWindow: options?.maxRestartsInWindow ?? 3,
      windowMs: options?.restartWindowMs ?? 60_000,
    }),
    casRoot,
    dragStagingRoot,
    get trustedRoots() {
      return supervisor.trustedRoots;
    },
    registerWorkspace: supervisor.registerWorkspace,
    setPickedEngine: (model: string, executable: string) =>
      savePickedEngine(supervisor.child, model, executable),
    stream: (runId: string, signal: AbortSignal) =>
      fetch(supervisor.origin + '/api/runs/' + runId + '/events', {
        headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
        redirect: 'error',
        signal,
      }),
    checkStream: (workspaceId: string, runId: string, signal: AbortSignal) =>
      fetch(
        supervisor.origin +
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
        supervisor.origin +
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
      const response = await fetch(
        supervisor.origin + '/api/media/assets/' + id + '/bytes?sessionId=' + sessionId,
        {
          headers: { Authorization: 'Bearer ' + token },
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
        },
      );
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
    close: supervisor.close,
    exited: supervisor.exited,
  };
}
