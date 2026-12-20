import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { z } from 'zod';
import { channelSchema, policySchema, RelayGateway } from '@hlhaya-porta/relay-gateway';
import { profileSchema } from '@hlhaya-porta/capability-bus';
import { studioChannelSchema } from '@hlhaya-porta/media-channels';
import { parentManagedEraser } from './managed-credential.js';
import { parentCredentials } from './host-credentials.js';
import { startDaemon, extensionInputs } from './index.js';
import { engineConfig } from './engine-rpc.js';
import { settingsInput } from './engine-settings.js';

async function main() {
  const env = process.env;
  const folder = path.join(env.LOCALAPPDATA ?? homedir(), 'hlhaya_porta');
  const configSchema = z.strictObject({
    channels: z.array(channelSchema),
    codexEngine:engineConfig.optional(),
    mediaChannels: z
      .array(
        z.union([
          studioChannelSchema,
          z.strictObject({
            id: z.string(),
            name: z.string(),
            kind: z.enum(['image', 'video']),
            driver: z.literal('local-mock'),
            enabled: z.boolean(),
            endpointUrl: z.string(),
            supportedModels: z.array(z.string()).optional(),
            modelMapping: z.record(z.string(), z.string()).optional(),
            capabilities: z
              .strictObject({
                supportsUpstreamIdempotencyKey: z.boolean(),
                supportsQueryByIdempotencyKey: z.boolean(),
                supportsRemoteCancel: z.boolean(),
              })
              .optional(),
          }),
        ]),
      )
      .optional(),
    cliConfigHome:z.string().refine(path.isAbsolute).optional(),
    inferencePort:z.number().int().min(0).max(65535).optional(),
    magpieOrigin:z.url().optional(),metadataSource:z.url().optional(),
    trustedRoots: z.array(z.string().refine(path.isAbsolute)).optional(),
    checkProfiles: z.array(profileSchema).optional(),
    mcpServers: extensionInputs.servers.optional(),
    aociExecutable: extensionInputs.aociExecutable.optional(),
    workspacePolicies: z
      .array(z.strictObject({ root: z.string().refine(path.isAbsolute), clientProjectIsolated: z.boolean() }))
      .optional(),
    policy: policySchema,
    defaultModel: z.string().optional(),
    allowedOrigins: z.array(z.string()).optional(),
  });
  const config = env.HLHAYA_PORTA_CONFIG
    ? configSchema.parse(JSON.parse(await readFile(env.HLHAYA_PORTA_CONFIG, 'utf8')))
    : {
        channels: [], cliConfigHome:undefined,inferencePort:undefined,magpieOrigin:undefined,metadataSource:undefined,
        mediaChannels: undefined,
        policy: {
          mode: 'failover' as const,
          failoverQueue: [],
          retryOnStatusCodes: [429, 503],
          maxAttempts: 2,
          circuitBreaker: { failureThreshold: 3, cooldownMs: 30_000, halfOpenMaxCalls: 1 },
        },
        defaultModel: undefined,
        codexEngine:undefined,
        trustedRoots: undefined,
        checkProfiles: undefined,
        mcpServers: undefined,
        aociExecutable: undefined,
        workspacePolicies: undefined,
        allowedOrigins: undefined,
      };
  const mediaRefs = (config.mediaChannels ?? []).flatMap((c) =>
    c.enabled && 'credentialRef' in c && c.credentialRef ? [c.credentialRef] : [],
  );
  const resolveCredential =
    env.HLHAYA_PORTA_HOST_BRIDGE === '1'
      ? parentCredentials(
          new Set([...config.channels.filter((c) => c.enabled).map((c) => c.credentialRef), ...mediaRefs]),
        )
      : async (ref: string) => (/^HLHAYA_PORTA_CREDENTIAL_[A-Z0-9_]+$/.test(ref) ? (env[ref] ?? null) : null);
  const gateway = new RelayGateway(config.channels, config.policy, resolveCredential);
  const port = z.coerce
    .number()
    .int()
    .min(0)
    .max(65535)
    .parse(env.HLHAYA_PORTA_PORT ?? 0);
  const resolveAociFromEnvOrPath = (): string | undefined => {
    const names = process.platform === 'win32' ? ['aoci.exe'] : ['aoci'];
    for (const key of ['HLHAYA_PORTA_AOCI_PATH', 'AOCI_BIN'] as const) {
      const candidate = env[key]?.trim();
      if (candidate && existsSync(candidate)) return path.resolve(candidate);
    }
    const pathEnv = env.PATH || env.Path || '';
    for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
      for (const name of names) {
        const full = path.join(dir, name);
        if (existsSync(full)) return full;
      }
    }
    return undefined;
  };
  const aociExecutable = config.aociExecutable ?? resolveAociFromEnvOrPath();
  const daemon = await startDaemon({
    databaseFile: env.HLHAYA_PORTA_DB ?? path.join(folder, 'core.sqlite'),
    port,
    switchboard:{erase:env.HLHAYA_PORTA_HOST_BRIDGE === '1' ? parentManagedEraser() : async()=>{},
      reservedCredentialRefs:[...config.channels.map(c=>c.credentialRef),...(config.mediaChannels??[]).flatMap(c=>'credentialRef' in c && c.credentialRef ? [c.credentialRef]:[])],home:env.HLHAYA_PORTA_CLI_HOME??config.cliConfigHome??homedir(),resolve:resolveCredential,port:config.inferencePort,magpieOrigin:config.magpieOrigin,metadataSource:config.metadataSource},
    gateway,
    defaultModel: config.defaultModel,
    codexEngine:config.codexEngine,
    trustedRoots: config.trustedRoots,
    checkProfiles: config.checkProfiles,
    mcpServers: config.mcpServers,
    aociExecutable,
    workspacePolicies: config.workspacePolicies,
    userMemoryDirectory: env.HLHAYA_PORTA_CONFIG
      ? path.dirname(path.resolve(env.HLHAYA_PORTA_CONFIG))
      : path.dirname(path.resolve(env.HLHAYA_PORTA_DB ?? path.join(folder, 'core.sqlite'))),
    mediaChannels: config.mediaChannels,
    mediaDirectory: env.HLHAYA_PORTA_MEDIA_DIR,
    mediaCredential: async (ref) => (await resolveCredential(ref)) ?? undefined,
    allowedOrigins: config.allowedOrigins,
    runtimeHandshakeFile:
      env.HLHAYA_PORTA_HANDSHAKE ??
      (env.HLHAYA_PORTA_BOOT_TOKEN ? undefined : path.join(folder, 'runtime.json')),
  });
  console.log(JSON.stringify({ listening: daemon.url }));
  if (process.send) process.send({ type: 'ready', port: daemon.port });
  const stop = () => {
    void daemon.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  // 嵌入桌面宿主时可通过父进程 IPC 优雅关闭，Windows 不必模拟 POSIX 信号。
  if (process.send) {
    const picked = settingsInput.required().extend({type:z.literal('set-picked-engine'), id:z.uuid()});
    const grant = z.strictObject({
      type: z.literal('register-workspace'),
      id: z.uuid(),
      path: z.string().min(1).max(4096).refine(path.isAbsolute),
    });
    process.on('message', (message) => {
      if (env.HLHAYA_PORTA_HOST_BRIDGE === '1') {
        const choice = picked.safeParse(message);
        if (choice.success) {
          let settings = null;
          try { settings = daemon.enginePick(choice.data.model, choice.data.executable); }
          catch { /* 路径失效或宿主配置只读时，保留当前设置。 */ }
          if (process.connected) process.send?.({type:'picked-engine-result',id:choice.data.id,settings}, undefined, {}, () => {});
          return;
        }
        const req = grant.safeParse(message);
        if (req.success) {
          const reply = (root: string | null) => {
            if (process.connected)
              process.send?.(
                { type: 'workspace-result', id: req.data.id, path: root },
                undefined,
                {},
                () => {},
              );
          };
          void daemon.registerWorkspace(req.data.path).then(reply, () => reply(null));
        }
      }
      if (message === 'shutdown') void daemon.close().finally(() => process.disconnect?.());
    });
    process.once('disconnect', stop);
  }
}
main().catch(() => {
  console.error(
    'Core daemon startup failed; check configuration, database ownership and handshake permissions.',
  );
  process.exitCode = 1;
});
