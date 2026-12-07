import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { WorkspaceFileChange } from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';

export const fileLedgerSchema = `
CREATE TABLE IF NOT EXISTS file_changes(
  id TEXT PRIMARY KEY, workspace TEXT NOT NULL, file TEXT NOT NULL, operation TEXT NOT NULL,
  request_hash TEXT NOT NULL, phase TEXT NOT NULL, record TEXT NOT NULL, UNIQUE(workspace,operation));
CREATE INDEX IF NOT EXISTS changes_by_file ON file_changes(workspace,file,phase);
`;
type Origin = Pick<
  WorkspaceFileChange,
  'actor' | 'approvalId' | 'messageId' | 'runId' | 'sessionId' | 'commitSha' | 'revertsChangeId'
>;
type Change = Pick<WorkspaceFileChange, 'relativePath' | 'beforeSha256' | 'afterSha256'>;
type Hooks = { beforeWrite(change: Change): void; afterWrite(change: Change): void };
type Job = { fingerprint: string; work: Promise<WorkspaceFileChange> };

export function workspaceId(bus: CapabilityBus) {
  // 同路径重新建仓不得继承旧盘对象的引用或撤回记录。
  return createHash('sha256')
    .update(JSON.stringify([bus.workspace.root, bus.workspace.identity]))
    .digest('hex');
}

export class FileLedger {
  private active = new Map<string, Job>();
  // Reading a prepared receipt may repair a staged file. All readers and the next writer join the same repair.
  private recoveries = new Map<string, Promise<void>>();
  private publishing = new Set<string>();
  constructor(private db: DatabaseSync) {}

  async recover(bus: CapabilityBus, relativePath: string) {
    const workspace = workspaceId(bus);
    const rows = this.db
      .prepare("SELECT * FROM file_changes WHERE workspace=? AND file=? AND phase='prepared' ORDER BY rowid")
      .all(workspace, relativePath);
    for (const row of rows) {
      const key = workspace + '/' + row.operation;
      if (this.publishing.has(key)) continue;
      const pending = this.recoveries.get(key);
      if (pending) {
        await pending;
        continue;
      }
      const record: WorkspaceFileChange = JSON.parse(String(row.record));
      const repair = this.recoverReceipt(bus, record);
      this.recoveries.set(key, repair);
      try {
        await repair;
      } finally {
        this.recoveries.delete(key);
      }
    }
  }
  private async recoverReceipt(bus: CapabilityBus, record: WorkspaceFileChange) {
    const current = await bus.workspace.recoverHash(
      record.relativePath,
      record.beforeSha256,
      record.afterSha256,
    );
    // 绝不重放磁盘操作。只有可证明的后像才对外出具成功收据。
    const phase =
      current === record.afterSha256
        ? 'applied'
        : current === record.beforeSha256
          ? 'unapplied'
          : 'uncertain';
    this.db.prepare("UPDATE file_changes SET phase=? WHERE id=? AND phase='prepared'").run(phase, record.id);
    if (phase === 'applied' && record.approvalId)
      this.db
        .prepare("UPDATE approvals SET status='applied' WHERE id=? AND status IN ('approved','failed')")
        .run(record.approvalId);
  }
  recent(workspace: string, limit: number, file?: string): WorkspaceFileChange[] {
    const filter = file === undefined ? '' : ' AND file=?';
    const rows = this.db.prepare("SELECT record FROM file_changes WHERE workspace=? AND phase='applied'" +
      filter + ' ORDER BY rowid DESC LIMIT ?').all(workspace, ...(file === undefined ? [] : [file]), limit);
    return rows.map((row) => JSON.parse(String(row.record)) as WorkspaceFileChange);
  }
  list(workspace: string, file: string): WorkspaceFileChange[] {
    return this.db
      .prepare(
        "SELECT record FROM file_changes WHERE workspace=? AND file=? AND phase='applied' ORDER BY rowid DESC",
      )
      .all(workspace, file)
      .map((row) => JSON.parse(String(row.record)));
  }
  get(workspace: string, file: string, id: string): WorkspaceFileChange {
    const row = this.db
      .prepare("SELECT record FROM file_changes WHERE workspace=? AND file=? AND id=? AND phase='applied'")
      .get(workspace, file, id);
    if (!row) throw new ApiFault(404, 'CHANGE_NOT_FOUND');
    return JSON.parse(String(row.record));
  }
  pending(bus: CapabilityBus, file: string) {
    const rows = this.db
      .prepare(
        `SELECT public_json FROM approvals WHERE status='pending' AND
      json_extract(public_json,'$.kind') IN ('file-diff','changeset') ORDER BY rowid DESC`,
      )
      .all();
    for (const row of rows) {
      const a = JSON.parse(String(row.public_json));
      if (a.kind === 'file-diff' && a.fileSnapshots?.[0]?.worktreeRoot === bus.workspace.root && a.payload?.file === file) {
        return {
          approvalId: a.id,
          runId: a.runId,
          summary: a.summary,
          targetBaseSha256: a.fileSnapshots[0].beforeSha256 ?? '',
          proposedText: String(a.payload.proposedText ?? ''),
          diffPreview: String(a.payload.diff),
        };
      }
      if (a.kind === 'changeset' && Array.isArray(a.fileSnapshots) && Array.isArray(a.payload?.files)) {
        const idx = a.fileSnapshots.findIndex(
          (s: { worktreeRoot?: string; path?: string }) => s.worktreeRoot === bus.workspace.root && s.path === file,
        );
        if (idx >= 0 && a.payload.files[idx]) {
          return {
            approvalId: a.id,
            runId: a.runId,
            summary: a.summary,
            targetBaseSha256: a.fileSnapshots[idx].beforeSha256 ?? '',
            proposedText: String(a.payload.files[idx].proposedText ?? ''),
            diffPreview: String(a.payload.files[idx].diff ?? ''),
          };
        }
      }
    }
  }

