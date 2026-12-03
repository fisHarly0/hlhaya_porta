import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { z } from 'zod';
import type { ExtensionState } from '@hlhaya-porta/contracts';
import {
  CapabilityBus,
  ExtensionRuntime,
  workspaceAoci,
  mcpServerSchema,
  type HostMcpConfig,
} from '@hlhaya-porta/capability-bus';
import { ApiFault } from './store.js';
import { workspaceId } from './file-ledger.js';
import { ExtensionSettings } from './extension-settings.js';

export const extensionInputs = {
  enabled: z.strictObject({ enabled: z.boolean() }),
  search: z.strictObject({ query: z.string().trim().min(1).max(100) }),
  server: z.string().regex(/^[a-z][a-z0-9-]{0,19}$/),
  skill: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/),
  aociExecutable: z.string().refine(path.isAbsolute),
  servers: z
    .array(mcpServerSchema)
    .max(16)
    .refine((v) => new Set(v.map((c) => c.id)).size === v.length),
};
type Parse = <T>(req: IncomingMessage, shape: z.ZodType<T>) => Promise<T>;
export class ExtensionService {
  private scopes = new Map<string, ExtensionRuntime>();
  private configs;
  private shutdown = new AbortController();
  constructor(
    private settings: ExtensionSettings,
    private busFor: (id: string) => CapabilityBus | undefined,
    configs: HostMcpConfig[] = [],
    private program?: string,
  ) {
    this.configs = extensionInputs.servers.parse(configs);
    if (program) extensionInputs.aociExecutable.parse(program);
  }
  attach(bus: CapabilityBus) {
    const key = workspaceId(bus);
    let runtime = this.scopes.get(key);
    if (!runtime) {
      runtime = new ExtensionRuntime(key, bus.workspace, this.configs, this.settings);
      this.scopes.set(key, runtime);
    }
    bus.attachExtensions(runtime);
    return runtime;
  }
  private async state(bus: CapabilityBus, ext: ExtensionRuntime): Promise<ExtensionState> {
    await ext.refresh();
    const rows = ext.safe() ? [] : await bus.skills();
    return {
      workspaceId: ext.workspaceId,
      safeMode: ext.safe(),
      servers: ext.servers(),
      skills: ext.safe() ? [] : rows.map((s) => ({ ...s, enabled: ext.skillEnabled(s.name) })),
    };
  }
  async route(req: IncomingMessage, url: URL, parse: Parse) {
    const parts = url.pathname.split('/');
    if (parts[1] !== 'api' || parts[2] !== 'sessions' || parts[4] !== 'extensions') return;
    const [, , , session, , action, id, ...rest] = parts;
    if (rest.length || !z.uuid().safeParse(session).success || url.search)
      throw new ApiFault(400, 'INVALID_REQUEST');
    const bus = this.busFor(session!);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    await bus.workspace.verify();
    const ext = this.attach(bus);
    const get = req.method === 'GET',
      post = req.method === 'POST';
    if (!action && !id && get) return this.state(bus, ext);
    if (action === 'aoci' && !id && get)
      return workspaceAoci(bus.workspace, ext.workspaceId, this.program, this.shutdown.signal);
    if (action === 'search' && !id && post) {
      const { query } = await parse(req, extensionInputs.search);
      return { tools: await ext.search(query) };
    }
    if (action === 'safe-mode' && !id && post) {
      const { enabled } = await parse(req, extensionInputs.enabled);
      this.settings.set('', 'mode', 'safe', enabled);
      if (enabled) await Promise.all([...this.scopes.values()].map((s) => s.stop()));
      return this.state(bus, ext);
    }
    if (action === 'servers' && id && post) {
      const { enabled } = await parse(req, extensionInputs.enabled);
      const c = this.configs.find((c) => c.id === id);
      if (!c) throw new ApiFault(404, 'MCP_SERVER_NOT_REGISTERED');
      this.settings.set(ext.workspaceId, 'server', id, enabled);
      if (!enabled) await ext.stop(id);
      else if (!ext.safe()) await ext.prepare(c).catch(() => {});
      return this.state(bus, ext);
    }
    if (action === 'skills' && id && post) {
      const { enabled } = await parse(req, extensionInputs.enabled);
      if (ext.safe()) throw new ApiFault(409, 'SAFE_MODE');
      if (!extensionInputs.skill.safeParse(id).success || !(await bus.skills()).some((s) => s.name === id))
        throw new ApiFault(404, 'SKILL_NOT_FOUND');
      this.settings.set(ext.workspaceId, 'skill', id, enabled);
      return this.state(bus, ext);
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
  async close() {
    this.shutdown.abort();
    await Promise.all([...this.scopes.values()].map((s) => s.stop()));
  }
}
