import type { DatabaseSync } from 'node:sqlite';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { workspaceAoci } from '@hlhaya-porta/capability-bus';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { z } from 'zod';
import { workspaceId } from './workspace-files.js';
import { ApiFault } from './store.js';
const count = z.number().int().nonnegative().safe();
const row = z.object({
  at: z.iso.datetime(),
  running: count,
  pending: count,
  openCircuits: count,
  halfOpen: count,
  channels: count,
});
export class Diagnostics {
  private timer: NodeJS.Timeout;
  private stop = new AbortController();
  constructor(
    private db: DatabaseSync,
    private gateway: RelayGateway,
    private version: string,
    private busFor: (id: string) => CapabilityBus | undefined,
    private program?: string,
  ) {
    db.exec('CREATE TABLE IF NOT EXISTS diagnostic_health(id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
    this.record();
    this.timer = setInterval(() => {
      try {
        this.record();
      } catch {
        /* 退出时 SQLite 可能正在关闭。 */
      }
    }, 60000);
    this.timer.unref();
  }
  private record() {
    const channels = this.gateway.routing().channels;
    const running = Number(this.db.prepare("SELECT count(*) n FROM runs WHERE status='running'").get()!.n);
    const pending = Number(
      this.db.prepare("SELECT count(*) n FROM approvals WHERE status='pending'").get()!.n,
    );
    const data = row.parse({
      at: new Date().toISOString(),
      running,
      pending,
      channels: channels.length,
      openCircuits: channels.filter((c) => c.health === 'open').length,
      halfOpen: channels.filter((c) => c.health === 'half_open').length,
    });
    this.db.prepare('INSERT INTO diagnostic_health(body) VALUES(?)').run(JSON.stringify(data));
    this.db.exec('DELETE FROM diagnostic_health WHERE id <= (SELECT max(id)-256 FROM diagnostic_health)');
  }
  async snapshot(url: URL) {
    const parsed = z
      .strictObject({ sessionId: z.uuid(), limit: z.coerce.number().int().min(1).max(100).default(20) })
      .safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) throw new ApiFault(400, 'INVALID_REQUEST');
    const { sessionId, limit } = parsed.data;
    const bus = this.busFor(sessionId);
    const audit = bus
      ? await workspaceAoci(bus.workspace, workspaceId(bus), this.program, this.stop.signal)
      : undefined;
    this.record();
    // 仅从计数与枚举重新构建文档。路径、自由文本、通道名、鉴权文件均不参与序列化。
    const rows = this.db.prepare('SELECT body FROM diagnostic_health ORDER BY id DESC LIMIT ?').all(limit);
    const cooldowns = this.gateway.groups.cooldowns();
    const cooldownCounts = Object.fromEntries(
      ['credit', 'resets', 'window', 'quota', 'rate', 'other'].map((by) => [
        by,
        cooldowns.filter((c) => c.by === by).length,
      ]),
    );
    return {
      cooldownCounts,
      routingGroups: this.gateway.groups.groups.size,
      format: 'porta-diagnostics-v1',
      version: this.version,
      createdAt: new Date().toISOString(),
      sqliteSchema: Number(this.db.prepare('PRAGMA user_version').get()!.user_version),
      snapshots: rows.map((r) => row.parse(JSON.parse(String(r.body)))),
      aoci: audit
        ? {
            status: audit.status,
            managedFiles: audit.managedFiles,
            missing: audit.missing,
            stale: audit.stale,
            orphan: audit.orphan,
            unbaselined: audit.unbaselined,
          }
        : { status: 'unbound' },
    };
  }
  close() {
    clearInterval(this.timer);
    this.stop.abort();
  }
}
