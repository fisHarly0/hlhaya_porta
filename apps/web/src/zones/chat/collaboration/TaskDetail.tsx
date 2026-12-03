import { useState } from 'react';
import type { NativeTask, NativeTaskAction } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { actorName, capabilityName, materialName } from './task-form';

const states = {
  ready: '待批准',
  running: '执行中',
  needs_rework: '等待返工',
  paused: '已暂停',
  submit_uncertain: '提交回执待核对',
  dispatch_uncertain: '派单回执待核对',
  passed: '复核通过',
  stale: '交付已失效',
  revoked: '已撤权',
  accepted: '已认可',
};
import type {DaemonConnectionConfig} from '../../../shared/daemon-client';
import {DeliveryIndex} from '../../../shared/DeliveryIndex';
interface Props {
  conn:DaemonConnectionConfig;
  task: NativeTask;
  busy: boolean;
  act(a: NativeTaskAction): void;
  revise(): void;
  refresh(): void;
}
export function TaskDetail({ conn,task, busy, act, revise, refresh }: Props) {
  const [reason, setReason] = useState('');
  const priorCode = task.attempts.findLast((a) => a.changedFiles?.length && a.boundSpecRev === task.specRev);
  const pendingReceipt = task.attempts.find(
    (a) => a.status === 'submit_uncertain' || a.status === 'dispatch_uncertain',
  );
  const unknown =
    Boolean(pendingReceipt) || task.status === 'submit_uncertain' || task.status === 'dispatch_uncertain';
  const pendingStep = task.spec.steps.find((s) => s.id === pendingReceipt?.stepId);
  const canQuery =
    pendingReceipt?.status === 'submit_uncertain' ||
    pendingStep?.capability === 'image' ||
    pendingStep?.capability === 'video';
  const action = (kind: 'start' | 'rework' | 'query' | 'revoke' | 'accept') =>
    act({ kind, specRev: task.specRev });
  return (
    <section className="native-detail" data-task-id={task.id} data-task-status={task.status}>
      <h4>{task.spec.instruction}</h4>
      <p>
        策略 v{task.specRev} · {states[task.status]} · 根预算 {task.budget.limit} 次，剩余{' '}
        {task.budget.limit - task.budget.spent - task.budget.held} 次，已计 {task.budget.spent}，冻结{' '}
        {task.budget.held}
      </p>
      <p>
        执行位已接收 v{task.ackSpecRev.executor} · 复核位已接收 v{task.ackSpecRev.reviewer} · 授权至{' '}
        {new Date(task.spec.expiresAt).toLocaleString()}
      </p>
      {task.reason && <p role="status">{task.reason}</p>}
      {task.spec.writableDirs.length > 0 && <p>可写目录 {task.spec.writableDirs.join('、')}</p>}
      {task.spec.checks.length > 0 && (
        <p>
          登记检查 {task.spec.checks.join('、')} · 验收契约 {task.spec.contractPaths.join('、')}
        </p>
      )}
      {task.spec.steps.map((s, i) => (
        <section className="native-step" data-native-step={s.id} key={s.id}>
          <h4>
            第 {i + 1} 步 · {actorName(s)} · {capabilityName[s.capability]}
          </h4>
          <p>
            {s.targets.length === 1 ? '固定目标' : '有序候选'} ·{' '}
            {s.targets.map((t) => t.channelId + ' / ' + t.model).join(' → ')} · 最多 {s.maxCalls} 次
          </p>
          {s.capability === 'image' && (
            <p>
              每次 1 张 · {s.width}×{s.height} · {(s.width ?? 0) * (s.height ?? 0)} 像素/次
            </p>
          )}
          {s.capability === 'video' && <p>每次 {s.seconds} 秒视频</p>}
          <p>外发素材 · {s.materials.length ? s.materials.map(materialName).join('；') : '未授权素材'}</p>
          {task.attempts
            .filter((a) => a.stepId === s.id)
            .map((a) => (
              <div data-native-attempt={a.id} key={a.id}>
                <strong>
                  尝试 {a.attempt} · {a.status} · v{a.boundSpecRev}
                </strong>
                <p>
                  指定 {a.target.model} · 实发{' '}
                  {a.outboundChannel ? a.outboundChannel + ' / ' + a.upstreamModel : '尚未出站'} ·
                  上游回报模型 {a.reportedModel ?? '未知'}
                </p>
                {a.reason && <p>{a.reason}</p>}
                {a.checks?.map((c) => (
                  <p key={c.id}>
                    {c.id} · 退出码 {c.exitCode}
                  </p>
                ))}
                <details>
                  <summary>派单与回执</summary>
                  <p>
                    子 Run {a.childRunId} · 执行实例 {a.instanceId} · 派单键 {a.idempotencyKey}
                  </p>
                  <p>
                    作业 {a.mediaJob?.jobId ?? a.sourceJobId ?? '未知'} · 远端回执{' '}
                    {a.mediaJob?.remoteTaskId ?? '未知'} · 资产 {a.assetId ?? '未知'} · 哈希{' '}
                    {a.sha256 ?? '未知'}
                  </p>
                </details>
              </div>
            ))}
        </section>
      ))}
      {task.deliveries.length>0&&<DeliveryIndex conn={conn} sessionId={task.spec.sessionId} label="交付工作树"/>}
      {task.deliveries.map((d, i) => (
        <section className="native-step" key={i}>
          <strong>
            交付 v{d.specRev} · {d.verdict === 'pass' ? '通过' : '返工'}
          </strong>
          <p>{d.reason}</p>
          <p>
            基准 {d.baseCommit}
            <br />
            交付 {d.deliveryCommit}
            <br />
            契约 {d.contractSha256}
            <br />
            工作区 {d.workspaceSha256}
          </p>
        </section>
      ))}
      <div className="native-inline">
        {task.attempts.some((a) => a.boundSpecRev === task.specRev && a.status === 'reconciled') && (
          <p>该版本的未知调用已按上界核销。请修订策略后再派单。</p>
        )}
        {(task.status === 'ready' || task.status === 'paused') &&
          !task.attempts.some((a) => a.boundSpecRev === task.specRev && a.status === 'reconciled') && (
            <Button
              disabled={
                busy || task.ackSpecRev.executor !== task.specRev || task.ackSpecRev.reviewer !== task.specRev
              }
              onClick={() => action('start')}
            >
              {task.status === 'paused' ? '继续已授权步骤' : '批准并执行'}
            </Button>
          )}
        {(task.status === 'needs_rework' || task.status === 'stale') && (
          <div>
            {priorCode && (
              <p>
                授权后将向 {task.spec.steps[0].targets.map((t) => t.channelId + ' / ' + t.model).join('、')}{' '}
                发送本次退回原因、登记检查退出码，以及下列文件在该版本的完整正文。
                {priorCode.changedFiles?.map((f) => (
                  <span key={f.relativePath}>
                    {' '}
                    {f.relativePath} <code>{f.sha256}</code>
                  </span>
                ))}
              </p>
            )}
            <Button
              disabled={busy}
              onClick={() => act({ kind: 'rework', specRev: task.specRev, feedbackAttemptId: priorCode?.id })}
            >
              授权返工
            </Button>
          </div>
        )}
        {task.status === 'passed' && (
          <Button disabled={busy} onClick={() => action('accept')}>
            认可本次交付
          </Button>
        )}
        {unknown && canQuery && (
          <Button disabled={busy} onClick={() => action('query')}>
            核对原单回执
          </Button>
        )}
        {unknown && !canQuery && <span>本次派单尚无可查询的媒体回执。冻结额度保留至核销。</span>}
        {!unknown && task.status !== 'revoked' && (
          <Button disabled={busy} onClick={revise}>
            修订策略
          </Button>
        )}
        {(['executor', 'reviewer'] as const).map(
          (role) =>
            task.ackSpecRev[role] !== task.specRev && (
              <Button
                key={role}
                disabled={busy}
                onClick={() => act({ kind: 'ack', specRev: task.specRev, role })}
              >
                {role === 'executor' ? '执行位接收新版' : '复核位接收新版'}
              </Button>
            ),
        )}
        {!['revoked', 'accepted'].includes(task.status) && (
          <Button disabled={busy} onClick={() => action('revoke')}>
            撤销剩余授权
          </Button>
        )}
        <Button disabled={busy} onClick={refresh}>
          刷新任务
        </Button>
      </div>
      {unknown && (
        <details>
          <summary>按冻结上界核销</summary>
          <p>核销会把本次冻结的调用额度计入已用。请填写核销依据。</p>
          <label>
            核销依据
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button
            disabled={busy || !reason.trim()}
            onClick={() => act({ kind: 'reconcile', specRev: task.specRev, reason: reason.trim() })}
          >
            确认按上界核销
          </Button>
        </details>
      )}
      <details>
        <summary>审计记录（{task.audit.length}）</summary>
        {task.audit.map((r) => (
          <p key={r.seq}>
            {r.seq} · {r.at} · {r.event} {r.stepId} · <code>{JSON.stringify(r.details)}</code>
          </p>
        ))}
      </details>
    </section>
  );
}
