import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  ApprovalRequest,
  CreateTurnRequest,
  RelayAttemptTelemetry,
  RunRecord,
} from '@hlhaya-porta/contracts';
import { EngineRpc } from './engine-rpc.js';
import { EngineSettings } from './engine-settings.js';
import type { EngineProgram } from './engine-program.js';
import { EngineTurn, identify, type EngineCallbacks } from './engine-session.js';
import { reviewEngineItem, type EngineApproval } from './engine-approvals.js';
import { Store, ApiFault } from './store.js';
type Ask = (call: string, proposal: EngineApproval, signal: AbortSignal) => Promise<string | undefined>;
export class Engines {
  private active = new Map<string, EngineTurn>();
  private readonly guards = new Set<AbortController>();
  private steering = new Map<string, Promise<void>>();
  constructor(
    readonly settings: EngineSettings,
    private store: Store,
    private busFor: (sid: string) => CapabilityBus | undefined,
    private fixture?: string,
  ) {
    store.extensionSettings.onSafeMode = () => {
      for (const controller of this.guards) controller.abort();
    };
  }
  get config() { return this.settings.current(); }
  async status(id: string, config = this.config) {
    this.store.session(id);
    const bus = this.busFor(id);
    const defaults = { engine: 'codex-app-server', available: false, billingLabel: '费用来源待核验' };
    const native = { engine: 'porta-native', available: true, billingLabel: '个人中转渠道' };
    if (this.store.extensionSettings.safe())
      return { engines: [native, { ...defaults, unavailableReason: 'SAFE_MODE' }] };
    if (!config || !bus)
      return {
        engines: [
          native,
          { ...defaults, unavailableReason: config ? 'WORKSPACE_NOT_AUTHORIZED' : 'ENGINE_UNAVAILABLE' },
        ],
      };
    await bus.workspace.verify();
    if (!this.settings.matches(config)) return { engines: [native, { ...defaults, unavailableReason: 'ENGINE_UNAVAILABLE' }] };
    const rpc = new EngineRpc(config, bus.workspace.root, this.fixture);
    try {
      return { engines: [native, await identify(rpc, config, bus.workspace.root)] };
    } catch {
      return { engines: [native, { ...defaults, unavailableReason: 'ENGINE_UNAVAILABLE' }] };
    } finally {
      await rpc.close();
    }
  }
  async preflight(id: string, input: CreateTurnRequest) {
    if (this.store.extensionSettings.safe()) throw new ApiFault(409, 'SAFE_MODE');
    if (!this.busFor(id)) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    const config = this.config;
    if (!config) throw new ApiFault(409, 'ENGINE_UNAVAILABLE');
    const s = (await this.status(id, config)).engines[1];
    if (!s?.available || !('billingFingerprint' in s)) throw new ApiFault(409, 'ENGINE_UNAVAILABLE');
    if (input.model !== undefined && input.model !== config.model)
      throw new ApiFault(409, 'ENGINE_MODEL_MISMATCH');
    if (s.billingFingerprint !== input.billingFingerprint)
      throw new ApiFault(409, 'BILLING_FINGERPRINT_CHANGED');
    return config;
  }
  async invoke(args: {
    sid: string;
    runId: string;
    text: string;
    fingerprint: string;
    role: 'planner' | 'executor';
    model?: string;
    frozen?: EngineProgram;
    signal: AbortSignal;
    beforeDispatch?: () => void;
    ask?: Ask;
    delta: EngineCallbacks['delta'];
  }) {
    const bus = this.busFor(args.sid);
    const config = args.frozen ?? this.config;
    if (!config || !bus) throw new ApiFault(403, 'ENGINE_UNAVAILABLE');
    if (this.store.extensionSettings.safe()) throw new ApiFault(409, 'SAFE_MODE');
    const model = args.model ?? config.model;
    if (model !== config.model) throw new ApiFault(409, 'ENGINE_MODEL_MISMATCH');
    await bus.workspace.verify();
    if (!this.settings.matches(config)) throw new ApiFault(409, 'ENGINE_PROGRAM_CHANGED');
    const workspace = this.store.session(args.sid).workspaceId!;
    const prior =
      args.role === 'planner' ? this.store.engineThread(args.sid, workspace, args.fingerprint) : undefined;
    const prefix =
      args.role === 'planner' && !prior && this.store.workbench.hasCompaction(args.sid)
        ? this.store.workbench.engineContextPrefix(args.sid, args.runId)
        : undefined;
    const turnText = prefix ? `${prefix}\n${args.text}` : args.text;
    const turn = new EngineTurn(config, bus.workspace.root, this.fixture);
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
      requestedModel: model,
      upstreamModel: model,
      outputStarted: false,
      status: 'in_flight',
      latencyMs: 0,
      usage: { usageKnown: false },
      createdAt: new Date(started).toISOString(),
      dispatched: false,
    };
    try {
      await turn.perform(
        { text: turnText, model, fingerprint: args.fingerprint, prior },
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
