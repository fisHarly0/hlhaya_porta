import { randomUUID } from 'node:crypto';
import {
  connectComfyPreviewStream,
  type StudioDrivers,
  type StudioDriverReceipt,
} from '@hlhaya-porta/media-channels';
import type {
  ComfyLivePreviewEvent,
  StudioJob,
  StudioRequest,
  StudioAsset,
  StudioImport,
  StudioJobAction,
} from '@hlhaya-porta/contracts';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { workspaceId } from './file-ledger.js';
import { mediaAssert, StudioCas, sha256 } from './studio-cas.js';
import { prepareStudio, fingerprint } from './studio-lineage.js';
import { StudioStore } from './studio-store.js';
import { StudioV2Service } from './studio-v2-service.js';
const end = (s: string) => ['completed', 'cancelled', 'failed'].includes(s);
export class StudioService {
  readonly v2: StudioV2Service;
  private stopped = false;
  private timers = new Map<string, NodeJS.Timeout>();
  private work = new Map<string, { signal: AbortController; done: Promise<void> }>();
  private queryFlights = new Map<string, Promise<StudioJob>>();
  private previewListeners = new Map<string, Set<(ev: ComfyLivePreviewEvent) => void>>();
  private comfyStreams = new Map<string, () => void>();
  private comfyPromptIds = new Map<string, string>();
  constructor(
    readonly store: StudioStore,
    readonly cas: StudioCas,
    readonly drivers: StudioDrivers,
    private busFor: (s: string) => CapabilityBus | undefined,
    private pollIntervals: Map<string, number>,
  ) {
    this.v2 = new StudioV2Service(store, cas, (s) => this.bus(s));
    for (const job of store.jobs()) {
      if (job.status === 'submitting')
        store.update(job.id, 'restart_uncertain', (j) => {
          j.status = 'submit_uncertain';
          j.reason = 'RESTART_BEFORE_RECEIPT';
          return { detail: {} };
        });
      else if (
        job.remoteTaskId &&
        ['queued', 'running'].includes(job.status) &&
        job.cancelState !== 'local_polling_stopped'
      )
        this.schedule(job);
    }
  }
  subscribePreview(jobId: string, fn: (ev: ComfyLivePreviewEvent) => void): () => void {
    let set = this.previewListeners.get(jobId);
    if (!set) {
      set = new Set();
      this.previewListeners.set(jobId, set);
    }
    set.add(fn);
    return () => {
      const current = this.previewListeners.get(jobId);
      if (!current) return;
      current.delete(fn);
      if (current.size === 0) this.previewListeners.delete(jobId);
    };
  }
  emitPreview(jobId: string, ev: ComfyLivePreviewEvent) {
    const set = this.previewListeners.get(jobId);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(ev);
      } catch {
        // 忽略单个 SSE 订阅端写入竞争
      }
    }
  }
  private attachComfyStream(job: StudioJob) {
    if (this.stopped || this.comfyStreams.has(job.id)) return;
    if (job.remoteTaskId) this.comfyPromptIds.set(job.id, job.remoteTaskId);
    const endpointUrl = this.drivers.comfyEndpointUrl?.(job.request.channelId);
    if (!endpointUrl) return;
    try {
      const handle = connectComfyPreviewStream({
        endpointUrl,
        clientId: job.request.requestId,
        jobId: job.id,
        promptId: job.remoteTaskId,
        getPromptId: () => this.comfyPromptIds.get(job.id),
        onEvent: (ev) => this.emitPreview(job.id, ev),
        onClose: () => {
          this.comfyStreams.delete(job.id);
        },
      });
      handle.ready.catch(() => {
        this.comfyStreams.delete(job.id);
      });
      this.comfyStreams.set(job.id, handle.close);
    } catch {
      // 无 WebSocket 支持的轻量模拟通道静默回退到 HTTP 轮询
    }
  }
  private detachComfyStream(jobId: string) {
    this.comfyPromptIds.delete(jobId);
    const close = this.comfyStreams.get(jobId);
    if (close) {
      this.comfyStreams.delete(jobId);
      close();
    }
  }
  async bus(session: string) {
    const bus = this.busFor(session);
    mediaAssert(bus, 'WORKSPACE_GRANT_REQUIRED', 403);
    await bus.workspace.verify();
    return bus;
  }
  async key(session: string) {
    return workspaceId(await this.bus(session));
  }
  async preview(request: StudioRequest) {
    return (
      await prepareStudio(this.store, this.cas, this.drivers, await this.bus(request.sessionId), request)
    ).preview;
  }
  async importAsset(req: StudioImport) {
    const bus = await this.bus(req.sessionId),
      b = await bus.workspace.readBytes(req.relativePath, false, 4 * 1024 * 1024);
    mediaAssert(b, 'FILE_NOT_FOUND', 404);
    if (req.expectedSha256) mediaAssert(sha256(b) === req.expectedSha256, 'PREIMAGE_CONFLICT');
    const content = await this.cas.put(b, 'image');
    return this.store.importAsset({
      ...content,
      id: randomUUID(),
      workspaceId: workspaceId(bus),
      parentRefs: [],
      createdAt: new Date().toISOString(),
    });
  }
  async submit(request: StudioRequest, confirmation?: string) {
    const bus = await this.bus(request.sessionId),
      key = workspaceId(bus),
      signature = fingerprint(request);
    const old = this.store.existing(request.requestId, key, signature);
    if (old) return old;
    const { preview, prepared } = await prepareStudio(this.store, this.cas, this.drivers, bus, request);
    if (confirmation !== undefined || preview.source || request.references.length || preview.changes.length)
      mediaAssert(confirmation === preview.confirmation, 'RECIPE_CONFIRMATION_REQUIRED');
    const at = new Date().toISOString();
    mediaAssert(!this.stopped, 'SHUTTING_DOWN', 503);
    const { job, fresh } = this.store.intent(
      {
        id: randomUUID(),
        workspaceId: key,
        routeSha256: prepared.routeSha256,
        request,
        status: 'submitting',
        cancelState: 'none',
        assets: [],
        source: preview.source,
        recipe: prepared.recipe,
        workflowSha256: prepared.workflowSha256,
        snappedParamsNote: prepared.snappedParamsNote,
        createdAt: at,
        updatedAt: at,
      },
      signature,
    );
    if (fresh) {
      this.attachComfyStream(job);
      this.manage(
        job.id,
        async (signal) => {
          let receipt: StudioDriverReceipt;
          try {
            receipt = await this.drivers.submit(prepared, signal);
          } catch (e) {
            if ((e as { code?: string }).code !== 'CREDENTIAL_UNAVAILABLE') throw e;
            receipt = { status: 'failed', reason: 'CREDENTIAL_UNAVAILABLE', assets: [] };
          }
          await this.receive(job.id, receipt);
        },
        true,
      );
    }
    return job;
  }
  private manage(id: string, work: (signal: AbortSignal) => Promise<void>, submission: boolean) {
    if (this.stopped || this.work.has(id)) return;
    const ctl = new AbortController();
    const done = work(ctl.signal)
      .catch(() => {
        const job = this.store.update(id, submission ? 'submit_unconfirmed' : 'poll_unavailable', (j) => {
          if (end(j.status)) return;
          if (submission) j.status = 'submit_uncertain';
          j.reason = submission ? 'SUBMIT_UNCONFIRMED' : 'POLL_UNAVAILABLE';
          return { detail: { reason: j.reason } };
        });
        if (submission) {
          this.detachComfyStream(id);
          this.emitPreview(id, { type: 'failed', jobId: id, status: job.status, reason: job.reason });
        } else {
          this.schedule(job, true);
        }
      })
      .finally(() => {
        this.work.delete(id);
      });
    this.work.set(id, { signal: ctl, done });
  }
  private sameRoute(job: StudioJob) {
    try {
      return this.drivers.routeBinding(job.request.channelId) === job.routeSha256;
    } catch {
      return false;
    }
  }
  private schedule(job: StudioJob, slow = false) {
    if (
      this.stopped ||
      end(job.status) ||
      job.status === 'submit_uncertain' ||
      job.cancelState === 'local_polling_stopped' ||
      !job.remoteTaskId
    )
      return;
    clearTimeout(this.timers.get(job.id));
    const delay = slow
      ? Math.max(1000, this.pollIntervals.get(job.request.channelId) ?? 1000)
      : Math.max(100, this.pollIntervals.get(job.request.channelId) ?? 1000);
    this.timers.set(
      job.id,
      setTimeout(() => {
        this.timers.delete(job.id);
        if (this.work.has(job.id)) {
          this.schedule(job);
          return;
        }
        this.manage(
          job.id,
          async (signal) => {
            const r = this.store.job(job.id);
            if (end(r.status) || r.cancelState === 'local_polling_stopped') return;
            if (!this.sameRoute(r)) {
              this.detachComfyStream(r.id);
              const changed = this.store.update(r.id, 'route_changed', (j) => {
                j.reason = 'MEDIA_ROUTE_CHANGED';
                j.cancelState = 'local_polling_stopped';
                return { detail: { routeSha256: j.routeSha256 } };
              });
              this.emitPreview(r.id, {
                type: 'cancelled',
                jobId: r.id,
                status: changed.status,
                reason: changed.reason,
              });
              return;
            }
            await this.receive(r.id, await this.drivers.poll(r.request.channelId, r.remoteTaskId!, signal));
          },
          false,
        );
      }, delay),
    );
  }
  private async receive(id: string, receipt: StudioDriverReceipt) {
    const job = this.store.job(id);
    if (end(job.status)) return job;
    if (job.remoteTaskId && receipt.remoteTaskId)
      mediaAssert(job.remoteTaskId === receipt.remoteTaskId, 'REMOTE_JOB_MISMATCH');
    const resolvedRecipe = receipt.workflowSnapshotJson
      ? { ...job.recipe, workflowSnapshotJson: receipt.workflowSnapshotJson }
      : job.recipe;
    const resolvedWorkflowSha = receipt.workflowSha256 ?? job.workflowSha256;
    const assets: StudioAsset[] = [];
    try {
      if (receipt.status === 'completed') {
        mediaAssert(receipt.assets.length > 0 && receipt.assets.length <= 8, 'INVALID_MEDIA_RECEIPT');
        for (const value of receipt.assets) {
          const content = await this.cas.put(Buffer.from(value.bytes), job.request.kind, value.mimeType);
          mediaAssert(
            content.sha256 === value.sha256 && content.kind === job.request.kind,
            'MEDIA_OUTPUT_MISMATCH',
          );
          assets.push({
            ...content,
            id: randomUUID(),
            workspaceId: job.workspaceId,
            sourceJobId: id,
            parentRefs: job.request.references,
            source: job.source,
            recipe: resolvedRecipe,
            workflowSha256: resolvedWorkflowSha,
            actualSeed: receipt.seed,
            revisedPrompt: receipt.revisedPrompt,
            reportedModel: receipt.reportedModel,
            createdAt: new Date().toISOString(),
          });
        }
      }
    } catch (e) {
      // 已拿到远端完成回执，落库/内容失败必须保留原单号与已受理事实。
      const code = (e as { code?: string }).code ?? 'MEDIA_STORAGE_FAILED';
      this.detachComfyStream(id);
      const unavailable = this.store.update(id, 'artifact_unavailable', (j) => {
        if (end(j.status)) return;
        j.remoteTaskId = receipt.remoteTaskId ?? j.remoteTaskId;
        j.recipe = resolvedRecipe;
        j.workflowSha256 = resolvedWorkflowSha;
        const local = ['ENOSPC', 'EACCES', 'EBUSY', 'EMFILE', 'EIO'].includes(code);
        j.status = local && j.remoteTaskId ? 'running' : 'failed';
        j.cancelState = 'local_polling_stopped';
        j.reason = code;
        return { detail: { remoteCompleted: true, reason: code } };
      });
      this.emitPreview(id, {
        type: 'failed',
        jobId: id,
        status: unavailable.status,
        reason: unavailable.reason,
      });
      return unavailable;
    }
    const next = this.store.update(id, 'remote_receipt', (j) => {
      if (end(j.status)) return;
      j.remoteTaskId = receipt.remoteTaskId ?? j.remoteTaskId;
      j.progressPercent = receipt.progressPercent ?? j.progressPercent;
      j.snappedParamsNote = receipt.snappedParamsNote ?? j.snappedParamsNote;
      j.recipe = resolvedRecipe;
      j.workflowSha256 = resolvedWorkflowSha;
      j.status = receipt.status;
      j.reason = receipt.reason;
      if (['running', 'queued'].includes(j.status) && !j.remoteTaskId) {
        j.status = 'submit_uncertain';
        j.reason = 'MISSING_REMOTE_ID';
      }
      if (j.status === 'cancelled') j.cancelState = 'remote_confirmed';
      if (assets.length) j.assets = assets;
      return {
        assets,
        detail: { status: j.status, remoteTaskId: j.remoteTaskId, assetHashes: assets.map((a) => a.sha256) },
      };
    });
    if (next.remoteTaskId) this.comfyPromptIds.set(id, next.remoteTaskId);
    if (end(next.status) || next.status === 'submit_uncertain') {
      this.detachComfyStream(id);
      this.emitPreview(id, {
        type: next.status === 'submit_uncertain' ? 'failed' : (next.status as 'completed' | 'failed' | 'cancelled'),
        jobId: id,
        status: next.status,
        reason: next.reason,
        assetIds: next.assets.map((a) => a.id),
      });
    } else {
      this.emitPreview(id, {
        type: 'status',
        jobId: id,
        remoteTaskId: next.remoteTaskId,
        status: next.status,
        progressPercent: next.progressPercent,
        snappedParamsNote: next.snappedParamsNote,
      });
    }
    this.schedule(next);
    return next;
  }
  async action(session: string, id: string, action: StudioJobAction) {
    const job = this.store.job(id, await this.key(session));
    if (end(job.status)) return job;
    if (action.kind === 'write-off') {
      mediaAssert(job.status === 'submit_uncertain', 'NOT_UNCERTAIN');
      this.detachComfyStream(id);
      const writtenOff = this.store.update(id, 'manual_writeoff', (j) => {
        if (end(j.status)) return;
        j.status = 'failed';
        j.reason = 'USER_WRITTEN_OFF';
        return { detail: { basis: action.reason, possibleCharge: true } };
      });
      this.emitPreview(id, {
        type: 'failed',
        jobId: id,
        status: writtenOff.status,
        reason: writtenOff.reason,
      });
      return writtenOff;
    }
    mediaAssert(this.sameRoute(job), 'MEDIA_ROUTE_CHANGED');
    if (action.kind === 'cancel') {
      const current = this.drivers.catalog().find((c) => c.channelId === job.request.channelId);
      if (job.remoteTaskId && current?.capabilities.supportsRemoteCancel) {
        const result = await this.drivers.cancel(job.request.channelId, job.remoteTaskId);
        return this.receive(id, result);
      }
      this.detachComfyStream(id);
      clearTimeout(this.timers.get(id));
      this.timers.delete(id);
      const stoppedJob = this.store.update(id, 'local_polling_stopped', (j) => {
        if (end(j.status)) return;
        j.cancelState = 'local_polling_stopped';
        return { detail: { remoteConfirmed: false } };
      });
      this.emitPreview(id, {
        type: 'cancelled',
        jobId: id,
        status: stoppedJob.status,
        reason: 'LOCAL_POLLING_STOPPED',
      });
      return stoppedJob;
    }
    const pending = this.queryFlights.get(id);
    if (pending) return pending;
    mediaAssert(job.status !== 'submitting', 'SUBMISSION_IN_PROGRESS');
    const task = (async () => {
      const result = job.remoteTaskId
        ? await this.drivers.poll(job.request.channelId, job.remoteTaskId)
        : await this.drivers.lookup(job.request.channelId, job.request.requestId);
      return this.receive(id, result);
    })().finally(() => this.queryFlights.delete(id));
    this.queryFlights.set(id, task);
    return task;
  }
  async close() {
    this.stopped = true;
    for (const closeStream of this.comfyStreams.values()) closeStream();
    this.comfyStreams.clear();
    this.comfyPromptIds.clear();
    this.previewListeners.clear();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const w of this.work.values()) w.signal.abort();
    await Promise.allSettled([...this.work.values()].map((w) => w.done));
    await Promise.allSettled(this.queryFlights.values());
  }
}
