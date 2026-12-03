import { useState } from 'react';
import type { TeamAction, TeamCard, TeamRun } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { blockerText, roleLabel, roleList, taskState } from './team-labels';
import { TeamRequests } from './TeamRequests';
import { RoleExecution, SettlementForm } from './TeamRunControls';
import type {DaemonConnectionConfig} from '../../../shared/daemon-client';
import {DeliveryIndex} from '../../../shared/DeliveryIndex';
interface Props {
  conn:DaemonConnectionConfig;
  team: TeamCard;
  busy: boolean;
  act(a: TeamAction): void;
  revise(): void;
  open(run: TeamRun): void;
  refresh(): void;
}
export function TeamDetail({ conn,team, busy, act, revise, open, refresh }: Props) {
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const rev = team.specRev;
  const terminal = team.status === 'revoked' || team.status === 'accepted';
  return (
    <section
      className="native-detail"
      data-team-id={team.id}
      data-team-status={team.status}
      data-spec-rev={rev}
    >
      <h4>{team.spec.title}</h4>
      <p>{team.spec.instruction}</p>
      <p>
        v{rev} · {taskState[team.status]} · 总额 {team.budget.limit} 次，已计 {team.budget.spent} 次，已预留{' '}
        {team.budget.held} 次
      </p>
      {team.conflicts.map((c) => (
        <div className="ui-notice" role="alert" key={c.path} data-overlap-path={c.path}>
          <strong>可写范围重叠</strong> <code>{c.path}</code> · {c.roles.map((r) => roleLabel[r]).join('、')}{' '}
          · 请修订分工并指派唯一负责人。
        </div>
      ))}
      {team.blockers.map((b, i) => (
        <p role="status" key={i} data-team-blocker={b.code} data-role={b.role}>
          {b.role ? roleLabel[b.role] : '整单'} · {blockerText(b.code)}
        </p>
      ))}
      <div className="team-slots">
        {roleList.map((role) => {
          const ack = team.acks[role];
          const slot = team.spec.slots[role];
          const runs = team.runs.filter((r) => r.role === role);
          const latest = runs.at(-1);
          return (
            <section className="native-step" key={role} data-role-matrix={role} data-ack-rev={ack.specRev}>
              <h4>{roleLabel[role]}</h4>
              <p>
                会话 <code>{slot.sessionId}</code>
              </p>
              <p>
                写入 {slot.writer.channelId} / {slot.writer.model} · 只读复核 {slot.reviewer.channelId} /{' '}
                {slot.reviewer.model}
              </p>
              <p>
                已确认 v{ack.specRev}
                {ack.at ? ' · ' + new Date(ack.at).toLocaleString() : ''}
              </p>
              <details>
                <summary>核对授权范围与登记检查</summary>
                <p>
                  可写路径与范围{' '}
                  <code>{[...slot.writablePaths, ...slot.writableGlobs].join('、') || '无'}</code>
                </p>
                <p>
                  申请文件 <code>{slot.requestedPaths.join('、') || '沿用获准范围'}</code>
                </p>
                <p>
                  验收契约 <code>{team.spec.contractPaths.join('、')}</code>
                </p>
                <p>登记检查 {slot.checks.join('、')}</p>
              </details>
              {latest && (
                <p>
                  最近开工 v{latest.boundSpecRev} · 开工契约 <code>{latest.startedContractSha256}</code>
                </p>
              )}
              {team.spec.owners
                .filter((o) => o.ownerRole === role)
                .map((o) => (
                  <p key={o.path}>
                    独占 <code>{o.path}</code>
                  </p>
                ))}
              {!terminal && (
                <div className="native-inline">
                  <Button
                    size="sm"
                    disabled={busy || ack.specRev === rev}
                    onClick={() => act({ kind: 'ack', specRev: rev, role })}
                  >
                    {roleLabel[role]}接收新版
                  </Button>
                  <RoleExecution
                    role={role}
                    rev={rev}
                    run={latest}
                    disabled={
                      busy ||
                      ack.specRev !== rev ||
                      latest?.state === 'running' ||
                      Boolean(latest?.pendingSettlement)
                    }
                    act={act}
                  />
                  {latest?.state === 'running' && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => act({ kind: 'cancel', specRev: rev, role })}
                    >
                      取消{roleLabel[role]}在途调用
                    </Button>
                  )}
                </div>
              )}
              {runs.some(r=>r.deliveryCommit)&&<DeliveryIndex conn={conn} sessionId={slot.sessionId} label={roleLabel[role]+'交付工作树'}/>}
              {runs.map((r) => (
                <article
                  key={r.id}
                  data-team-run={r.id}
                  data-bound-rev={r.boundSpecRev}
                  data-run-state={r.state}
                >
                  <p>
                    <strong>开工 v{r.boundSpecRev}</strong> · {taskState[r.state]}{' '}
                    {r.boundSpecRev < rev ? ' · 旧版，需按当前版重验' : ''}
                  </p>
                  <p>
                    工作区 <code>{r.workspaceId}</code> · 开工契约 <code>{r.startedContractSha256}</code>
                  </p>
                  {r.reason && <p>{blockerText(r.reason)}</p>}
                  {r.checks.map((c) => (
                    <p key={c.id}>
                      {c.id} · 退出码 {c.exitCode}
                    </p>
                  ))}
                  {r.deliveryCommit && (
                    <p>
                      交付 <code>{r.deliveryCommit}</code>{' '}
                      <Button size="sm" onClick={() => open(r)}>
                        查看交付 {r.deliveryCommit.slice(0, 8)}
                      </Button>
                    </p>
                  )}
                  {r.deliveredContractSha256 && (
                    <p>
                      交付契约 <code>{r.deliveredContractSha256}</code>
                    </p>
                  )}
                  {r.delivery && (
                    <p>
                      只读复核 · {r.delivery.verdict === 'pass' ? '通过' : '返工'} · {r.delivery.reason}
                    </p>
                  )}
                  <SettlementForm run={r} rev={rev} busy={busy} act={act} />
                </article>
              ))}
            </section>
          );
        })}
      </div>
      <TeamRequests team={team} act={act} busy={busy || terminal} />
      <div className="native-inline">
        <Button size="sm" disabled={busy} onClick={refresh}>
          刷新双树进度
        </Button>
        {!terminal &&
          (confirmRevoke ? (
            <div className="native-inline">
              <span>撤销两边的后续派发授权。已消耗的调用和待核对额度会保留在任务记录中。</span>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => {
                  setConfirmRevoke(false);
                  act({ kind: 'revoke', specRev: rev });
                }}
              >
                确认撤销双树授权
              </Button>
              <Button size="sm" disabled={busy} onClick={() => setConfirmRevoke(false)}>
                保留授权
              </Button>
            </div>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => setConfirmRevoke(true)}>
              撤销双树授权
            </Button>
          ))}
        {team.status !== 'revoked' && (
          <Button size="sm" disabled={busy} onClick={revise}>
            修订双树分工
          </Button>
        )}
        {!terminal && (
          <Button
            size="sm"
            disabled={busy || team.status === 'running' || team.status === 'passed'}
            onClick={() => act({ kind: 'start', specRev: rev })}
          >
            批准双树派发
          </Button>
        )}
        {!terminal && (
          <Button
            size="sm"
            disabled={busy || team.status !== 'passed' || !!team.blockers.length}
            onClick={() => act({ kind: 'accept', specRev: rev })}
          >
            认可双树交付
          </Button>
        )}
      </div>
    </section>
  );
}