  markRolledBack(bus: CapabilityBus, operation: string) {
    const workspace = workspaceId(bus);
    this.db
      .prepare(
        "UPDATE file_changes SET phase='unapplied' WHERE workspace=? AND operation=? AND phase IN ('prepared','applied')",
      )
      .run(workspace, operation);
  }

  async mutate(
    bus: CapabilityBus,
    file: string,
    operation: string,
    origin: Origin,
    args: unknown,
    write: (hooks: Hooks) => Promise<unknown>,
  ): Promise<WorkspaceFileChange> {
    const workspace = workspaceId(bus);
    const key = workspace + '/' + operation;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([file, origin, args]))
      .digest('hex');
    const active = this.active.get(key);
    if (active) {
      if (active.fingerprint !== fingerprint) throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
      return active.work;
    }
    // 等待 I/O 前先让同键请求共享 Promise；恢复时须在登记 active 之前核对旧意图。
    const work = this.perform(bus, workspace, file, operation, fingerprint, origin, write);
    this.active.set(key, { fingerprint, work });
    try {
      return await work;
    } finally {
      this.publishing.delete(key);
      this.active.delete(key);
    }
  }
  private async perform(
    bus: CapabilityBus,
    workspace: string,
    file: string,
    operation: string,
    fingerprint: string,
    origin: Origin,
    write: (hooks: Hooks) => Promise<unknown>,
  ) {
    await this.recover(bus, file);
    const row = this.db
      .prepare('SELECT * FROM file_changes WHERE workspace=? AND operation=?')
      .get(workspace, operation);
    if (row) {
      if (row.request_hash !== fingerprint) throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
      if (row.phase === 'applied') return JSON.parse(String(row.record)) as WorkspaceFileChange;
      throw new ApiFault(409, 'OPERATION_REQUIRES_REVIEW');
    }
    let receipt: WorkspaceFileChange | undefined;
    await write({
      beforeWrite: (change) => {
        receipt = {
          ...origin,
          ...change,
          relativePath: file,
          workspaceId: workspace,
          operationId: operation,
          id: randomUUID(),
          createdAt: new Date().toISOString(),
        };
        this.db
          .prepare("INSERT INTO file_changes VALUES(?,?,?,?,?,'prepared',?)")
          .run(receipt.id, workspace, file, operation, fingerprint, JSON.stringify(receipt));
        this.publishing.add(workspace + '/' + operation);
      },
      afterWrite: () => {
        if (!receipt) throw new Error('Missing file operation intent');
        this.db
          .prepare("UPDATE file_changes SET phase='applied' WHERE id=? AND phase='prepared'")
          .run(receipt.id);
      },
    });
    if (!receipt) throw new Error('Missing file operation receipt');
    return receipt;
  }
}
