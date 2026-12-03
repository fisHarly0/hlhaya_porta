import { useState } from 'react';
import type { TeamAction, TeamRole, TeamRun } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { roleLabel } from './team-labels';

export function RoleExecution({
  role,
  rev,
  run,
  disabled,
  act,
}: {
  role: TeamRole;
  rev: number;
  run?: TeamRun;
  disabled: boolean;
  act(a: TeamAction): void;
}) {
  const feedback = run?.boundSpecRev === rev ? run.feedback : undefined;
  return (
    <>
      <Button size="sm" disabled={disabled} onClick={() => act({ kind: 'run', specRev: rev, role })}>
        {roleLabel[role]}按当前版执行
      </Button>
      {feedback && (
        <section data-feedback-attempt={feedback.attemptId} className="native-step">
          <strong>返工材料外发授权</strong>
          <p>接收方 {feedback.targets.map((t) => t.channelId + ' / ' + t.model).join('、')}</p>
          <p>返工原因 {feedback.reason}</p>
          <p>将随本次请求发送登记检查结果及以下存档文件的正文。已删除的文件仅带删除记录。</p>
          <ul>
            {feedback.files.map((f) => (
              <li key={f.relativePath}>
                <code>{f.relativePath}</code> · <code>{f.sha256 ?? '已删除'}</code>
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            disabled={disabled}
            onClick={() => act({ kind: 'run', role, specRev: rev, feedbackAttemptId: feedback.attemptId })}
          >
            批准发送上述材料并返工
          </Button>
        </section>
      )}
    </>
  );
}

export function SettlementForm({
  run,
  rev,
  busy,
  act,
}: {
  run: TeamRun;
  rev: number;
  busy: boolean;
  act(a: TeamAction): void;
}) {
  const [reason, setReason] = useState('');
  if (!run.pendingSettlement) return null;
  return (
    <fieldset data-pending-settlement={run.id} disabled={busy}>
      <legend>此调用仍有冻结额度</legend>
      <label>
        核对依据
        <input
          aria-label="核对依据"
          className="ui-input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <Button
        size="sm"
        disabled={!reason.trim()}
        onClick={() => act({ kind: 'reconcile', specRev: rev, runId: run.id, reason: reason.trim() })}
      >
        核销该次未知调用
      </Button>
    </fieldset>
  );
}
