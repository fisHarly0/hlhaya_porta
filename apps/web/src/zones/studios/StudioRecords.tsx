import { useState } from 'react';
import type {
  StudioAsset,
  StudioChannel,
  StudioJob,
  StudioJobAction,
  StudioPreview,
  StudioRequest,
} from '@hlhaya-porta/contracts';
import type { StudioClient } from '../../shared/studio-client';
import { Button } from '../../ui';
import { AssetPreview } from './AssetPreview';
export interface ApprovalPlan {
  request: StudioRequest;
  preview: StudioPreview;
  uncertain?: boolean;
}
const driftLabel = {
  doc_changed: '源文稿版本已变化',
  model_changed: '模型已变化',
  seed_changed: 'Seed 已变化',
  ref_asset_changed: '参考资产已变化',
  params_changed: '配方参数已变化',
};
export function SendPreview({
  plan,
  busy,
  submit,
  edit,
  refresh,
}: {
  plan: ApprovalPlan;
  busy: boolean;
  submit(): void;
  edit(): void;
  refresh(): void;
}) {
  const { request, preview } = plan;
  return (
    <section className="studio-record" data-studio-confirm={request.requestId} aria-label="外发范围确认">
      <h3>确认外发范围</h3>
      <p>
        将向{' '}
        <strong>
          {request.channelId} / {request.model}
        </strong>{' '}
        提交一次{request.kind === 'video' ? '视频' : '图像'}生成请求。
      </p>
      <p>提示词 {request.prompt}</p>
      {request.negativePrompt && <p>反向提示词 {request.negativePrompt}</p>}
      {preview.source ? (
        <p>
          同时发送文稿
          {preview.source.startLine
            ? '第 ' + preview.source.startLine + ' 至 ' + preview.source.endLine + ' 行正文'
            : '全文'}{' '}
          · {preview.source.relativePath} · <code>{preview.source.sha256}</code>
        </p>
      ) : (
        <p>此次请求未附工作区文稿。</p>
      )}
      {preview.source && (
        <details>
          <summary>查看将发送的文稿正文</summary>
          <pre>{preview.source.excerpt}</pre>
        </details>
      )}
      {request.references.map((r) => (
        <p key={r.role + r.assetId}>
          发送 {r.role} 原始字节 · {r.assetId} · <code>{r.expectedSha256}</code>
        </p>
      ))}
      {request.seed !== undefined && <p>Seed {request.seed}</p>}
      {request.workflowTemplateId && <p>工作流 {request.workflowTemplateId}</p>}
      {request.params && <pre>{JSON.stringify(request.params, null, 2)}</pre>}
      {preview.changes.map((c, i) => (
        <div key={i} className="ui-notice ui-notice--warn" role="status" data-drift-kind={c.kind}>
          <strong>{driftLabel[c.kind]}</strong>
          <p className="mono">
            <code>{c.oldValue}</code> → <code>{c.newValue}</code>
          </p>
        </div>
      ))}
      {plan.uncertain && <p role="alert">提交结果尚未确认。可查找已受理的作业，或携原提交键重试。</p>}
      <div className="studio-row">
        <Button variant="primary" disabled={busy} onClick={submit}>
          {plan.uncertain ? '重试原提交' : '确认提交任务'}
        </Button>
        {plan.uncertain && (
          <Button disabled={busy} onClick={refresh}>
            核对已受理作业
          </Button>
        )}
        <Button disabled={busy} onClick={edit}>
          {plan.uncertain ? '结束本地核对' : '返回编辑'}
        </Button>
      </div>
    </section>
  );
}
export function AssetInfo({
  asset,
  api,
  sid,
  regenerate,
  canRegenerate,
  select,
  send,
  paintMask,
}: {
  asset: StudioAsset;
  api: StudioClient;
  sid: string;
  canRegenerate: boolean;
  regenerate(a: StudioAsset): void;
  select(id: string): void;
  send(a: StudioAsset): void;
  paintMask?(a: StudioAsset): void;
}) {
  const a = asset;
  return (
    <section
      className="studio-record"
      aria-label="资产配方与血缘"
      data-source-sha={a.source?.sha256}
      data-workflow-sha={a.workflowSha256}
    >
      <h3>资产配方与血缘</h3>
      <AssetPreview key={a.id} api={api} sessionId={sid} asset={a} />
      <dl className="studio-metadata">
        <dt>资产</dt>
        <dd>{a.id}</dd>
        <dt>SHA-256</dt>
        <dd>
          <code>{a.sha256}</code>
        </dd>
        <dt>字节</dt>
        <dd>
          {a.mimeType} · {a.byteLength}
        </dd>
        {a.source && (
          <>
            <dt>当时的文稿</dt>
            <dd>
              {a.source.relativePath}
              {a.source.startLine ? ' · ' + a.source.startLine + '–' + a.source.endLine + ' 行' : ''} ·{' '}
              <code>{a.source.sha256}</code>
            </dd>
          </>
        )}
        {a.recipe && (
          <>
            <dt>模型与渠道</dt>
            <dd>
              {a.recipe.channelId} / {a.recipe.model ?? '未知'} · {a.recipe.driver}
            </dd>
            <dt>固化提示词</dt>
            <dd>{a.recipe.prompt}</dd>
            {a.recipe.negativePrompt && (
              <>
                <dt>反向提示词</dt>
                <dd>{a.recipe.negativePrompt}</dd>
              </>
            )}
            <dt>配方 Seed</dt>
            <dd>{a.recipe.seed ?? '未指定'}</dd>
          </>
        )}
        {a.actualSeed !== undefined && (
          <>
            <dt>上游实际 Seed</dt>
            <dd>{a.actualSeed}</dd>
          </>
        )}
        {a.reportedModel && (
          <>
            <dt>上游实际模型</dt>
            <dd>{a.reportedModel}</dd>
          </>
        )}
        {a.revisedPrompt && (
          <>
            <dt>上游修订提示词</dt>
            <dd>{a.revisedPrompt}</dd>
          </>
        )}
        {a.workflowSha256 && (
          <>
            <dt>工作流 SHA-256</dt>
            <dd>
              <code>{a.workflowSha256}</code>
            </dd>
          </>
        )}
      </dl>
      {a.source && (
        <details>
          <summary>查看当时的文稿正文</summary>
          <pre>{a.source.excerpt}</pre>
        </details>
      )}
      {a.recipe?.rawParams && (
        <details>
          <summary>固化参数</summary>
          <pre>{JSON.stringify(a.recipe.rawParams, null, 2)}</pre>
        </details>
      )}
      {a.recipe?.workflowSnapshotJson && (
        <details>
          <summary>固化工作流 JSON</summary>
          <pre>{a.recipe.workflowSnapshotJson}</pre>
        </details>
      )}
      {a.parentRefs.map((p) => (
        <p key={p.role + p.assetId}>
          父参考 {p.role} · <code>{p.expectedSha256}</code>{' '}
          <Button size="sm" onClick={() => select(p.assetId)}>
            查看父参考资产
          </Button>
        </p>
      ))}
      <div className="studio-row">
        {a.sourceJobId && canRegenerate && (
          <Button size="sm" onClick={() => regenerate(a)}>
            重新生成
          </Button>
        )}
        {a.kind === 'image' && paintMask && (
          <Button size="sm" onClick={() => paintMask(a)}>
            绘制局部重绘蒙版
          </Button>
        )}
        {a.kind === 'image' && (
          <Button size="sm" onClick={() => send(a)}>
            送入视频首帧
          </Button>
        )}
      </div>
    </section>
  );
}
const stateNames: Record<StudioJob['status'], string> = {
  queued: '已排队',
  running: '生成中',
  submitting: '正在提交',
  submit_uncertain: '提交回执待核对',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
export function JobInfo({
  job,
  channel,
  action,
  busy,
  showAsset,
}: {
  job: StudioJob;
  channel?: StudioChannel;
  action(a: StudioJobAction): void;
  busy: boolean;
  showAsset(id: string): void;
}) {
  const [reason, setReason] = useState('');
  const unknown = job.status === 'submit_uncertain';
  return (
    <section className="studio-record" aria-label="作业详情" data-job-detail={job.id}>
      <h3>作业详情</h3>
      <p>
        {stateNames[job.status]} · {job.id}
      </p>
      <p>
        提交键 <code>{job.request.requestId}</code>
      </p>
      <p className="mono">
        远端作业 <code>{job.remoteTaskId ?? '尚无回执'}</code> · 进度{' '}
        {job.progressPercent === undefined ? '待上游报告' : job.progressPercent + '%'}
      </p>
      {job.progressPercent !== undefined && (
        <div className="studio-progress" aria-hidden="true">
          <div
            className="studio-progress-fill"
            style={{
              transform: `scaleX(${Math.min(100, Math.max(0, job.progressPercent)) / 100})`,
            }}
          />
        </div>
      )}
      {job.cancelState !== 'none' && (
        <p>{job.cancelState === 'remote_confirmed' ? '远端已确认取消' : '本地轮询已停止'}</p>
      )}
      {job.reason && <p role="status">{job.reason}</p>}
      {job.assets.map((a) => (
        <Button size="sm" key={a.id} onClick={() => showAsset(a.id)}>
          查看作业产物 {a.sha256.slice(0, 8)}
        </Button>
      ))}
      {(unknown || job.cancelState === 'local_polling_stopped') &&
        (job.remoteTaskId || channel?.capabilities.supportsQueryByIdempotencyKey) && (
          <Button size="sm" disabled={busy} onClick={() => action({ kind: 'query' })}>
            按原单查回
          </Button>
        )}
      {['queued', 'running'].includes(job.status) && job.cancelState === 'none' && (
        <Button size="sm" disabled={busy} onClick={() => action({ kind: 'cancel' })}>
          {channel?.capabilities.supportsRemoteCancel ? '请求远端取消' : '停止本地轮询'}
        </Button>
      )}
      {unknown && (
        <fieldset disabled={busy}>
          <legend>人工核对后核销</legend>
          <label className="studio-field">
            核对依据
            <input
              className="ui-input"
              aria-label="媒体核销依据"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <Button
            size="sm"
            disabled={!reason.trim()}
            onClick={() => action({ kind: 'write-off', reason: reason.trim() })}
          >
            确认核销原单
          </Button>
        </fieldset>
      )}
    </section>
  );
}
export { stateNames };
