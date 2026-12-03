import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { EngineRpc, type EngineConfig, type WireEvent } from './engine-rpc.js';
import type { EngineProgram } from './engine-program.js';
import type { RelayUsageMetrics } from '@hlhaya-porta/contracts';
const clientVersion: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const safeId = z.string().min(1).max(256);
const rpcId = z.object({ id: safeId });
const count = z.number().int().nonnegative().safe();
const lastUsage = z.object({
  inputTokens: count,
  outputTokens: count,
  cachedInputTokens: count,
  reasoningOutputTokens: count.optional(),
});
const record = z.record(z.string(), z.unknown());
const fail = (s: string) => {
  throw Error(s);
};
export async function identify(rpc: EngineRpc, config: EngineConfig & Partial<EngineProgram>, cwd: string) {
  const init = z.object({ userAgent: z.string() }).parse(
    await rpc.request('initialize', {
      clientInfo: { name: 'hlhaya_porta', version: clientVersion },
      capabilities: { experimentalApi: false },
    }),
  );
  const version = init.userAgent.match(/\/(\d+\.\d+\.\d+)(?:\s|$)/)?.[1];
  if (!version || version !== '0.153.4') fail('ENGINE_VERSION_UNVERIFIED');
  rpc.notify('initialized');
  const a = z
    .object({ account: z.object({ type: z.string(), email: z.string().nullish() }).nullable() })
    .parse(await rpc.request('account/read', { refreshToken: false }));
  const c = z
    .object({ config: record })
    .parse(await rpc.request('config/read', { includeLayers: false, cwd })).config;
  if (c.mcp_servers !== undefined) {
    const external = record.safeParse(c.mcp_servers);
    if (!external.success || Object.values(external.data).some((v) => record.safeParse(v).data?.enabled !== false))
      fail('ENGINE_EXTERNAL_MCP_ENABLED');
  }
  const provider = z
    .string()
    .regex(/^[a-zA-Z0-9._-]{1,100}$/)
    .parse(c.model_provider ?? 'openai');
  if (!a.account && provider === 'openai') fail('ENGINE_AUTH_MISSING');
  const kind = a.account?.type ?? 'custom';
  const label =
    kind === 'chatgpt' && provider === 'openai' ? 'ChatGPT 账号额度' : '外部 Provider · ' + provider;
  const providers = record.safeParse(c.model_providers);
  const target = providers.success ? record.safeParse(providers.data[provider]) : undefined;
  const origin = target?.success ? String(target.data.base_url ?? '') : '';
  return {
    engine: 'codex-app-server' as const,
    available: true,
    version,
    model: config.model,
    billingLabel: label,
    billingFingerprint: createHash('sha256')
      .update(
        JSON.stringify([
          config.executable,
          config.model,
          kind,
          a.account?.email,
          provider,
          origin,
          c.openai_base_url,
          ...(config.fileIdentity && !config.preserveBillingIdentity ? [config.fileIdentity] : []),
        ]),
      )
      .digest('hex'),
  };
}

