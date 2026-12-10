import { createParser } from 'eventsource-parser';
import { createHash } from 'node:crypto';
import type {
  RelayChannelConfig,
  RelayRoutingPolicy,
  RelayAttemptTelemetry,
  RelayInvokeRequest,
  RelayStreamEvent,
  SemanticStartSignal,
} from '@hlhaya-porta/contracts';
import type { GroupMember, RoutingGroup } from '@hlhaya-porta/contracts';
import { RoutingGroups, groupSchema } from './routing-groups.js';
import { presetFetch } from './preset-catalog.js';
import { fetchRelay } from './preset-network.js';
import { PresetFault } from './preset-types.js';
export * from './preset-catalog.js';
export { maskProxyUrl, resolveProxyUrl } from './proxy-transport.js';
export {
  fetchWebPage,
  validateWebFetchUrl,
  WebFetchFault,
  type WebFetchOptions,
  type WebFetchResult,
} from './web-fetch.js';
import { maskProxyUrl } from './proxy-transport.js';
export { groupSchema };
export { clientInput } from './client-input.js';
export { ClientOutput } from './client-output.js';
import type { BudgetAccess } from './budget-gate.js';
export type { BudgetAccess } from './budget-gate.js';
import { Breaker } from './breaker.js';
import { balanceUrl, readBalance } from './balance.js';
import { createEmbeddings } from './embeddings.js';
import { channelSchema, policySchema, candidates, RelayFault } from './config.js';
import { WireStream } from './stream.js';
import { makeRequest } from './request.js';
export { channelSchema, policySchema } from './config.js';

import { credential, type CredentialResolver } from './credential.js';
export type { CredentialResolver } from './credential.js';
export interface InvokeOptions {
  capabilityProbe?: boolean;
  signal?: AbortSignal;
  onEvent: (event: RelayStreamEvent) => void | Promise<void>;
  /** 在所有异步准备与出站审计后检查该次调用的最终授权；拒绝不会尝试其他渠道。 */
  beforeSend?: (entry: RelayAttemptTelemetry) => void | Promise<void>;
  onDispatch?: (entry: RelayAttemptTelemetry) => void | Promise<void>;
  onAttempt?: (entry: RelayAttemptTelemetry) => void | Promise<void>;
}
const defaults = { ttftTimeoutMs: 30_000, idleChunkTimeoutMs: 45_000, totalTimeoutMs: 180_000 };

