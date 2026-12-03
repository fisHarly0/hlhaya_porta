import { useEffect, useMemo, useState } from 'react';
import type {
  NativeCatalog,
  NativeTarget,
  SessionSummary,
  TeamRole,
  TeamSlot,
  TeamSpec,
} from '@hlhaya-porta/contracts';
import { collaborationClient } from '../../../shared/collaboration-client';
import { portaClient, type DaemonConnectionConfig } from '../../../shared/daemon-client';
import { workspaceClient } from '../../../shared/workspace-client';
import { Button } from '../../../ui';
import { useEngineChoice } from '../components/EngineChoice';
import { lines, roleList, roleLabel } from './team-labels';

type SlotInput = {
  conn: DaemonConnectionConfig;
  role: TeamRole;
  sid: string;
  sessions: SessionSummary[];
  catalog?: NativeCatalog;
  existing?: TeamSlot;
  change(id: string): void;
  disabled: boolean;
};
const targetKey = (t: NativeTarget) => JSON.stringify([t.channelId, t.model]);
function target(
  key: string,
  catalog: NativeCatalog | undefined,
  capability: 'code' | 'review',
  fingerprint?: string,
): NativeTarget {
  const match = catalog?.targets.find((t) => t.capability === capability && targetKey(t) === key);
  if (!match) throw Error('请选择此工作区宿主登记的写入与复核目标');
  if (match.channelId === 'codex-app-server' && !fingerprint) throw Error('请先确认此工程位 Codex 费用来源');
  return { channelId: match.channelId, model: match.model, ...(match.channelId === 'codex-app-server' ? {billingFingerprint:fingerprint} : {}) };
}
function SlotEditor({ conn, role, sid, sessions, catalog, existing, change, disabled }: SlotInput) {
  const label = roleLabel[role];
  const [writer, setWriter] = useState<{ sid: string; key: string }>();
  const key =
    writer?.sid === sid ? writer.key : existing?.sessionId === sid ? targetKey(existing.writer) : '';
  const official =
    role === 'engineering' &&
    catalog?.targets.some(
      (t) => t.capability === 'code' && t.channelId === 'codex-app-server' && targetKey(t) === key,
    );
  const billing = useEngineChoice(conn, official ? sid : '', 'codex-app-server');
  return (
    <fieldset disabled={disabled} data-team-slot={role}>
      <legend>{label}</legend>
      <label>
        会话与工作区
        <select
          className="ui-select"
          aria-label={label + '会话'}
          value={sid}
          required
          onChange={(e) => change(e.target.value)}
        >
          <option value="">请选择</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} · {s.workspacePath}
            </option>
          ))}
        </select>
      </label>
      <label>
        可写路径（每行一个）
        <textarea
          className="ui-textarea"
          aria-label={label + '可写路径'}
          name={role + 'Paths'}
          defaultValue={existing?.writablePaths.join('\n')}
        />
      </label>
      <label>
        可写范围（每行一个）
        <textarea
          className="ui-textarea"
          aria-label={label + '可写范围'}
          name={role + 'Globs'}
          placeholder="src/**"
          defaultValue={existing?.writableGlobs.join('\n')}
        />
      </label>
      <label>
        本次申请修改的文件
        <textarea
          className="ui-textarea"
          placeholder="留空时沿用此角色获准的可写范围"
          aria-label={label + '申请文件'}
          name={role + 'Requests'}
          defaultValue={existing?.requestedPaths.join('\n')}
        />
      </label>
      {catalog && (
        <div key={sid}>
          {(['code', 'review'] as const).map((c) => (
            <label key={c}>
              {c === 'code' ? '写入目标' : '只读复核目标'}
              <select
                className="ui-select"
                required
                aria-label={label + (c === 'code' ? '写入目标' : '复核目标')}
                name={role + c}
                {...(c==='code'?{value:key,onChange:(e:React.ChangeEvent<HTMLSelectElement>)=>setWriter({sid,key:e.target.value})}
                  :{defaultValue:existing ? targetKey(existing.reviewer) : ''})}
              >
                <option value="">选择渠道与模型</option>
                {catalog.targets
                  .filter((t) => t.capability === c && (t.channelId!=='codex-app-server' || role==='engineering'&&c==='code'))
                  .map((t) => (
                    <option key={targetKey(t)} value={targetKey(t)}>
                      {t.channelId} / {t.model}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          {official&&<div aria-label="工程位引擎费用">
            <p>{billing.info?.model && '模型 ' + billing.info.model + ' · '}{billing.info?.billingLabel??billing.error??'正在核对工程位费用来源…'}</p>
            {billing.info?.available&&billing.info.billingFingerprint ? <label><input type="checkbox" required
              aria-label="确认工程位 Codex 费用来源" checked={billing.authorized} onChange={e=>billing.confirm(e.target.checked)}/>
              同意工程位使用此费用来源</label>:<p role="alert">{billing.info?.unavailableReason??'费用未核实，暂时无法授权。'}</p>}
            {billing.authorized&&<input type="hidden" name="engineeringBilling" value={billing.info?.billingFingerprint}/>}
          </div>}
          <fieldset>
            <legend>登记检查</legend>
            {catalog.checks.map((id) => (
              <label key={id}>
                <input
                  aria-label={label + '检查 ' + id}
                  type="checkbox"
                  name={role + 'Checks'}
                  value={id}
                  defaultChecked={existing?.checks.includes(id)}
                />
                {id}
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </fieldset>
  );
}

function useSlotCatalog(
  api: ReturnType<typeof collaborationClient>,
  id: string,
): { value?: NativeCatalog; error?: string } {
  const [result, set] = useState<{ id: string; value?: NativeCatalog; error?: string }>();
  useEffect(() => {
    let active = true;
    if (id)
      api
        .catalog(id)
        .then((value) => {
          if (active) set({ id, value });
        })
        .catch((e) => {
          if (active) set({ id, error: String(e) });
        });
    return () => {
      active = false;
    };
  }, [api, id]);
  return result?.id === id ? result : {};
}
interface Props {
  conn: DaemonConnectionConfig;
  sessionId: string;
  existing?: TeamSpec;
  busy: boolean;
  conflicts?: { path: string }[];
  save(spec: TeamSpec, inFlight: 'finish' | 'cancel'): void;
  cancel(): void;
}
export function TeamEditor({ conn, sessionId, existing, busy, save, cancel, conflicts = [] }: Props) {
  const api = useMemo(() => collaborationClient(conn), [conn]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [select, setSelect] = useState<Record<TeamRole, string>>({
    engineering: existing?.slots.engineering.sessionId ?? sessionId,
    ui: existing?.slots.ui.sessionId ?? '',
  });
  const engineering = useSlotCatalog(api, select.engineering);
  const ui = useSlotCatalog(api, select.ui);
  const catalogs = { engineering: engineering.value, ui: ui.value };
  const [err, setErr] = useState('');
  const [requestId] = useState(() => existing?.requestId ?? crypto.randomUUID());
  const [owners, setOwners] = useState(
    () => existing?.owners.map((o) => ({ path: o.path, ownerRole: o.ownerRole as TeamRole | '' })) ?? [],
  );
  useEffect(() => {
    let active = true;
    Promise.all([portaClient.fetchSessions(conn), workspaceClient(conn).listWorkspaces()])
      .then(([items, authorized]) => {
        if (active)
          setSessions(
            items.filter((s) => s.workspaceId && authorized.some((w) => w.workspaceId === s.workspaceId)),
          );
      })
      .catch((e) => {
        if (active) setErr(String(e));
      });
    return () => {
      active = false;
    };
  }, [conn]);

  const workspace = (role: TeamRole) => sessions.find((s) => s.id === select[role])?.workspaceId;
  const assigned = roleList.every(role=>Boolean(workspace(role)));
  const distinct = assigned && workspace('engineering') !== workspace('ui');
  function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const get = (key: string) => String(data.get(key) ?? '');
    if (!distinct)
      throw Error('请选择两棵不同的已授权工作树');
    for (const role of roleList)
      if (!data.getAll(role + 'Checks').length)
        throw Error('请为' + roleLabel[role] + '选择至少一项登记检查');
    const slot = (role: TeamRole): TeamSlot => ({
      sessionId: select[role],
      writablePaths: lines(get(role + 'Paths')),
      writableGlobs: lines(get(role + 'Globs')),
      requestedPaths: lines(get(role + 'Requests')),
      writer: target(get(role + 'code'), catalogs[role], 'code', role==='engineering'?get('engineeringBilling'):undefined),
      reviewer: target(get(role + 'review'), catalogs[role], 'review'),
      checks: data.getAll(role + 'Checks').map(String),
    });
    const chosen = owners.map((o) => {
      if (!o.ownerRole || !o.path.trim()) throw Error('请填写独占路径并选择唯一负责人');
      return { path: o.path.trim(), ownerRole: o.ownerRole };
    });
    save(
      {
        requestId,
        sessionId,
        title: get('title').trim(),
        instruction: get('instruction').trim(),
        contractPaths: lines(get('contracts')),
        maxCalls: Number(get('budget')),
        expiresAt: new Date(get('until')).toISOString(),
        slots: { engineering: slot('engineering'), ui: slot('ui') },
        owners: chosen,
      },
      get('inFlight') === 'cancel' ? 'cancel' : 'finish',
    );
  }
  const expires = new Date(existing?.expiresAt ?? Date.now() + 3600000);
  const localDate = new Date(expires.getTime() - expires.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  return (
    <form
      className="native-editor team-editor"
      onSubmit={(e) => {
        e.preventDefault();
        setErr('');
        try {
          submit(e.currentTarget);
        } catch (e) {
          setErr(String(e));
        }
      }}
    >
      <fieldset disabled={busy}>
        <legend>{existing ? '修订双树分工' : '新建双树任务'}</legend>
        <label>
          任务名称
          <input
            className="ui-input"
            name="title"
            aria-label="双树任务名称"
            maxLength={200}
            required
            defaultValue={existing?.title}
          />
        </label>
        <label>
          验收口径
          <textarea
            className="ui-textarea"
            name="instruction"
            aria-label="双树验收口径"
            required
            defaultValue={existing?.instruction}
          />
        </label>
        <label>
          两边共用的契约文件（每行一个）
          <textarea
            className="ui-textarea"
            name="contracts"
            aria-label="共享契约文件"
            required
            defaultValue={existing?.contractPaths.join('\n')}
          />
        </label>
        <div className="native-inline">
          <label>
            总调用上限
            <input
              type="number"
              name="budget"
              aria-label="双树调用上限"
              min={1}
              max={128}
              required
              defaultValue={existing?.maxCalls ?? 8}
            />
          </label>
          <label>
            授权至
            <input type="datetime-local" name="until" required defaultValue={localDate} />
          </label>
        </div>
        <div className="team-slots">
          {roleList.map((role) => (
            <SlotEditor
              key={role}
              conn={conn}
              role={role}
              sid={select[role]}
              sessions={sessions}
              catalog={catalogs[role]}
              existing={existing?.slots[role]}
              change={(id) => setSelect((prev) => ({ ...prev, [role]: id }))}
              disabled={busy}
            />
          ))}
        </div>
        {sessions.length < 2 && <p>请在对话区为第二棵已授权工作树建立会话，再选择两边的会话。</p>}
        {assigned && !distinct && <p role="alert">两个会话绑定了同一棵工作树，请重新选择。</p>}
        <fieldset>
          <legend>重叠范围的唯一负责人</legend>
          {conflicts.map((c) => (
            <p key={c.path} data-overlap-path={c.path}>
              重叠路径 <code>{c.path}</code>
              {!owners.some((o) => o.path === c.path) && (
                <Button size="sm" onClick={() => setOwners([...owners, { path: c.path, ownerRole: '' }])}>
                  指派负责人
                </Button>
              )}
            </p>
          ))}
          {owners.map((o, i) => (
            <div className="native-inline" key={i}>
              <input
                className="ui-input"
                aria-label={'独占路径 ' + (i + 1)}
                value={o.path}
                onChange={(e) =>
                  setOwners(owners.map((v, j) => (i === j ? { ...v, path: e.target.value } : v)))
                }
              />
              <select
                className="ui-select"
                aria-label={'路径负责人 ' + (i + 1)}
                value={o.ownerRole}
                onChange={(e) =>
                  setOwners(
                    owners.map((v, j) =>
                      i === j ? { ...v, ownerRole: e.target.value as TeamRole | '' } : v,
                    ),
                  )
                }
              >
                <option value="">选择负责人</option>
                {roleList.map((r) => (
                  <option value={r} key={r}>
                    {roleLabel[r]}
                  </option>
                ))}
              </select>
              <Button size="sm" onClick={() => setOwners(owners.filter((_, j) => j !== i))}>
                移除
              </Button>
            </div>
          ))}
          <Button size="sm" onClick={() => setOwners([...owners, { path: '', ownerRole: '' }])}>
            添加独占路径
          </Button>
        </fieldset>
        {existing && (
          <label>
            在途调用
            <select className="ui-select" aria-label="改版在途策略" name="inFlight">
              <option value="finish">等待当前单步结束</option>
              <option value="cancel">明确取消当前单步</option>
            </select>
          </label>
        )}
        {(err || engineering.error || ui.error) && <p role="alert">{err || engineering.error || ui.error}</p>}
        <Button type="submit" disabled={!distinct || !catalogs.engineering || !catalogs.ui}>
          {existing ? '发布双树新版' : '保存双树任务'}
        </Button>
        <Button onClick={cancel}>关闭编辑</Button>
      </fieldset>
    </form>
  );
}
