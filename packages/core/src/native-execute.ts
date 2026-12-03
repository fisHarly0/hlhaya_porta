import { deliverySnapshot, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { MediaSubmitRequest, NativeMediaJob, RelayAttemptTelemetry } from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import type { LocalMediaAdapter, MediaTransferInput, MediaReceipt } from '@hlhaya-porta/media-channels';
import { demand, NativeLedger, sha, type Attempt } from './native-ledger.js';
import { source, material } from './native-materials.js';
import { finishDelivery } from './native-delivery.js';
export class NativeExecution {
  constructor(
    readonly ledger: NativeLedger,
    readonly gateway: RelayGateway,
    readonly media: LocalMediaAdapter,
    private record?: (t: RelayAttemptTelemetry, role: 'executor' | 'reviewer') => void,
    private engines?:import('./engine-service.js').Engines,
  ) {}
  async run(id: string, a: Attempt, bus: CapabilityBus, signal: AbortSignal) {
    const ledger = this.ledger,
      r = ledger.get(id),
      spec = r.spec,
      s = spec.steps[r.next]!;
    const guard = () => {
      signal.throwIfAborted();
      const live = ledger.get(id),
        grant = live.attempts.find((x) => x.id === a.id);
      demand(
        !live.revoked &&
          live.status === 'running' &&
          live.specRev === a.boundSpecRev &&
          live.epoch === a.epoch &&
          Date.parse(live.spec.expiresAt) > Date.now() &&
          grant?.held &&
          grant.instanceId === a.instanceId &&
          grant.childRunId === a.childRunId &&
          grant.stepId === s.id &&
          grant.capability === s.capability &&
          grant.target.model === a.target.model &&
          grant.target.channelId === a.target.channelId &&
          s.targets.some((t) => t.channelId === grant.target.channelId && t.model === grant.target.model) &&
          grant.upstreamModel === a.upstreamModel &&
          grant.workspaceKey === live.workspaceKey &&
          grant.status !== 'launching',
        'GRANT_INVALID',
      );
    };
    guard();
    const previous = r.attempts.filter(
      (x) => x.capability === 'code' && x.boundSpecRev === r.specRev && x.id !== a.id,
    );
    const expected = previous.findLast((x) => x.snapshot)?.snapshot?.deliveryCommit ?? r.base.deliveryCommit;
    if (s.capability === 'code') {
      demand(!previous.some((x) => x.writeIntent && !x.snapshot), 'LOCAL_DELIVERY_REVIEW_REQUIRED');
      const current = await deliverySnapshot(bus, r.base.baseCommit, spec.contractPaths, signal);
      demand(current.deliveryCommit === expected, 'DELIVERY_CHANGED');
      demand(current.contractHash === r.base.contractHash, 'CONTRACT_CHANGED');
    }
    const text: string[] = [],
      refs: MediaTransferInput[] = [],
      evidence: Record<string, unknown>[] = [];
    const feedbackPaths = new Set<string>();
    if (s.capability === 'code' && r.feedback?.round === r.round) {
      const source = r.attempts.find((x) => x.id === r.feedback!.attemptId);
      demand(source?.boundSpecRev === a.boundSpecRev && source.files, 'STALE_FEEDBACK');
      text.push(
        JSON.stringify({
          reworkReason: r.feedback.reason,
          checks: source.checks?.map(({ id, exitCode }) => ({ id, exitCode })),
        }),
      );
      for (const f of source.files) {
        const doc = await bus.workspace.readText(f.relativePath);
        demand(doc.sha256 === f.afterSha256, 'PREIMAGE_CONFLICT');
        feedbackPaths.add(f.relativePath);
        text.push(
          JSON.stringify({
            relativePath: f.relativePath,
            expectedSha256: doc.sha256,
            previousText: doc.text,
          }),
        );
        evidence.push({ kind: 'rework', sourceAttempt: source.id, path: f.relativePath, sha256: doc.sha256 });
      }
    }
    for (const m of s.materials) {
      if ((m.kind === 'file' || m.kind === 'selection') && feedbackPaths.has(m.path)) continue;
      if (m.kind === 'asset' || m.kind === 'output') {
        demand(s.capability === 'video', 'MATERIAL_DENIED');
        const prior = m.kind === 'output' ? source(r, m.sourceStepId) : undefined;
        if (prior)
          demand(
            prior.capability === 'image' && prior.assetId && prior.sourceJobId === prior.id,
            'SOURCE_JOB_MISMATCH',
          );
        const assetId = m.kind === 'asset' ? m.assetId : prior?.assetId;
        demand(assetId, 'MISSING_ASSET');
        const asset = ledger.asset(assetId, r.workspaceKey);
        demand(
          asset.expectedSha256 === (m.kind === 'asset' ? m.expectedSha256 : prior?.sha256) &&
            (!prior || asset.sourceJobId === prior.id),
          'ASSET_CHANGED',
        );
        refs.push({ assetId, role: m.role, ...asset });
        evidence.push({
          assetId,
          sha256: asset.expectedSha256,
          sourceJobId: asset.sourceJobId,
          role: m.role,
        });
      } else {
        const content = await material(r, m, bus, signal);
        text.push(content);
        evidence.push({ ...m, sha256: sha(content) });
      }
    }
    demand(text.reduce((n, v) => n + Buffer.byteLength(v), 0) <= 256 * 1024, 'MATERIAL_LIMIT');
    const gate = (info: Record<string, unknown>, job?: NativeMediaJob) => {
      guard();
      ledger.change(id, (row, log) => {
        const attempt = row.attempts.find((x) => x.id === a.id)!;
        ledger.teams.guard(row, false);
        demand(!attempt.crossed && attempt.status === 'registered', 'DUPLICATE_DISPATCH');
        attempt.crossed = true;
        attempt.status = 'dispatched';
        attempt.mediaJob = job;
        log(
          'outbound_authorized',
          {
            specRev: a.boundSpecRev,
            policyHash: sha(JSON.stringify(spec)),
            contractSha256: r.base.contractHash,
            jobId: job?.jobId,
            requestHash: job?.requestHash,
            root: id,
            parentRun: id,
            childRun: a.childRunId,
            instance: a.instanceId,
            requestedModel: a.target.model,
            actualChannel: a.target.channelId,
            upstreamModel: a.upstreamModel,
            materials: evidence,
            ...info,
          },
          attempt,
        );
      });
    };
    if (s.capability === 'image' || s.capability === 'video') {
      if (s.capability === 'video') demand(refs.length === 1, 'FIRST_FRAME_REQUIRED');
      const request: MediaSubmitRequest = {
        kind: s.capability,
        channelId: a.target.channelId,
        model: a.target.model,
        pinnedUpstreamModel: a.upstreamModel,
        strictPin: true,
        prompt: [spec.instruction, ...text].join('\n'),
        idempotencyKey: a.idempotencyKey,
        references: refs.map(({ assetId, role }) => ({ assetId, role })),
        params:
          s.capability === 'image'
            ? { width: s.width, height: s.height, count: 1 }
            : { durationSec: s.seconds },
      };
      const receipt = await this.media.submit(request, refs, {
        signal,
        beforeSend: (i) => {
          demand(i.channelId === a.target.channelId && i.upstreamModel === a.upstreamModel, 'TARGET_DENIED');
          gate(
            { units: i.units },
            {
              jobId: a.id,
              idempotencyKey: a.idempotencyKey,
              requestHash: sha(JSON.stringify([request, i.references])),
              channelId: i.channelId,
              kind: request.kind,
              status: 'submitting',
              cancelState: 'none',
              references: request.references ?? [],
            },
          );
        },
      });
      this.mediaReceipt(id, a.id, receipt);
      return;
    }
    demand(!refs.length, 'MATERIAL_DENIED');
    const role =
      s.capability === 'review'
        ? '只读独立复核，仅返回 JSON {"verdict":"pass 或 rework","reason":"复核依据"}。'
        : '工程执行，仅返回一个 JSON 文件提案 {"relativePath":"相对路径","expectedSha256":"原文件哈希，新文件用 null","text":"完整目标正文"}。';
    let output = '',
      err = '',
      telemetry: RelayAttemptTelemetry | undefined;
    if(a.target.channelId==='codex-app-server'){
      demand(this.engines && s.capability==='code' && a.target.billingFingerprint,'TARGET_DENIED');
      await this.engines.invoke({sid:spec.sessionId,runId:a.childRunId,role:'executor',model:a.target.model,
        text:[role,spec.instruction,...text].join('\n'),fingerprint:a.target.billingFingerprint,
        signal,beforeDispatch:()=>gate({}),delta:(kind,delta)=>{
          if(kind==='text'){output+=delta;demand(output.length<=160000,'MODEL_OUTPUT_LIMIT');}
        }});
    } else await this.gateway.invoke(
      {
        requestId: a.id,
        runId: a.childRunId,
        sessionId: spec.sessionId,
        model: a.target.model,
        preferredChannelId: a.target.channelId,
        pinnedUpstreamModel: a.upstreamModel,
        strictPin: true,
        staticSystemPrefix: role,
        messages: [
          {
            id: a.id,
            ordinal: 1,
            role: 'user',
            createdAt: new Date().toISOString(),
            commitState: 'committed',
            parts: [{ type: 'text', text: [spec.instruction, ...text].join('\n') }],
          },
        ],
      },
      {
        signal,
        beforeSend: (i) => {
          const grouped=i.groupId!==undefined && 'group/'+i.groupId===a.target.channelId;
          demand(grouped ? this.gateway.resolvePin(a.target.channelId,a.target.model)===a.upstreamModel
            : i.channelId===a.target.channelId && i.upstreamModel===a.upstreamModel,'TARGET_DENIED');
          gate({actualChannel:i.channelId,upstreamModel:i.upstreamModel,groupId:i.groupId});
        },
        onEvent: (e) => {
          if (e.type === 'text_delta') {
            output += e.delta;
            demand(output.length <= 160000, 'MODEL_OUTPUT_LIMIT');
          }
          if (e.type === 'error') err = e.code;
          if (e.type === 'tool_call') err = 'UNAUTHORIZED_TOOL';
        },
        onDispatch: (t) => {
          this.record?.(t, s.capability === 'review' ? 'reviewer' : 'executor');
        },
        onAttempt: (t) => {
          this.record?.(t, s.capability === 'review' ? 'reviewer' : 'executor');
          telemetry = t;
          if(t.groupId && t.dispatched && !t.outputStarted && (t.httpStatus===402 || t.httpStatus===429)){
            ledger.change(id,(row,log)=>{
              const grant=row.attempts.find(x=>x.id===a.id)!;
              if(grant.status==='dispatched' && grant.held){grant.crossed=false;grant.status='registered';
                log('member_rejected',{channelId:t.channelId,httpStatus:t.httpStatus},grant);}
            });
          }
        },
      },
    );
    if (err && telemetry?.status !== 'succeeded') {
      if (telemetry?.httpStatus === 429 || (telemetry?.groupId && telemetry.httpStatus===402) || err === 'NO_AVAILABLE_CHANNEL') {
        this.negative(id, a.id, err);
        return;
      }
      if (telemetry?.dispatched === false) {
        this.negative(id, a.id, err, false);
        return;
      }
      throw new Error(err);
    }
    ledger.change(id, (row, log) => {
      const grant = row.attempts.find((x) => x.id === a.id)!;
      grant.reportedModel = telemetry?.reportedModel;
      ledger.settle(row, grant, true);
      grant.status = 'processing';
      log('text_receipt', { usage: telemetry?.usage, reportedModel: telemetry?.reportedModel }, grant);
    });
    await finishDelivery(ledger, r, a, bus, signal, output, err, expected);
  }

  negative(id: string, aid: string, reason: string, allowNextTarget = true) {
    this.ledger.change(id, (r, log) => {
      const a = r.attempts.find((x) => x.id === aid)!;
      this.ledger.settle(r, a, false);
      a.status = 'not_accepted';
      if (!allowNextTarget) a.crossed = false;
      if (a.mediaJob) a.mediaJob.status = 'failed';
      a.reason = reason;
      log('reservation_released', { reason }, a);
      if (
        allowNextTarget &&
        r.status === 'running' &&
        !r.revoked &&
        r.specRev === a.boundSpecRev &&
        r.candidate + 1 < r.spec.steps[r.next]!.targets.length
      )
        r.candidate++;
      else if (!r.revoked && r.specRev === a.boundSpecRev) {
        r.status = 'paused';
        r.reason = reason;
      }
    });
  }
  mediaReceipt(id: string, aid: string, receipt: MediaReceipt) {
    if (receipt.status === 'not_accepted') {
      this.negative(id, aid, receipt.reason ?? 'NOT_ACCEPTED', receipt.reason !== 'LOCAL_DISPATCH_CANCELLED');
      return;
    }
    this.ledger.change(id, (r, log) => {
      const a = r.attempts.find((x) => x.id === aid)!;
      demand(a.held, 'DUPLICATE_RECEIPT');
      a.remoteTaskId = receipt.remoteTaskId ?? a.remoteTaskId;
      a.reportedModel = receipt.reportedModel ?? a.reportedModel;
      if (a.mediaJob) {
        a.mediaJob.remoteTaskId = a.remoteTaskId;
        a.mediaJob.status =
          receipt.status === 'completed'
            ? 'completed'
            : receipt.status === 'running'
              ? 'running'
              : 'submit_uncertain';
      }
      if (receipt.status !== 'completed') {
        a.status = 'submit_uncertain';
        a.reason = receipt.reason ?? receipt.status;
        if (!r.revoked && r.specRev === a.boundSpecRev) {
          r.status = 'submit_uncertain';
          r.reason = a.reason;
        }
      } else {
        const asset = receipt.assets[0];
        demand(receipt.assets.length === 1 && asset && asset.kind === a.capability, 'INVALID_MEDIA_RECEIPT');
        a.assetId = this.ledger.saveAsset(a.workspaceKey, a.id, asset.bytes, asset.sha256);
        a.sha256 = asset.sha256;
        a.sourceJobId = a.id;
        a.status = 'completed';
        this.ledger.settle(r, a, true);
        if (!r.revoked && r.specRev === a.boundSpecRev) {
          r.next++;
          r.candidate = 0;
          r.reason = undefined;
          r.status = r.next === r.spec.steps.length ? 'passed' : 'running';
        } else if (
          !r.revoked &&
          !r.budget.held &&
          ['submit_uncertain', 'dispatch_uncertain'].includes(r.status)
        ) {
          r.status = 'paused';
          r.reason = 'REVISION_PENDING';
        }
      }
      log(
        'media_receipt',
        {
          status: a.status,
          remoteTaskId: a.remoteTaskId,
          assetId: a.assetId,
          sha256: a.sha256,
          reportedModel: a.reportedModel,
        },
        a,
      );
    });
  }
}