export interface EngineCallbacks {
  delta: (kind: 'text' | 'reasoning', text: string) => void;
  authorize?: (event: WireEvent, item: Record<string, unknown> | undefined) => Promise<boolean>;
  itemDone?: (id: string, success: boolean) => void;
  beforeDispatch: () => void;
  onBinding?: (id: string) => void;
}
export class EngineTurn {
  thread = '';
  turn = '';
  usage: RelayUsageMetrics = { usageKnown: false };
  private ended = false;
  private startReceipt?: Promise<string>;
  private rpc: EngineRpc;
  constructor(
    readonly config: EngineConfig,
    private cwd: string,
    fixture?: string,
  ) {
    this.rpc = new EngineRpc(config, cwd, fixture);
  }
  async steer(text: string) {
    if (this.ended) throw Error('ENGINE_NO_ACTIVE_TURN');
    if (!this.turn && this.startReceipt) await this.startReceipt.catch(() => '');
    if (!this.thread || !this.turn) return false;
    if (this.ended) throw Error('ENGINE_NO_ACTIVE_TURN');
    const r = z.object({ turnId: safeId }).parse(
      await this.rpc.request('turn/steer', {
        threadId: this.thread,
        expectedTurnId: this.turn,
        input: [{ type: 'text', text, text_elements: [] }],
      }),
    );
    return r.turnId === this.turn;
  }
  async perform(
    input: { text: string; fingerprint: string; prior?: string; model?: string },
    cb: EngineCallbacks,
    signal: AbortSignal,
  ) {
    const rpc = this.rpc;
    let finish!: () => void, reject!: (e: Error) => void;
    const terminal = new Promise<void>((y, n) => {
      finish = y;
      reject = n;
    });
    void terminal.catch(() => {});
    const items = new Map<string, Record<string, unknown>>(),
      seen = new Set<string>();
    const early: WireEvent[] = [];
    const abort = () => {
      if (this.turn)
        void rpc.request('turn/interrupt', { threadId: this.thread, turnId: this.turn }, 800).catch(() => {});
      reject(Error('CANCELLED'));
      void rpc.close();
    };
    rpc.onEnd = () => reject(Error('ENGINE_CLOSED'));
    const handle = (v: WireEvent) => {
      const p = v.params,
        item = record.safeParse(p.item);
      const turn = v.method === 'turn/completed' ? rpcId.safeParse(p.turn).data?.id : p.turnId;
      if (p.threadId !== this.thread || turn !== this.turn) {
        if (v.id !== undefined) rpc.reject(v.id);
        return;
      }
      if (v.id !== undefined) {
        const id = v.id,
          key = v.method + '/' + p.itemId;
        if (
          !['item/fileChange/requestApproval', 'item/commandExecution/requestApproval'].includes(v.method)
        ) {
          rpc.reject(id);
          return;
        }
        if (seen.has(key) || typeof p.itemId !== 'string') {
          rpc.reply(id, { decision: 'decline' });
          return;
        }
        seen.add(key);
        void Promise.resolve(cb.authorize?.(v, items.get(p.itemId)))
          .then((ok) => {
            if (!this.ended && !signal.aborted) rpc.reply(id, { decision: ok ? 'accept' : 'decline' });
          })
          .catch(() => {
            if (!this.ended)
              try {
                rpc.reply(id, { decision: 'decline' });
              } catch {}
          });
        return;
      }
      if (v.method === 'item/started' && item.success && typeof item.data.id === 'string') {
        if (items.size > 512) fail('ENGINE_ITEM_LIMIT');
        items.set(item.data.id, item.data);
      }
      if (v.method === 'item/completed' && item.success && typeof item.data.id === 'string') {
        cb.itemDone?.(item.data.id, ['completed', 'success'].includes(String(item.data.status)));
        items.delete(item.data.id);
      }
      if (v.method === 'item/agentMessage/delta' || v.method === 'item/reasoning/summaryTextDelta') {
        const text = z.string().max(512000).parse(p.delta);
        cb.delta(v.method.includes('reasoning') ? 'reasoning' : 'text', text);
      }
      if (v.method === 'thread/tokenUsage/updated') {
        const u = z.object({ last: lastUsage }).parse(p.tokenUsage).last;
        this.usage = {
          usageKnown: true,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          cachedInputTokens: u.cachedInputTokens,
          reasoningTokens: u.reasoningOutputTokens,
        };
      }
      if (v.method === 'turn/completed') {
        const state = z.object({ status: z.string() }).parse(p.turn).status;
        this.ended = true;
        if (state === 'completed') finish();
        else reject(Error(state === 'interrupted' ? 'CANCELLED' : 'ENGINE_TURN_FAILED'));
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      signal.throwIfAborted();
      const identity = await identify(rpc, this.config, this.cwd);
      if (identity.billingFingerprint !== input.fingerprint) fail('BILLING_FINGERPRINT_CHANGED');
      const args = {
        cwd: this.cwd,
        model: input.model ?? this.config.model,
        approvalPolicy: 'untrusted',
        approvalsReviewer: 'user',
        sandbox: cb.authorize ? 'workspace-write' : 'read-only',
        config: { 'sandbox_workspace_write.network_access': false, web_search: 'disabled' },
      };
      const opened = await rpc.request(
        input.prior ? 'thread/resume' : 'thread/start',
        input.prior ? { ...args, threadId: input.prior } : args,
      );
      this.thread = z.object({ thread: rpcId }).parse(opened).thread.id;
      if (input.prior && this.thread !== input.prior) fail('ENGINE_THREAD_MISMATCH');
      cb.onBinding?.(this.thread);
      rpc.onEvent = (v) => {
        if (!this.turn) {
          if (early.length >= 256) fail('ENGINE_EVENT_LIMIT');
          early.push(v);
          return;
        }
        handle(v);
      };
      signal.throwIfAborted();
      cb.beforeDispatch();
      // workspace-write 可以无回调应用树内补丁，因此实际回合从只读策略开始，每次写入单独审定。
      this.startReceipt = rpc.request('turn/start', {
        threadId: this.thread,
        cwd: this.cwd,
        approvalPolicy: 'untrusted',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        input: [{ type: 'text', text: input.text, text_elements: [] }],
      }).then((started) => z.object({ turn: rpcId }).parse(started).turn.id);
      this.turn = await this.startReceipt;
      for (const e of early) handle(e);
      await terminal;
    } finally {
      this.ended = true;
      signal.removeEventListener('abort', abort);
      await rpc.close();
    }
  }
}
