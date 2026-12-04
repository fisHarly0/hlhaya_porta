import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import {
  redactSecrets,
  type ApprovalRequest,
  type RemoteBridgeAuditEntry,
  type RemoteBridgePairTicket,
  type RemoteBridgeState,
  type SaveRemoteBridgeConfigInput,
} from '@hlhaya-porta/contracts';
import type { Runs } from './runs.js';
import { ApiFault, type Store } from './store.js';

const bridgeSchema = `
CREATE TABLE IF NOT EXISTS remote_bridge_audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  event TEXT NOT NULL,
  chat_id TEXT,
  detail TEXT NOT NULL
);
`;

export const saveRemoteBridgeConfigInput = z.strictObject({
  enabled: z.boolean(),
  apiBaseUrl: z.string().trim().min(1).max(512),
  pollIntervalMs: z.int().min(300).max(60_000).optional(),
}) satisfies z.ZodType<SaveRemoteBridgeConfigInput>;

interface PersistedBridgeConfig {
  enabled: boolean;
  apiBaseUrl: string;
  pollIntervalMs: number;
  pairedChatId: string | null;
  pairCode: string | null;
  pairExpiresAt: string | null;
  lastUpdateId: number;
  notifiedApprovals: string[];
  lastPolledAt?: string;
  lastError?: string;
}

const DEFAULT_CFG: PersistedBridgeConfig = {
  enabled: false,
  apiBaseUrl: 'https://api.telegram.org',
  pollIntervalMs: 2500,
  pairedChatId: null,
  pairCode: null,
  pairExpiresAt: null,
  lastUpdateId: 0,
  notifiedApprovals: [],
};

function validateEndpointUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ApiFault(400, 'INVALID_REMOTE_ENDPOINT');
  }
  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback)) {
    throw new ApiFault(400, 'INSECURE_REMOTE_ENDPOINT');
  }
  return u.href.replace(/\/+$/, '');
}

export function deriveApprovalConfirmCode(approval: ApprovalRequest): string {
  const preimage = approval.fileSnapshots?.length
    ? approval.fileSnapshots.map((s) => [
        s.path,
        s.existedBefore,
        s.existedBefore ? s.beforeSha256 : null,
        s.afterSha256,
      ])
    : approval.payload;
  return createHash('sha256')
    .update(JSON.stringify([approval.id, preimage]))
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
}

