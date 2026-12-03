import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ExtensionServerState, ExtensionTool } from '@hlhaya-porta/contracts';
import { requireOk, CapabilityFault } from './file-data.js';
import { McpClient } from './mcp-client.js';
import { type McpServerConfig } from './mcp-config.js';
import type { Workspace } from './workspace.js';

export interface McpProposal {
  kind: 'mcp-action';
  serverId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  workspaceId: string;
  generation: string;
}
export interface ExtensionPreferences {
  safe(): boolean;
  enabled(workspace: string, kind: 'server' | 'skill', id: string, fallback: boolean): boolean;
}
type Instance = { client: McpClient; generation: string; ready: Promise<void>; listed: boolean };
export class ExtensionRuntime {
  private instances = new Map<string, Instance>();
  private failures = new Set<string>();
  private stopping = new Set<Promise<void>>();
  constructor(
    readonly workspaceId: string,
    private ws: Workspace,
    private configs: McpServerConfig[],
    private prefs: ExtensionPreferences,
  ) {}
  safe() {
    return this.prefs.safe();
  }
  skillEnabled(name: string) {
    return !this.safe() && this.prefs.enabled(this.workspaceId, 'skill', name, true);
  }
  private enabled(c: McpServerConfig) {
    return this.prefs.enabled(this.workspaceId, 'server', c.id, c.enabled);
  }
  async prepare(c: McpServerConfig) {
    await this.ws.verify();
    requireOk(!this.safe() && this.enabled(c), 'EXTENSION_DISABLED');
    let entry = this.instances.get(c.id);
    if (entry?.client.closed) {
      await this.stop(c.id);
      entry = this.instances.get(c.id);
    }
    if (!entry) {
      requireOk(!this.safe() && this.enabled(c), 'EXTENSION_DISABLED');
      const client = new McpClient(c);
      const next: Instance = { client, generation: randomUUID(), ready: Promise.resolve(), listed: false };
      this.instances.set(c.id, next);
      next.ready = client
        .discover()
        .then(() => {
          requireOk(
            this.instances.get(c.id) === next && !this.safe() && this.enabled(c),
            'EXTENSION_DISABLED',
          );
          next.listed = true;
          this.failures.delete(c.id);
        })
        .catch(async (err) => {
          if (this.instances.get(c.id) === next) {
            this.instances.delete(c.id);
            this.failures.add(c.id);
          }
          await client.close();
          throw err;
        });
      entry = next;
    }
    await entry.ready;
  }
  async refresh() {
    if (!this.safe())
      await Promise.allSettled(
        this.configs.filter((c) => this.enabled(c) && !this.failures.has(c.id)).map((c) => this.prepare(c)),
      );
  }
  async stop(id?: string) {
    const entries = id ? [[id, this.instances.get(id)] as const] : [...this.instances];
    const jobs: Promise<void>[] = [];
    for (const [key, entry] of entries) {
      this.failures.delete(key);
      if (!entry) continue;
      this.instances.delete(key);
      const stop = entry.client.close();
      this.stopping.add(stop);
      jobs.push(stop.finally(() => this.stopping.delete(stop)));
    }
    await Promise.all(id ? jobs : [...jobs, ...this.stopping]);
  }
  private entryFor(name: string) {
    if (this.safe()) return;
    for (const [key, entry] of this.instances) {
      if (!entry.listed || entry.client.closed || !this.enabled(entry.client.config)) continue;
      const tool = entry.client.tools.get(name);
      if (tool) return { key, entry, tool };
    }
  }
  servers(): ExtensionServerState[] {
    return this.configs.map((c) => {
      const entry = this.instances.get(c.id);
      const running = !this.safe() && this.enabled(c) && entry?.listed && !entry.client.closed;
      return {
        id: c.id,
        label: c.label,
        transport: c.transport,
        enabled: this.enabled(c),
        status: this.safe()
          ? 'suspended'
          : running
            ? 'running'
            : this.failures.has(c.id) || entry?.client.closed
              ? 'unavailable'
              : 'stopped',
        tools: running ? [...entry.client.tools.values()].map((x) => x.public) : [],
      };
    });
  }
  summary() {
    if (this.safe()) return '';
    return this.configs
      .filter((c) => this.enabled(c))
      .map((c) => c.id + ' ' + c.label)
      .join('、');
  }
  definitions(loaded: ReadonlySet<string>) {
    return [...loaded].flatMap((n) => {
      const r = this.entryFor(n);
      return r ? [r.tool.model] : [];
    });
  }
  async search(query: string): Promise<ExtensionTool[]> {
    await this.refresh();
    const text = query.toLowerCase();
    return this.servers()
      .flatMap((server) =>
        server.tools.filter((t) =>
          [server.id, server.label, t.name, t.summary].join(' ').toLowerCase().includes(text),
        ),
      )
      .slice(0, 16);
  }
  async execute(name: string, input: unknown, loaded: ReadonlySet<string>, signal: AbortSignal) {
    requireOk(loaded.has(name), 'TOOL_NOT_LOADED');
    await this.ws.verify();
    const r = this.entryFor(name);
    requireOk(r, 'MCP_TOOL_GONE');
    const args = z.record(z.string(), z.unknown()).parse(input);
    requireOk(Buffer.byteLength(JSON.stringify(args)) <= 24_000, 'MCP_INPUT_LIMIT');
    if (!r.tool.public.requiresApproval) return { output: await r.entry.client.call(r.tool, args, signal) };
    const proposal: McpProposal = {
      kind: 'mcp-action',
      serverId: r.key,
      workspaceId: this.workspaceId,
      toolName: name,
      arguments: structuredClone(args),
      generation: r.entry.generation,
    };
    return { proposal };
  }
  async apply(p: McpProposal, signal: AbortSignal) {
    await this.ws.verify();
    const r = this.entryFor(p.toolName);
    if (
      !r ||
      this.workspaceId !== p.workspaceId ||
      r.key !== p.serverId ||
      r.entry.generation !== p.generation
    )
      throw new CapabilityFault('MCP_APPROVAL_EXPIRED');
    return r.entry.client.call(r.tool, p.arguments, signal);
  }
}