export class RelayGateway {
  budget?: BudgetAccess;
  private readonly channels: RelayChannelConfig[];
  private readonly policy: RelayRoutingPolicy;
  private readonly breakers = new Map<string, Breaker>();
  constructor(
    channels: RelayChannelConfig[],
    policy: RelayRoutingPolicy,
    private resolve: CredentialResolver,
  ) {
    this.policy = policySchema.parse(policy);
    this.channels = channelSchema.array().parse(channels);
    for (const c of this.channels) {
      if (this.breakers.has(c.id)) throw new RelayFault('DUPLICATE_CHANNEL');
      this.breakers.set(c.id, new Breaker(this.policy.circuitBreaker));
    }
  }
  readonly groups = new RoutingGroups();
  register(input: RelayChannelConfig) {
    const c = channelSchema.parse(input);
    if (this.breakers.has(c.id) || c.id.startsWith('group/')) throw new RelayFault('DUPLICATE_CHANNEL');
    this.breakers.set(c.id, new Breaker(this.policy.circuitBreaker));
    this.channels.push(c);
  }
  replaceManaged(input: RelayChannelConfig) {
    const next = channelSchema.parse(input);
    const i = this.channels.findIndex(c => c.id === next.id && c.managed);
    if (i < 0 || !next.managed) throw new RelayFault('MANAGED_CHANNEL_REQUIRED');
    this.channels[i] = next;
    this.breakers.set(next.id, new Breaker(this.policy.circuitBreaker));
  }
  removeManaged(id: string) {
    const i = this.channels.findIndex(c => c.id === id && c.managed);
    if (i < 0) throw new RelayFault('MANAGED_CHANNEL_REQUIRED');
    this.channels.splice(i, 1);
    this.breakers.delete(id);
    this.groups.unrest(id);
  }
  models(id: string, models: string[]) {
    const c = this.channels.find((c) => c.id === id);
    if (c) c.supportedModels = [...new Set(models)];
  }
  saveGroup(group: RoutingGroup) {
    for (const m of group.members) this.resolvePin(m.channelId, m.model);
    return this.groups.save(group);
  }
  async connectivity(signal:AbortSignal) {
    const channels=this.channels.filter(c=>c.enabled);
    let next=0,reachable=0,unreachable=0;
    const budget=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
    async function worker(){
      while(next<channels.length && !budget.aborted){
        const channel=channels[next++]!;
        try{
          const res=await presetFetch(channel.baseUrl,{method:'HEAD',proxyUrl:channel.proxyUrl,signal:AbortSignal.any([budget,AbortSignal.timeout(2500)])});
          await res.body?.cancel();reachable++;
        }catch{unreachable++;}
      }
    }
    await Promise.all(Array.from({length:Math.min(4,channels.length)},worker));
    signal.throwIfAborted();
    return {reachable,unreachable,unchecked:channels.length-reachable-unreachable};
  }
  setMode(mode: RelayRoutingPolicy['mode']) {
    this.policy.mode = mode;
  }
  describeChannels() {
    return this.channels.map((c) => ({
      id: c.id,
      channelId: c.id,
      name: c.name,
      enabled: c.enabled,
      protocol: c.protocol,
      credentialRef: c.noKey ? undefined : c.credentialRef,
      baseUrl:c.baseUrl, proxyUrl: maskProxyUrl(c.proxyUrl), managed:!!c.managed, modelMapping:c.modelMapping ? {...c.modelMapping}:undefined,
      models: [...new Set([...(c.supportedModels ?? []), ...Object.keys(c.modelMapping ?? {})])],
    }));
  }
  routing() {
    return {
      mode: this.policy.mode,
      channels: this.channels.map((c) => ({
        id: c.id,
        name: c.name,
        enabled: c.enabled,
        protocol: c.protocol,
        health: this.health(c.id) ?? 'healthy',
        canReadBalance: !!balanceUrl(c),
      })),
    };
  }
  balance(id: string) {
    return readBalance(
      this.channels.find((c) => c.id === id),
      this.resolve,
    );
  }
  embed(id: string, model: string, inputs: string[], signal?: AbortSignal) {
    return createEmbeddings(this.channels.find((c) => c.id === id), model, inputs, this.resolve, signal);
  }
  health(id: string) {
    return this.breakers.get(id)?.state();
  }
  catalog() {
    const rows = this.channels
      .filter((c) => c.enabled)
      .flatMap((c) =>
        [...new Set([...(c.supportedModels ?? []), ...Object.keys(c.modelMapping ?? {})])].map((model) => ({
          channelId: c.id,
          model,
          capability: 'text' as const,
        })),
      );
    return [
      ...rows,
      ...Array.from(this.groups.groups.keys(), (id) => ({
        channelId: 'group/' + id,
        model: 'group/' + id,
        capability: 'text' as const,
      })),
    ];
  }
  resolvePin(channelId: string, requestedModel: string): string {
    if (channelId.startsWith('group/')) {
      const g = this.groups.groups.get(channelId.slice(6));
      if (!g || requestedModel !== channelId) throw new RelayFault('PINNED_MODEL_UNAVAILABLE');
      return this.groups.pin(g, (id, m) => {
        const c = this.channels.find((x) => x.id === id)!;
        return JSON.stringify([this.resolvePin(id, m), c.baseUrl, c.protocol, c.credentialRef]);
      });
    }
    const c = this.channels.find((c) => c.enabled && c.id === channelId);
    if (!c) throw new RelayFault('PINNED_CHANNEL_UNAVAILABLE');
    const mapped = Object.hasOwn(c.modelMapping ?? {}, requestedModel);
    if (!requestedModel || !(mapped || c.supportedModels?.includes(requestedModel)))
      throw new RelayFault('PINNED_MODEL_UNAVAILABLE');
    const actual = mapped ? c.modelMapping![requestedModel] : requestedModel;
    if (!actual?.trim()) throw new RelayFault('PINNED_MODEL_UNAVAILABLE');
    return actual;
  }
  async invoke(r: RelayInvokeRequest, options: InvokeOptions): Promise<void> {
    r = structuredClone(r);
    const g = r.model.startsWith('group/') ? this.groups.groups.get(r.model.slice(6)) : undefined;
    const group = g && (!r.strictPin || r.preferredChannelId === r.model) ? g : undefined;
    if (r.model.startsWith('group/') && !group) {
      await options.onEvent({
        type: 'error',
        code: 'GROUP_UNAVAILABLE',
        message: 'GROUP_UNAVAILABLE',
        retryable: false,
        afterOutputStarted: false,
      });
      return;
    }
    if (r.pinnedUpstreamModel !== undefined && !r.strictPin) {
      await options.onEvent({
        type: 'error',
        code: 'INVALID_PIN',
        message: 'INVALID_PIN',
        retryable: false,
        afterOutputStarted: false,
      });
      return;
    }
    let pinned: string | undefined;
    if (r.strictPin) {
      try {
        if (!options.beforeSend) throw new RelayFault('DISPATCH_GATE_REQUIRED');
        pinned = this.resolvePin(r.preferredChannelId ?? '', r.model);
        if (r.pinnedUpstreamModel !== undefined && pinned !== r.pinnedUpstreamModel)
          throw new RelayFault('PIN_CHANGED');
      } catch (e) {
        const code = e instanceof RelayFault ? e.code : 'INVALID_PIN';
        await options.onEvent({
          type: 'error',
          channelId: r.preferredChannelId,
          code,
          message: code,
          retryable: false,
          afterOutputStarted: false,
        });
        return;
      }
    }
    const plan = group ? this.groups.plan(group, r) : undefined;
    const normal = r.strictPin
      ? this.channels.filter((c) => c.id === r.preferredChannelId && c.enabled)
      : candidates(this.channels, this.policy, r.model, r.preferredChannelId);
    const ordered = plan
      ? plan.members.flatMap((member) => {
          const channel = this.channels.find((c) => c.enabled && c.id === member.channelId);
          return channel ? [{ channel, member }] : [];
        })
      : normal.map((channel) => ({ channel, member: undefined as GroupMember | undefined }));
    const started = Date.now();
    const deadline = started + (ordered[0]?.channel.timeouts ?? defaults).totalTimeoutMs;
    let previous: string | undefined,
      code = ordered.length ? 'NO_AVAILABLE_CHANNEL' : 'NO_MATCHING_CHANNEL',
      attempt = 0;
    const error = (retryable: boolean, afterOutputStarted = false) =>
      options.onEvent({
        type: 'error',
        channelId: previous,
        code,
        message: code,
        retryable,
        afterOutputStarted,
      });
    for (const { channel: c, member } of ordered) {
      if (options.signal?.aborted) {
        code = 'CANCELLED';
        return error(false);
      }
      if (Date.now() >= deadline) {
        code = 'TOTAL_TIMEOUT';
        return error(true);
      }
      if (attempt >= this.policy.maxAttempts) break;
      if (!this.channels.includes(c) || !c.enabled) continue;
      const denial = this.budget?.denial(c.id, group?.id);
      if (denial) { code = denial; continue; }
      const release = this.breakers.get(c.id)!.admit();
      if (!release) continue;
      attempt++;
      const upstreamModel = member
        ? this.resolvePin(c.id, member.model)
        : (pinned ?? (Object.hasOwn(c.modelMapping ?? {}, r.model) ? c.modelMapping![r.model] : r.model));
      try {
        if (previous)
          await options.onEvent({
            type: 'channel_failover',
            fromChannelId: previous,
            toChannelId: c.id,
            reason: code,
            attempt,
            preOutput: true,
          });
        previous = c.id;
        await options.onEvent({ type: 'channel_selected', channelId: c.id, attempt, upstreamModel });
      } catch (e) {
        release('neutral');
        throw e;
      }
      const begin = Date.now(),
        time = c.timeouts ?? defaults;
      const control = new AbortController();
      const signal = options.signal ? AbortSignal.any([options.signal, control.signal]) : control.signal;
      let timer: NodeJS.Timeout | undefined,
        ttftMs: number | undefined,
        httpStatus: number | undefined,
        gateDenied = false,
        finalGateEntered = false,
        connecting = false,
        dispatched = false;
      const arm = (ms: number, reason: string) => {
        clearTimeout(timer);
        const remaining = deadline - Date.now();
        timer = setTimeout(
          () => control.abort(new RelayFault(remaining <= ms ? 'TOTAL_TIMEOUT' : reason)),
          Math.max(1, Math.min(remaining, ms)),
        );
      };
      const pending: RelayStreamEvent[] = [];
      const semantic = (kind: SemanticStartSignal) => {
        if (ttftMs === undefined) {
          ttftMs = Date.now() - begin;
          pending.push({ type: 'output_started', channelId: c.id, attempt, firstSignal: kind, ttftMs });
        }
        arm(time.idleChunkTimeoutMs, 'IDLE_TIMEOUT');
      };
      const stream = new WireStream(options.capabilityProbe ? {...c,parseInlineThinkTag:true} : c, semantic);
      const telemetry = (status: RelayAttemptTelemetry['status'], errorCode?: string): RelayAttemptTelemetry => {
        const uncertain =
          dispatched &&
          status !== 'succeeded' &&
          (httpStatus === undefined || httpStatus < 400 || Boolean(r.strictPin && httpStatus >= 500));
        return {
          requestId: r.requestId,
          runId: r.runId,
          sessionId: r.sessionId,
          attempt,
          channelId: c.id,
          protocol: c.protocol,
          requestedModel: r.model,
          groupId: group?.id,
          affinityWhy: plan?.why,
          clientAgent: r.clientAgent,
          countingBasis:
            c.protocol +
            '/usage-v1/' +
            createHash('sha256').update(c.baseUrl.replace(/\/+$/, '')).digest('hex').slice(0, 12),
          upstreamModel,
          reportedModel: stream.reportedModel,
          dispatched,
          outputStarted: ttftMs !== undefined,
          status,
          httpStatus,
          errorCode,
          ttftMs,
          usage: uncertain ? { usageKnown: false, billingUncertain: true } : stream.usage,
          latencyMs: Date.now() - begin,
          createdAt: new Date(begin).toISOString(),
        };
      };
      let permit: ReturnType<BudgetAccess['claim']> | undefined;
      let recording: Promise<void> | undefined;
      const saveAttempt = async (entry: RelayAttemptTelemetry) => {
        // A delayed SQLite in-flight write must settle before its terminal replacement.
        await recording?.catch(() => {});
        try { await options.onAttempt?.(entry); } finally { permit?.release(); }
      };
      arm(time.ttftTimeoutMs, 'TTFT_TIMEOUT');
      let failure: RelayFault | undefined;
      try {
        const key = c.noKey
          ? c.localMagpie
            ? 'magpie'
            : ''
          : await credential(this.resolve, c.credentialRef, signal);
        if (!key && !c.noKey && !c.optionalLocalKey) throw new RelayFault('CREDENTIAL_UNAVAILABLE');
        const req = makeRequest(
          c,
          member ? { ...r, effort: r.effort ?? member.effort } : r,
          upstreamModel,
          key ?? '',
        );
        const denied = (e: unknown) => {
          gateDenied = true;
          const reason = (e as { code?: unknown })?.code;
          return new RelayFault(
            typeof reason === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(reason) ? reason : 'DISPATCH_GATE_DENIED',
          );
        };
        const validate = () => {
          signal.throwIfAborted();
          if (!this.channels.includes(c) || !c.enabled) throw new RelayFault('CHANNEL_CHANGED');
          if (group && pinned && this.resolvePin(r.model, r.model) !== pinned) throw new RelayFault('PIN_CHANGED');
        };
        connecting = true;
        const response = await fetchRelay(req.url, {method:'POST',headers:req.headers,body:req.body,signal,proxyUrl:c.proxyUrl},
          Boolean(c.managed || options.capabilityProbe), {
            authorize: async () => {
              try {
                validate();
                permit = this.budget?.claim(c.id, group?.id);
                recording = Promise.resolve(options.onDispatch?.(telemetry('in_flight')));
                await recording;
                validate();
                finalGateEntered = true;
                await options.beforeSend?.(telemetry('in_flight'));
              } catch (e) {throw denied(e);}
            },
            commit: () => {
              try {validate(); permit?.dispatch(); dispatched = true;}
              catch (e) {throw denied(e);}
            },
          });
        httpStatus = response.status;
        if (!response.ok) {
          if (member) {
            let raw = '';
            const reader = response.body?.getReader();
            try {
              while (reader && raw.length < 8192) {
                const part = await reader.read();
                if (part.done) break;
                raw += new TextDecoder().decode(part.value.subarray(0, 8192 - raw.length));
              }
            } finally {
              await reader?.cancel().catch(() => {});
            }
            this.groups.failure(member, httpStatus, raw, response.headers);
          } else {
            await response.body?.cancel().catch(() => {});
          }
          throw new RelayFault('UPSTREAM_HTTP_' + httpStatus, httpStatus);
        }
        if (!response.body) throw new RelayFault('PREMATURE_EOF');
        const parser = createParser({
          onEvent: (frame) => {
            if (!stream.done) pending.push(...stream.feed(frame.data));
          },
        });
        const reader = response.body.getReader(),
          decoder = new TextDecoder('utf-8', { fatal: true });
        let received = 0;
        try {
          while (!stream.done) {
            const { done, value } = await reader.read();
            received += value?.byteLength ?? 0;
            if (received > 16 * 1024 * 1024) throw new RelayFault('STREAM_TOO_LARGE');
            try {
              parser.feed(done ? decoder.decode() : decoder.decode(value, { stream: true }));
            } finally {
              for (const event of pending.splice(0)) await options.onEvent(event);
            }
            signal.throwIfAborted();
            if (done) break;
          }
        } finally {
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (!stream.done) {
          for (const event of stream.finalizeOnEof()) await options.onEvent(event);
        }
        if (!stream.done) throw new RelayFault('PREMATURE_EOF');
      } catch (e) {
        const preservedPresetCodes = new Set([
          'PROXY_AUTH_FAILED',
          'PROXY_CONNECT_FAILED',
          'INVALID_PROXY',
          'REDIRECT_DENIED',
        ]);
        failure = options.signal?.aborted
          ? new RelayFault('CANCELLED')
          : control.signal.reason instanceof RelayFault
            ? control.signal.reason
            : e instanceof RelayFault
              ? e
              : e instanceof PresetFault && preservedPresetCodes.has(e.code)
                ? new RelayFault(e.code)
                : new RelayFault('UPSTREAM_CONNECTION_ERROR');
      } finally {
        clearTimeout(timer);
        control.abort();
      }
      if (!failure) {
        release('ok');
        if (member) plan?.success(member, telemetry('succeeded'));
        await saveAttempt(telemetry('succeeded'));
        await options.onEvent({
          type: 'completed',
          channelId: c.id,
          finishReason: stream.reason,
          usage: stream.usage,
          ttftMs,
          latencyMs: Date.now() - started,
        });
        return;
      }
      code = failure.code;
      const cancelled = code === 'CANCELLED';
      const retryable =
        code === 'TTFT_TIMEOUT' ||
        (failure.httpStatus !== undefined && this.policy.retryOnStatusCodes.includes(failure.httpStatus));
      if (member && !cancelled && dispatched && (!httpStatus || httpStatus < 400))
        this.groups.failure(member, undefined, '', new Headers());
      // 组内冷却可按模型细分，公共熔断不能把同 Key 的其余模型一并封死。
      release(cancelled || !dispatched || !!member ? 'neutral' : 'fault');
      await saveAttempt(telemetry(cancelled ? 'cancelled' : 'failed', code));
      if (ttftMs !== undefined) {
        if (!cancelled)
          await options.onEvent({
            type: 'stream_reset',
            channelId: c.id,
            reason: code,
            discardedPartialToolCall: stream.pendingTools,
          });
        return error(false, true);
      }
      if (!cancelled && !finalGateEntered && (code === 'BUDGET_HARD_STOP' || code === 'BUDGET_IN_FLIGHT') && (!r.strictPin || group)) continue;
      if (cancelled || gateDenied) return error(false);
      if (group) {
        const effectiveStatus = failure.httpStatus ?? httpStatus;
        const refused =
          effectiveStatus === 429 ||
          effectiveStatus === 402 ||
          (effectiveStatus !== undefined && this.policy.retryOnStatusCodes.includes(effectiveStatus));
        if (!refused && (r.strictPin || !connecting || (!!effectiveStatus && effectiveStatus < 500)))
          return error(false);
      } else if (r.strictPin || !retryable) return error(false);
    }
    await error(!r.strictPin && code !== 'NO_MATCHING_CHANNEL' && code !== 'BUDGET_HARD_STOP');
  }
}
