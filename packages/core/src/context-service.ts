import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  PromptTemplateItem,
  RewindExecuteRequest,
  RewindExecuteResponse,
  RewindPreviewItem,
  RewindPreviewResponse,
  WorkspaceFileChange,
} from '@hlhaya-porta/contracts';
import { workspaceId } from './file-ledger.js';
import { ApiFault, type Store } from './store.js';

export const promptTemplateSchema = z.strictObject({
  id: z.string().min(1).max(80),
  slug: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(8000),
  builtin: z.boolean().optional(),
}) satisfies z.ZodType<PromptTemplateItem>;

export const saveTemplatesInput = z.strictObject({
  items: z.array(promptTemplateSchema).min(1).max(40),
});

export const rewindExecuteInput = z.strictObject({
  fromMessageId: z.uuid(),
  revertFiles: z.boolean(),
  operationId: z.uuid(),
  title: z.string().trim().min(1).max(300).optional(),
}) satisfies z.ZodType<RewindExecuteRequest>;

const BUILTIN_TEMPLATES: PromptTemplateItem[] = [
  {
    id: 'tpl-review',
    slug: 'review',
    title: '代码深度审查',
    description: '聚焦并发竞态、边界条件、前像冲突与安全回归审查改动',
    body: '请针对当前引用的代码或变更执行深度工程审查：\n1. 并发时序、异常恢复与幂等边界；\n2. 权限校验、脱敏与输入边界；\n3. 给出最小可验证修复建议。',
    builtin: true,
  },
  {
    id: 'tpl-rootcause',
    slug: 'rootcause',
    title: '根因定位排查',
    description: '基于报错现象与源码证据收敛真实根因，拒绝盲目猜改',
    body: '请结合所附报错与源码上下文定位真实根因：\n1. 列出可证伪假设与关键证据链；\n2. 指出最小改动点及潜在影响面；\n3. 说明回归测试验证方案。',
    builtin: true,
  },
  {
    id: 'tpl-plan',
    slug: 'plan',
    title: '模块拆解方案',
    description: '按模块职责、<=500 行红线与验收条件输出分步实施计划',
    body: '请为以下需求制定清晰可落地的模块拆解方案（单文件严格不超过 500 行）：\n1. 契约与数据边界；\n2. 核心实现模块划分；\n3. 单测与真实入口验收断言。',
    builtin: true,
  },
  {
    id: 'tpl-refactor',
    slug: 'refactor',
    title: '安全精简重构',
    description: '保持对外接口与测试契约零破坏的前提下拆分精简实现',
    body: '请在严格保持既有对外接口、返回结构与错误码不变的前提下精简重构所选模块，若涉及多处关联文件请使用多文件原子变更集一次提交。',
    builtin: true,
  },
];

export class ContextService {
  constructor(
    private db: DatabaseSync,
    private store: Store,
    private busFor: (sessionId: string) => CapabilityBus | undefined,
  ) {}

  templates(): PromptTemplateItem[] {
    const row = this.db
      .prepare("SELECT value FROM host_settings WHERE key = 'prompt_templates'")
      .get();
    if (!row) return BUILTIN_TEMPLATES;
    try {
      const parsed = z.array(promptTemplateSchema).parse(JSON.parse(String(row.value)));
      return parsed.length ? parsed : BUILTIN_TEMPLATES;
    } catch {
      return BUILTIN_TEMPLATES;
    }
  }