function safeCodeEquals(expected: string, actual: string): boolean {
  const a = Buffer.from(expected.toUpperCase(), 'utf8');
  const b = Buffer.from(actual.trim().toUpperCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

const SETTING_KEY = 'remote_bridge_config';

export class RemoteBridgeService {
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private activePoll?: Promise<void>;

  constructor(
    private db: DatabaseSync,
    private store: Store,
    private runs: Runs,
    private busFor: (sessionId: string) => CapabilityBus | undefined,
    private resolveToken: () => Promise<string | undefined>,
  ) {
    db.exec(bridgeSchema);
    this.scheduleLoop();
  }

  private loadCfg(): PersistedBridgeConfig {
    const row = this.db.prepare('SELECT value FROM host_settings WHERE key = ?').get(SETTING_KEY);
    if (!row) return { ...DEFAULT_CFG, notifiedApprovals: [] };
    try {
      return { ...DEFAULT_CFG, ...(JSON.parse(String(row.value)) as Partial<PersistedBridgeConfig>) };
    } catch {
      return { ...DEFAULT_CFG, notifiedApprovals: [] };
    }
  }

  private saveCfg(cfg: PersistedBridgeConfig): void {
    this.store.write(() => {
      this.db
        .prepare(
          'INSERT INTO host_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        .run(SETTING_KEY, JSON.stringify(cfg));
    });
  }

  private audit(event: string, chatId: string | undefined, detail: string): void {
    const clean = redactSecrets(detail).text.slice(0, 600);
    this.store.write(() => {
      this.db
        .prepare('INSERT INTO remote_bridge_audit(at, event, chat_id, detail) VALUES(?, ?, ?, ?)')
        .run(new Date().toISOString(), event, chatId ?? null, clean);
    });
  }

  private recentAudit(limit = 30): RemoteBridgeAuditEntry[] {
    return this.db
      .prepare('SELECT id, at, event, chat_id, detail FROM remote_bridge_audit ORDER BY id DESC LIMIT ?')
      .all(limit)
      .map((r) => ({
        id: Number(r.id),
        at: String(r.at),
        event: String(r.event),
        ...(r.chat_id ? { chatId: String(r.chat_id) } : {}),
        detail: String(r.detail),
      }));
  }

  async state(): Promise<RemoteBridgeState> {
    const cfg = this.loadCfg();
    const token = await this.resolveToken();
    const validTicket =
      cfg.pairCode && cfg.pairExpiresAt && Date.parse(cfg.pairExpiresAt) > Date.now()
        ? { code: cfg.pairCode, expiresAt: cfg.pairExpiresAt }
        : null;
    return {
      enabled: cfg.enabled,
      apiBaseUrl: cfg.apiBaseUrl,
      pollIntervalMs: cfg.pollIntervalMs,
      hasBotToken: Boolean(token?.trim()),
      pairedChatId: cfg.pairedChatId,
      activePairTicket: validTicket,
      ...(cfg.lastPolledAt ? { lastPolledAt: cfg.lastPolledAt } : {}),
      ...(cfg.lastError ? { lastError: cfg.lastError } : {}),
      audit: this.recentAudit(),
    };
  }

  async saveConfig(input: SaveRemoteBridgeConfigInput): Promise<RemoteBridgeState> {
    const cleanBase = validateEndpointUrl(input.apiBaseUrl);
    const cfg = this.loadCfg();
    cfg.enabled = input.enabled;
    cfg.apiBaseUrl = cleanBase;
    if (input.pollIntervalMs !== undefined) cfg.pollIntervalMs = input.pollIntervalMs;
    cfg.lastError = undefined;
    this.saveCfg(cfg);
    this.audit('config_updated', undefined, `enabled=${cfg.enabled} endpoint=${cleanBase}`);
    this.scheduleLoop();
    return this.state();
  }

  createPairCode(): RemoteBridgePairTicket {
    const cfg = this.loadCfg();
    const code = String(randomInt(100_000, 1_000_000));
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    cfg.pairCode = code;
    cfg.pairExpiresAt = expiresAt;
    this.saveCfg(cfg);
    this.audit('pair_code_issued', undefined, `已签发 6 位一次性配对码（有效期至 ${expiresAt}）`);
    return { code, expiresAt };
  }

  async unpair(): Promise<RemoteBridgeState> {
    const cfg = this.loadCfg();
    const prev = cfg.pairedChatId;
    cfg.pairedChatId = null;
    cfg.pairCode = null;
    cfg.pairExpiresAt = null;
    this.saveCfg(cfg);
    this.audit('unpaired', prev ?? undefined, '已解除远程账号配对绑定');
    return this.state();
  }

  private scheduleLoop(): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    const cfg = this.loadCfg();
    if (!cfg.enabled) return;
    this.timer = setTimeout(() => {
      void this.pollOnce()
        .catch(() => {})
        .finally(() => this.scheduleLoop());
    }, cfg.pollIntervalMs);
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    await this.activePoll?.catch(() => {});
  }

  private async sendMessage(baseUrl: string, token: string, chatId: string, text: string): Promise<void> {
    const scrubbed = redactSecrets(text).text;
    const res = await fetch(`${baseUrl}/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: scrubbed }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`IM_SEND_HTTP_${res.status}`);
  }

  private pendingApprovals(): ApprovalRequest[] {
    return this.db
      .prepare("SELECT id FROM approvals WHERE status = 'pending' ORDER BY rowid")
      .all()
      .map((r) => this.store.workflow.approval(String(r.id)));
  }

  private async verifyLivePreimages(approval: ApprovalRequest): Promise<boolean> {
    if (!approval.fileSnapshots?.length) return true;
    const bus = this.busFor(approval.sessionId);
    if (!bus) return false;
    for (const snap of approval.fileSnapshots) {
      let liveSha: string | null = null;
      try {
        liveSha = (await bus.workspace.readText(snap.path)).sha256;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false;
      }
      const expected = snap.existedBefore ? snap.beforeSha256 : null;
      if (liveSha !== expected) return false;
    }
    return true;
  }

  private async handleAuthorizedCommand(
    baseUrl: string,
    token: string,
    chatId: string,
    rawText: string,
  ): Promise<void> {
    const parts = rawText.trim().split(/\s+/);
    const cmd = (parts[0] ?? '').toLowerCase();

    if (cmd === '/status') {
      const state = this.store.trayActivity();
      const pending = this.pendingApprovals().length;
      const safe = this.store.extensionSettings.safe();
      await this.sendMessage(
        baseUrl,
        token,
        chatId,
        `[Porta 状态] 运行态: ${state} · 会话数: ${this.store.sessions().length} · 待审批: ${pending} · SafeMode: ${safe ? 'ON' : 'OFF'}`,
      );
      this.audit('cmd_status', chatId, '返回脱敏运行摘要');
      return;
    }

    if (cmd === '/pending') {
      const list = this.pendingApprovals();
      if (list.length === 0) {
        await this.sendMessage(baseUrl, token, chatId, '当前无待审批项。');
      } else {
        const lines = list.map((a) => {
          const code = deriveApprovalConfirmCode(a);
          return `• ${a.title} (${a.summary})\n  ID: ${a.id}\n  确认码: ${code}`;
        });
        await this.sendMessage(baseUrl, token, chatId, `[待审批列表]\n${lines.join('\n')}`);
      }
      this.audit('cmd_pending', chatId, `查询待审批列表（${list.length} 项）`);
      return;
    }

    if (cmd === '/approve' || cmd === '/reject') {
      const approvalId = parts[1] ?? '';
      const codeArg = parts[2] ?? '';
      if (this.store.extensionSettings.safe()) {
        this.audit('rejected_safe_mode', chatId, `Safe Mode 开启下拒绝远程 ${cmd} ${approvalId}`);
        await this.sendMessage(baseUrl, token, chatId, '拒绝执行：当前处于扩展安全模式（Safe Mode）。');
        return;
      }
      let approval: ApprovalRequest;
      try {
        approval = this.store.workflow.approval(approvalId);
      } catch {
        this.audit('rejected_not_found', chatId, `审批单不存在：${approvalId}`);
        await this.sendMessage(baseUrl, token, chatId, '拒绝执行：找不到对应的待审批单。');
        return;
      }
      if (approval.status !== 'pending') {
        this.audit('rejected_replay_or_stale', chatId, `拒绝重复或已结案审批：${approvalId} (${approval.status})`);
        await this.sendMessage(baseUrl, token, chatId, `拒绝执行：审批单状态已变更为 ${approval.status}，不可重复操作。`);
        return;
      }

      if (cmd === '/approve') {
        if (!codeArg) {
          this.audit('rejected_bad_code', chatId, `缺少前像确认码：${approvalId}`);
          await this.sendMessage(baseUrl, token, chatId, '拒绝执行：/approve 必须附带 6 位确认码。');
          return;
        }
        const preimageIntact = await this.verifyLivePreimages(approval);
        if (!preimageIntact) {
          this.audit('rejected_preimage_stale', chatId, `磁盘前像已漂移，拒绝远程批准：${approvalId}`);
          await this.sendMessage(baseUrl, token, chatId, '拒绝执行：磁盘目标文件前像已变更，原确认码已失效。');
          return;
        }
        const expectedCode = deriveApprovalConfirmCode(approval);
        if (!safeCodeEquals(expectedCode, codeArg)) {
          this.audit('rejected_bad_code', chatId, `确认码错误，拒绝远程批准：${approvalId}`);
          await this.sendMessage(baseUrl, token, chatId, '拒绝执行：确认码不匹配。');
          return;
        }
        const decided = this.runs.loop.decision(approvalId, true);
        this.audit('approved_remote', chatId, `远程批准生效：${approvalId}`);
        await this.sendMessage(baseUrl, token, chatId, `已批准审批单 ${approvalId}（状态：${decided.status}）。`);
        return;
      }

      const decided = this.runs.loop.decision(approvalId, false);
      this.audit('rejected_remote', chatId, `远程拒绝生效：${approvalId}`);
      await this.sendMessage(baseUrl, token, chatId, `已拒绝审批单 ${approvalId}（状态：${decided.status}）。`);
      return;
    }

    this.audit('unsupported_command', chatId, `拦截未开放指令：${cmd}`);
    await this.sendMessage(baseUrl, token, chatId, '仅支持受控指令：/status、/pending、/approve <id> <code>、/reject <id>');
  }

  private async pushPendingApprovals(baseUrl: string, token: string, chatId: string, cfg: PersistedBridgeConfig) {
    const notifiedSet = new Set(cfg.notifiedApprovals);
    for (const a of this.pendingApprovals()) {
      if (notifiedSet.has(a.id)) continue;
      const code = deriveApprovalConfirmCode(a);
      await this.sendMessage(
        baseUrl, token, chatId,
        `[Porta 待审批] ${a.title} · ${a.summary}\nID: ${a.id}\n确认码: ${code}\n批准: /approve ${a.id} ${code}\n拒绝: /reject ${a.id}`,
      );
      notifiedSet.add(a.id);
      this.audit('approval_pushed', chatId, `已推送待审批单 ${a.id}`);
    }
    cfg.notifiedApprovals = [...notifiedSet].slice(-200);
  }

  async pollOnce(): Promise<RemoteBridgeState> {
    if (this.activePoll) { await this.activePoll; return this.state(); }
    const work = this.performPoll();
    this.activePoll = work;
    try { await work; } finally { this.activePoll = undefined; }
    return this.state();
  }

  private async performPoll(): Promise<void> {
    const cfg = this.loadCfg();
    if (!cfg.enabled) return;
    const baseUrl = validateEndpointUrl(cfg.apiBaseUrl);
    const token = (await this.resolveToken())?.trim();
    if (!token) { cfg.lastError = 'BOT_TOKEN_MISSING'; this.saveCfg(cfg); return; }

    try {
      if (cfg.pairedChatId) await this.pushPendingApprovals(baseUrl, token, cfg.pairedChatId, cfg);

      const res = await fetch(`${baseUrl}/bot${encodeURIComponent(token)}/getUpdates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offset: cfg.lastUpdateId + 1, limit: 25, timeout: 0 }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`IM_POLL_HTTP_${res.status}`);
      const json = (await res.json()) as {
        result?: Array<{ update_id: number; message?: { chat?: { id?: string | number }; text?: string } }>;
      };
      for (const u of Array.isArray(json.result) ? json.result : []) {
        if (!Number.isInteger(u.update_id) || u.update_id <= cfg.lastUpdateId) continue;
        cfg.lastUpdateId = u.update_id;
        const chatId = u.message?.chat?.id !== undefined ? String(u.message.chat.id) : '';
        const text = String(u.message?.text ?? '').trim();
        if (!chatId || !text) continue;

        if (cfg.pairedChatId !== chatId) {
          const pairMatch = /^\/pair\s+(\d{6})$/i.exec(text);
          const ticketValid =
            pairMatch && cfg.pairCode && cfg.pairExpiresAt &&
            Date.parse(cfg.pairExpiresAt) > Date.now() && safeCodeEquals(cfg.pairCode, pairMatch[1]!);

          if (ticketValid) {
            cfg.pairedChatId = chatId;
            cfg.pairCode = null;
            cfg.pairExpiresAt = null;
            this.saveCfg(cfg);
            this.audit('paired', chatId, '6 位一次性配对码核验通过，已绑定唯一远程审批账号');
            await this.sendMessage(baseUrl, token, chatId, `配对成功：已绑定受控审批会话（Chat ID: ${chatId}）。`);
            await this.pushPendingApprovals(baseUrl, token, chatId, cfg);
          } else {
            // 未配对来源一律静默丢弃（零出站回复），仅记安全审计
            this.audit('unpaired_dropped', chatId, '拦截并静默丢弃未配对账号消息');
          }
          continue;
        }

        await this.handleAuthorizedCommand(baseUrl, token, chatId, text);
      }

      cfg.lastPolledAt = new Date().toISOString();
      cfg.lastError = undefined;
      this.saveCfg(cfg);
    } catch (err) {
      cfg.lastError = redactSecrets(err instanceof Error ? err.message : String(err)).text.slice(0, 160);
      this.saveCfg(cfg);
    }
  }

  async route(
    req: IncomingMessage,
    url: URL,
    parseBody: <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>,
  ): Promise<{ status: number; data: unknown } | undefined> {
    const p = url.pathname;
    const m = req.method;
    if (!p.startsWith('/api/remote-bridge/')) return undefined;
    if (p === '/api/remote-bridge/state' && m === 'GET') {
      return { status: 200, data: await this.state() };
    }
    if (p === '/api/remote-bridge/config' && m === 'POST') {
      const body = await parseBody(req, saveRemoteBridgeConfigInput);
      return { status: 200, data: await this.saveConfig(body) };
    }
    if (p === '/api/remote-bridge/pair-code' && m === 'POST') {
      await parseBody(req, z.strictObject({}));
      return { status: 201, data: this.createPairCode() };
    }
    if (p === '/api/remote-bridge/unpair' && m === 'POST') {
      await parseBody(req, z.strictObject({}));
      return { status: 200, data: await this.unpair() };
    }
    if (p === '/api/remote-bridge/poll-once' && m === 'POST') {
      await parseBody(req, z.strictObject({}));
      return { status: 200, data: await this.pollOnce() };
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
}
