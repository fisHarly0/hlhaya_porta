import path from 'node:path';
import { mkdir, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Workspace, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { MemoryCommand, MemoryView, MemoryCategory, MemoryLock } from '@hlhaya-porta/contracts';
import { z } from 'zod';
import { workspaceId } from './file-ledger.js';
import { MemoryLedger, type MemoryContext, type Provenance } from './memory-ledger.js';
import { ApiFault } from './store.js';
export const category = z.enum(['preference', 'environment', 'decision', 'failed-attempt', 'constraint']);
const entry = z.strictObject({ category, content: z.string().trim().min(1).max(8000) });
const sha = (bytes: Buffer | null) => (bytes ? createHash('sha256').update(bytes).digest('hex') : null);
export interface TrustedMemoryPolicy {
  root: string;
  clientProjectIsolated: boolean;
}
export class MemoryService {
  private constructor(
    private ledger: MemoryLedger,
    private busFor: (id: string) => CapabilityBus | undefined,
    private isolated: Set<string>,
    private userFolder: string,
  ) {}
  static async open(
    ledger: MemoryLedger,
    busFor: (id: string) => CapabilityBus | undefined,
    policies: TrustedMemoryPolicy[],
    folder: string,
  ) {
    // 仅宿主可登记策略；在授权目录按文件系统解析真实名字，兼容 NTFS 别名。
    const isolated = new Set(
      await Promise.all(policies.filter((p) => p.clientProjectIsolated).map((p) => realpath(p.root))),
    );
    return new MemoryService(ledger, busFor, isolated, folder);
  }
  private async context(id: string) {
    const bus = this.busFor(id);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_AUTHORIZATION_REQUIRED');
    return this.boundContext(id, bus);
  }
  async boundContext(id: string, bus: CapabilityBus) {
    await bus.workspace.verify();
    const root = bus.workspace.root;
    const isolated = [...this.isolated].some((base) => {
      const rel = path.relative(base, root);
      return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
    });
    const ctx: MemoryContext = { sessionId: id, workspaceId: workspaceId(bus), root, isolated };
    return { ctx, bus };
  }
  private async file(ctx: MemoryContext, bus: CapabilityBus, scope: 'global-user' | 'repo') {
    if (scope === 'repo') return { ws: bus.workspace, name: 'MEMORY.md' };
    if (ctx.isolated) throw new ApiFault(403, 'CLIENT_MEMORY_ISOLATED');
    await mkdir(this.userFolder, { recursive: true });
    return {
      ws: await Workspace.open(this.userFolder, path.join(this.userFolder, 'snapshots')),
      name: 'USER.md',
    };
  }
  async view(id: string, q = '', global = true): Promise<MemoryView> {
    const { ctx, bus } = await this.context(id);
    const lock: MemoryLock = ctx.isolated
      ? { clientProjectIsolated: true, includeGlobalUser: false }
      : { clientProjectIsolated: false, includeGlobalUser: global };
    const fileSha256: MemoryView['fileSha256'] = {},
      fileErrors: NonNullable<MemoryView['fileErrors']> = {};
    const probe = async (scope: 'global-user' | 'repo', key: 'globalUser' | 'repo') => {
      try {
        const f = await this.file(ctx, bus, scope);
        fileSha256[key] = sha(await f.ws.readBytes(f.name, true));
      } catch (e) {
        const code = (e as { code?: string }).code;
        fileErrors[key] = code && /^[A-Z][A-Z0-9_]{0,64}$/.test(code) ? code : 'MEMORY_FILE_UNAVAILABLE';
      }
    };
    await probe('repo', 'repo');
    if (!ctx.isolated) await probe('global-user', 'globalUser');
    return {
      sessionId: id,
      workspaceId: ctx.workspaceId,
      clientProjectIsolated: lock.clientProjectIsolated,
      fileSha256,
      fileErrors,
      items: this.ledger.list(ctx, !!lock.includeGlobalUser, q),
      sessions: this.ledger.histories(ctx, q),
    };
  }
  async prefix(id: string) {
    if (!this.busFor(id)) return undefined;
    const { ctx } = await this.context(id);
    const entries = this.ledger.list(ctx, !ctx.isolated, '', true, 32);
    // 按完整记录装入。JSON 转义会增加长度，先拼接再截断会产生残句或半个代理对。
    const rows: string[] = [];
    let remaining = 16000;
    for (const { scope, category, content } of entries) {
      const row = JSON.stringify({ scope, category, content });
      const cost = row.length + (rows.length ? 1 : 0);
      if (cost > remaining) continue;
      rows.push(row);
      remaining -= cost;
    }
    return rows.length ? '用户显式登记的记忆（按当前工作区可见范围）\n' + rows.join('\n') : undefined;
  }
  async act(id: string, command: MemoryCommand) {
    const { ctx, bus } = await this.context(id);
    const prior = 'id' in command ? this.ledger.get(ctx, command.id) : undefined;
    const scope = 'scope' in command ? command.scope : prior!.scope;
    if (scope === 'global-user' && ctx.isolated) throw new ApiFault(403, 'CLIENT_MEMORY_ISOLATED');
    let git: Provenance | undefined;
    if (scope === 'repo' && ['revise', 'create', 'import'].includes(command.action)) {
      const snapshot = await bus.git.history(1);
      git = { branch: snapshot.currentBranch, commitSha: snapshot.headSha };
    }
    if (command.action === 'create') this.ledger.create(ctx, command, git);
    else if (command.action === 'import' || command.action === 'export') {
      const f = await this.file(ctx, bus, command.scope),
        bytes = await f.ws.readBytes(f.name, true);
      if (command.expectedSha256 !== undefined && sha(bytes) !== command.expectedSha256)
        throw new ApiFault(409, 'MEMORY_FILE_CHANGED');
      if (command.action === 'export') {
        if (bytes && command.expectedSha256 === undefined)
          throw new ApiFault(409, 'MEMORY_FILE_HASH_REQUIRED');
        const list = this.ledger.list(ctx, !ctx.isolated, '', true, 301, scope);
        if (list.length > 300) throw new ApiFault(413, 'MEMORY_EXPORT_LIMIT');
        const body =
          '# Porta Memory\n\n```json\n' +
          JSON.stringify(
            list.map(({ category, content }) => ({ category, content })),
            null,
            2,
          ) +
          '\n```\n';
        await f.ws.saveText(f.name, sha(bytes), body);
      } else {
        if (!bytes) throw new ApiFault(404, 'MEMORY_FILE_MISSING');
        const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
        let list: Array<{ content: string; category: MemoryCategory }>;
        if (body.startsWith('# Porta Memory')) {
          const match = /^# Porta Memory\s+```json\s+([\s\S]*?)\s+```$/.exec(body);
          try {
            list = z
              .array(entry)
              .max(300)
              .parse(JSON.parse(match?.[1] ?? ''));
          } catch {
            throw new ApiFault(400, 'INVALID_MEMORY_FILE');
          }
        } else {
          const result = entry.safeParse({ category: 'decision', content: body });
          if (!result.success) throw new ApiFault(400, 'INVALID_MEMORY_FILE');
          list = [result.data];
        }
        // 导入同一版文件可重试；仅与本次获准层内的现行内容去重。
        this.ledger.atomic(() => {
          const existing = new Set(
            this.ledger
              .list(ctx, true, '', true, 10000, scope)
              .map((r) => JSON.stringify([r.category, r.content])),
          );
          for (const row of list) {
            const key = JSON.stringify([row.category, row.content]);
            if (!existing.has(key)) {
              this.ledger.add(ctx, scope, row.category, row.content, git);
              existing.add(key);
            }
          }
        });
      }
    } else this.ledger.modify(ctx, command as Extract<MemoryCommand, { id: string }>, git);
    return this.view(id);
  }
}