  saveTemplates(items: PromptTemplateItem[]): PromptTemplateItem[] {
    const slugs = items.map((i) => i.slug.toLowerCase());
    if (new Set(slugs).size !== slugs.length) {
      throw new ApiFault(400, 'DUPLICATE_TEMPLATE_SLUG');
    }
    this.store.write(() => {
      this.db
        .prepare(
          "INSERT INTO host_settings(key, value) VALUES('prompt_templates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .run(JSON.stringify(items));
    });
    return this.templates();
  }

  private messageOrdinalMap(sessionId: string): Map<string, number> {
    const rows = this.db
      .prepare('SELECT id, ordinal FROM messages WHERE session_id = ?')
      .all(sessionId);
    return new Map(rows.map((r) => [String(r.id), Number(r.ordinal)]));
  }

  private runOrdinalMap(sessionId: string, msgOrdinals: Map<string, number>): Map<string, number> {
    const rows = this.db
      .prepare('SELECT id, user_message_id, assistant_message_id FROM runs WHERE session_id = ?')
      .all(sessionId);
    const out = new Map<string, number>();
    for (const r of rows) {
      const ord =
        msgOrdinals.get(String(r.assistant_message_id)) ??
        msgOrdinals.get(String(r.user_message_id));
      if (ord !== undefined) out.set(String(r.id), ord);
    }
    return out;
  }

  async previewRewind(sessionId: string, fromMessageId: string): Promise<RewindPreviewResponse> {
    this.store.workbench.assertNotDeleted(sessionId);
    const targetMsg = this.db
      .prepare(
        "SELECT ordinal, created_at FROM messages WHERE id = ? AND session_id = ? AND commit_state = 'committed'",
      )
      .get(fromMessageId, sessionId);
    if (!targetMsg) throw new ApiFault(404, 'INVALID_REWIND_POINT');
    const fromOrdinal = Number(targetMsg.ordinal);
    const fromCreatedAt = String(targetMsg.created_at);

    const bus = this.busFor(sessionId);
    if (!bus) {
      return {
        sessionId,
        fromMessageId,
        fromOrdinal,
        canRevertFiles: true,
        items: [],
      };
    }
    await bus.workspace.verify();
    const wsId = workspaceId(bus);
    const msgOrdinals = this.messageOrdinalMap(sessionId);
    const runOrdinals = this.runOrdinalMap(sessionId, msgOrdinals);

    const rows = this.db
      .prepare("SELECT record FROM file_changes WHERE workspace = ? AND phase = 'applied' ORDER BY rowid ASC")
      .all(wsId);

    const byFile = new Map<string, WorkspaceFileChange[]>();
    for (const row of rows) {
      const rec = JSON.parse(String(row.record)) as WorkspaceFileChange;
      if (rec.sessionId !== sessionId) continue;
      const ord =
        (rec.messageId ? msgOrdinals.get(rec.messageId) : undefined) ??
        (rec.runId ? runOrdinals.get(rec.runId) : undefined);
      const isAfter = ord !== undefined ? ord > fromOrdinal : rec.createdAt > fromCreatedAt;
      if (!isAfter) continue;
      const list = byFile.get(rec.relativePath) ?? [];
      list.push(rec);
      byFile.set(rec.relativePath, list);
    }

    const items: RewindPreviewItem[] = [];
    for (const [relativePath, changes] of byFile) {
      const first = changes[0]!;
      const last = changes[changes.length - 1]!;
      if (first.beforeSha256 === last.afterSha256) continue;
      await this.store.files.recover(bus, relativePath);
      const currentSha256 = await bus.workspace.currentHash(relativePath);
      items.push({
        changeId: last.id,
        relativePath,
        beforeSha256: first.beforeSha256,
        afterSha256: last.afterSha256,
        currentSha256,
        conflict: currentSha256 !== last.afterSha256,
        createdAt: last.createdAt,
      });
    }

    return {
      sessionId,
      fromMessageId,
      fromOrdinal,
      canRevertFiles: items.every((i) => !i.conflict),
      items,
    };
  }

  async executeRewind(sessionId: string, req: RewindExecuteRequest): Promise<RewindExecuteResponse> {
    const sess = this.store.workbench.assertNotDeleted(sessionId);
    if (sess.activeRunId || sess.runStatus === 'running' || sess.runStatus === 'waiting_approval') {
      throw new ApiFault(409, 'SESSION_BUSY');
    }

    if (!req.revertFiles) {
      const forkedSession = this.store.fork(sessionId, {
        fromMessageId: req.fromMessageId,
        title: req.title ?? `回溯自 #${req.fromMessageId.slice(0, 6)}: ${sess.title.slice(0, 18)}`,
      });
      return { forkedSession, revertedChanges: [] };
    }

    const preview = await this.previewRewind(sessionId, req.fromMessageId);
    if (!preview.canRevertFiles) {
      throw new ApiFault(409, 'PREIMAGE_CONFLICT');
    }

    const bus = this.busFor(sessionId);
    const revertedChanges: WorkspaceFileChange[] = [];

    if (bus && preview.items.length > 0) {
      for (let i = 0; i < preview.items.length; i++) {
        const item = preview.items[i]!;
        const receipt = await this.store.files.mutate(
          bus,
          item.relativePath,
          `${req.operationId}:${i}`,
          { actor: 'undo', sessionId, revertsChangeId: item.changeId },
          [item.changeId, item.beforeSha256],
          (hooks) => bus.workspace.restoreBlob(item.relativePath, item.afterSha256, item.beforeSha256, hooks),
        );
        revertedChanges.push(receipt);
      }
    }

    const forkedSession = this.store.fork(sessionId, {
      fromMessageId: req.fromMessageId,
      title: req.title ?? `回溯 #${preview.fromOrdinal} · ${sess.title.slice(0, 18)}`,
    });

    return { forkedSession, revertedChanges };
  }

  async route(
    req: IncomingMessage,
    url: URL,
    parseBody: <T>(req: IncomingMessage, shape: z.ZodType<T>) => Promise<T>,
  ): Promise<{ status: number; data: unknown } | undefined> {
    const p = url.pathname;
    const method = req.method;

    if (p === '/api/templates') {
      if (method === 'GET') return { status: 200, data: this.templates() };
      if (method === 'POST') {
        const body = await parseBody(req, saveTemplatesInput);
        return { status: 200, data: this.saveTemplates(body.items) };
      }
    }

    const parts = p.split('/');
    if (parts.length === 5 && parts[1] === 'api' && parts[2] === 'sessions' && parts[4] === 'rewind') {
      const sid = z.uuid().safeParse(parts[3]);
      if (!sid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      if (method === 'GET') {
        const fromId = z.uuid().safeParse(url.searchParams.get('fromMessageId'));
        if (!fromId.success) throw new ApiFault(400, 'INVALID_REQUEST');
        return { status: 200, data: await this.previewRewind(sid.data, fromId.data) };
      }
      if (method === 'POST') {
        const body = await parseBody(req, rewindExecuteInput);
        return { status: 201, data: await this.executeRewind(sid.data, body) };
      }
    }

    return undefined;
  }
}
