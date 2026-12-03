import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  ApprovalRequest,
  CreateTurnRequest,
  RelayAttemptTelemetry,
  RunRecord,
} from '@hlhaya-porta/contracts';
import { EngineRpc, type EngineConfig } from './engine-rpc.js';
import { EngineTurn, identify, type EngineCallbacks } from './engine-session.js';
import { reviewEngineItem, type EngineApproval } from './engine-approvals.js';
import { Store, ApiFault } from './store.js';
type Ask = (call: string, proposal: EngineApproval, signal: AbortSignal) => Promise<string | undefined>;
export class Engines {
  private active = new Map<string, EngineTurn>();
  private readonly guards = new Set<AbortController>();
  private steering = new Map<string, Promise<void>>();
  constructor(
    readonly config: EngineConfig | undefined,
    private store: Store,
    private busFor: (sid: string) => CapabilityBus | undefined,
    private fixture?: string,
  ) {
    store.extensionSettings.onSafeMode = () => {
      for (const controller of this.guards) controller.abort();
    };
  }
  async status(id: string) {
    this.store.session(id);
    const bus = this.busFor(id);
    const defaults = { engine: 'codex-app-server', available: false, billingLabel: '费用来源待核验' };
    const native = { engine: 'porta-native', available: true, billingLabel: '个人中转渠道' };
    if (this.store.extensionSettings.safe())
      return { engines: [native, { ...defaults, unavailableReason: 'SAFE_MODE' }] };
    if (!this.config || !bus)
      return {
        engines: [
          native,
          { ...defaults, unavailableReason: this.config ? 'WORKSPACE_NOT_AUTHORIZED' : 'ENGINE_UNAVAILABLE' },
        ],
      };
    await bus.workspace.verify();
    const rpc = new EngineRpc(this.config, bus.workspace.root, this.fixture);
    try {
      return { engines: [native, await identify(rpc, this.config, bus.workspace.root)] };
    } catch {
      return { engines: [native, { ...defaults, unavailableReason: 'ENGINE_UNAVAILABLE' }] };
    } finally {
      await rpc.close();
    }
  }
  async preflight(id: string, input: CreateTurnRequest) {
    if (this.store.extensionSettings.safe()) throw new ApiFault(409, 'SAFE_MODE');
    if (!this.busFor(id)) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    const s = (await this.status(id)).engines[1];
    if (!s?.available || !('billingFingerprint' in s)) throw new ApiFault(409, 'ENGINE_UNAVAILABLE');
    if (input.model !== undefined && input.model !== this.config?.model)
      throw new ApiFault(409, 'ENGINE_MODEL_MISMATCH');
    if (s.billingFingerprint !== input.billingFingerprint)
      throw new ApiFault(409, 'BILLING_FINGERPRINT_CHANGED');
  }
  async invoke(args: {
    sid: string;
    runId: string;
    text: string;
    fingerprint: string;
    role: 'planner' | 'executor';
    model: string;
    signal: AbortSignal;
    beforeDispatch?: () => void;
    ask?: Ask;
    delta: EngineCallbacks['delta'];
  }) {
    const bus = this.busFor(args.sid);
    if (!this.config || !bus) throw new ApiFault(403, 'ENGINE_UNAVAILABLE');
    if (this.store.extensionSettings.safe()) throw new ApiFault(409, 'SAFE_MODE');
    if (args.model !== this.config.model) throw new ApiFault(409, 'ENGINE_MODEL_MISMATCH');
    await bus.workspace.verify();
    const workspace = this.store.session(args.sid).workspaceId!;
    const prior =
      args.role === 'planner' ? this.store.engineThread(args.sid, workspace, args.fingerprint) : undefined;
    const turn = new EngineTurn(this.config, bus.workspace.root, this.fixture);
    const guard = new AbortController();
    this.guards.add(guard);
    const signal = AbortSignal.any([args.signal, guard.signal]);
    if (this.store.extensionSettings.safe()) guard.abort();
    this.active.set(args.runId, turn);
    const approvals = new Map<string, string>();
    const started = Date.now();
    const telemetry: RelayAttemptTelemetry = {
      requestId: args.runId,
      attempt: 1,
      sessionId: args.sid,
      ...(args.role === 'planner' ? { runId: args.runId } : {}),
      channelId: 'codex-app-server',
      protocol: 'codex-app-server',
      engine: 'codex-cli',
      requestedModel: args.model,
      upstreamModel: args.model,
      outputStarted: false,
      status: 'in_flight',
      latencyMs: 0,
      usage: { usageKnown: false },
      createdAt: new Date(started).toISOString(),
      dispatched: false,
    };
    try {
      await turn.perform(
        { text: args.text, model: args.model, fingerprint: args.fingerprint, prior },
        {
          beforeDispatch: () => {
            signal.throwIfAborted();
            args.beforeDispatch?.();
            telemetry.dispatched = true;
            this.store.log(telemetry, args.role);
          },
          onBinding:
            args.role === 'planner'
              ? (id) => this.store.bindEngine(args.sid, workspace, args.fingerprint, id)
              : undefined,
          delta: (kind, text) => {
            if (!telemetry.outputStarted) telemetry.ttftMs = Date.now() - started;
            telemetry.outputStarted = true;
            args.delta(kind, text);
          },
          authorize: args.ask
            ? async (event, item) => {
                const proposal = await reviewEngineItem(bus, event, item);
                if (!proposal || signal.aborted) return false;
                const key = String(event.params.itemId),
                  approval = await args.ask!(key, proposal.info, signal);
                if (!approval) return false;
                if (signal.aborted || this.store.extensionSettings.safe()) {
                  this.store.workflow.settle(approval, 'failed');
                  return false;
                }
                approvals.set(key, approval);
                if (!(await proposal.verify())) {
                  this.store.workflow.settle(approval, 'failed');
                  return false;
                }
                return true;
              }
            : undefined,
          itemDone: (key, ok) => {
            const id = approvals.get(key);
            if (id) {
              this.store.workflow.settle(id, ok ? 'applied' : 'failed');
              approvals.delete(key);
            }
          },
        },
        signal,
      );
      telemetry.status = 'succeeded';
    } catch (e) {
      telemetry.status = signal.aborted ? 'cancelled' : 'failed';
      throw e;
    } finally {
      telemetry.latencyMs = Date.now() - started;
      telemetry.usage = turn.usage;
      if (telemetry.dispatched) this.store.log(telemetry, args.role);
      for (const id of approvals.values()) this.store.workflow.settle(id, 'failed');
      guard.abort();
      this.guards.delete(guard);
      this.active.delete(args.runId);
    }
  }
  steer(sid: string, id: string, expected: string) {
    const key = sid + '/' + id,
      existing = this.steering.get(key);
    if (existing) return existing;
    const task = (async () => {
      const entry = this.store.workflow.actionRead(sid, id);
      if (entry.state !== 'queued') return;
      // 先持久化挂起，即使进程在远端应答后退出也不会自动补发。
      this.store.workflow.holdEntry(sid, id);
      const turn = this.active.get(expected);
      const run = this.store.run(expected);
      if (run.sessionId !== sid || run.engine !== 'codex-app-server' || this.store.extensionSettings.safe())
        return;
      if (run.status === 'completed') {
        if (this.store.workflow.claimSteer(id)) this.store.workflow.fallbackAfter(sid, id, expected);
        return;
      }
      if (this.store.session(sid).activeRunId !== expected || !turn || !this.store.workflow.claimSteer(id))
        return;
      try {
        if (await turn.steer(entry.text)) this.store.workflow.consumeSteer(sid, id, expected);
      } catch (e) {
        if ((e as Error).message === 'ENGINE_NO_ACTIVE_TURN')
          this.store.workflow.fallbackAfter(sid, id, expected);
      }
    })().finally(() => this.steering.delete(key));
    this.steering.set(key, task);
    return task;
  }
}
