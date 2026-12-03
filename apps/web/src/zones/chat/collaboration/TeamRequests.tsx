import { useState } from 'react';
import type { TeamAction, TeamCard, TeamRole } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { roleLabel, roleList } from './team-labels';
const words = { open: '待确认', acknowledged: '已确认', fulfilled: '已完成', superseded: '已被新版替代' };
export function TeamRequests({
  team,
  act,
  busy,
}: {
  team: TeamCard;
  act(action: TeamAction): void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="跨树接线">
      <header className="native-inline">
        <h4>跨树接线</h4>
        <Button size="sm" disabled={busy} onClick={() => setOpen(!open)}>
          {open ? '收起接线表单' : '提出接线请求'}
        </Button>
      </header>
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const from = String(data.get('from')) as TeamRole;
            act({
              kind: 'request',
              specRev: team.specRev,
              from,
              to: from === 'engineering' ? 'ui' : 'engineering',
              contractPath: String(data.get('path')),
              expectedSha256: String(data.get('sha')),
              description: String(data.get('description')),
            });
          }}
        >
          <fieldset disabled={busy}>
            <legend>新接线请求</legend>
            <label>
              发起方
              <select className="ui-select" name="from" aria-label="接线发起方">
                {roleList.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel[role]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              契约路径
              <select className="ui-select" required name="path" aria-label="接线契约文件">
                {team.spec.contractPaths.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              期望 SHA-256
              <input
                className="ui-input"
                required
                name="sha"
                pattern="[a-f0-9]{64}"
                aria-label="接线契约 SHA"
              />
            </label>
            <label>
              接口与验收说明
              <textarea className="ui-textarea" required name="description" aria-label="接线说明" />
            </label>
            <Button type="submit" variant="primary" disabled={busy}>
              发送接线请求
            </Button>
          </fieldset>
        </form>
      )}
      {team.requests.length === 0 && <p>暂无接线请求。</p>}
      {team.requests.map((r) => (
        <article key={r.id} data-cross-request={r.id} data-request-status={r.status} className="native-step">
          <strong>
            {roleLabel[r.from]} → {roleLabel[r.to]} · v{r.specRev} · {words[r.status]}
          </strong>
          <p>{r.description}</p>
          <p>
            <code>{r.contractPath}</code> · <code>{r.expectedSha256}</code>
          </p>
          {(r.status === 'open' || r.status === 'acknowledged') && r.specRev === team.specRev && (
            <Button
              disabled={busy}
              size="sm"
              onClick={() =>
                act({
                  kind: 'requestStatus',
                  specRev: team.specRev,
                  requestId: r.id,
                  status: r.status === 'open' ? 'acknowledged' : 'fulfilled',
                })
              }
            >
              {r.status === 'open' ? '确认接线请求' : '标记接线完成'}
            </Button>
          )}
        </article>
      ))}
    </section>
  );
}
