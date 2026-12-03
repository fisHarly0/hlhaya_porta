import { useEffect, useRef, useState } from 'react';
import type {
  MemoryCategory,
  MemoryCommand,
  MemoryItem,
  MemoryScope,
  MemoryStatus,
  MemoryView,
} from '@hlhaya-porta/contracts';
import type { InsightsClient } from '../../shared/insights-client';
import { dispatchZoneAction } from '../../shared/zone-bus';
import { Button, SectionHeader, Tag } from '../../ui';
import { prepareCreate, finishCreate } from './memory-create';
const names: Record<MemoryScope, string> = { 'global-user': '个人全局', repo: '工作区', session: '当前会话' };
const types: Record<MemoryCategory, string> = {
  preference: '偏好',
  environment: '环境',
  decision: '决策',
  'failed-attempt': '失败尝试',
  constraint: '约束',
};
function MemoryRow({
  item,
  busy,
  apply,
}: {
  item: MemoryItem;
  busy: boolean;
  apply(c: MemoryCommand): Promise<boolean>;
}) {
  const [edit, setEdit] = useState(false),
    [content, setContent] = useState(item.content),
    [deleting, setDeleting] = useState(false);
  return (
    <article className="ext-item" data-memory-id={item.id} data-memory-scope={item.scope}>
      <strong>
        {names[item.scope]} · {types[item.category]}
      </strong>
      <p>{item.content}</p>
      <p>
        {item.status} · {new Date(item.updatedAt).toLocaleString()}{' '}
        {item.branch && (
          <code>
            {item.branch}@{item.commitSha}
          </code>
        )}
      </p>
      {item.supersededById && (
        <p>
          替代条目 <code>{item.supersededById}</code>
        </p>
      )}
      <div className="studio-row">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            setContent(item.content);
            setEdit(!edit);
          }}
        >
          {edit ? '取消修改' : '修改记忆'}
        </Button>
        <label>
          状态
          <select
            className="ui-select"
            aria-label="记忆状态"
            disabled={busy}
            value={item.status}
            onChange={(e) =>
              void apply({ action: 'status', id: item.id, status: e.target.value as MemoryStatus })
            }
          >
            <option value="active">生效中</option>
            <option value="stale">已过时</option>
            <option value="revoked">已撤销</option>
          </select>
        </label>
        {deleting ? (
          <>
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => void apply({ action: 'delete', id: item.id })}
            >
              确认删除记忆
            </Button>
            <Button size="sm" onClick={() => setDeleting(false)}>
              保留记忆
            </Button>
          </>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => setDeleting(true)}>
            删除记忆
          </Button>
        )}
      </div>
      {edit && (
        <form
          className="ext-fields"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await apply({ action: 'revise', id: item.id, content: content.trim() })) setEdit(false);
          }}
        >
          <label>
            修订正文
            <textarea
              className="ui-textarea"
              aria-label="修订正文"
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy || !content.trim()}>
            保存修订
          </Button>
        </form>
      )}
    </article>
  );
}
export function MemoryCenter({ api, sid }: { api: InsightsClient; sid: string }) {
  const [view, setView] = useState<MemoryView>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState({ query: '', include: undefined as boolean | undefined });
  const [scope, setScope] = useState<MemoryScope>('repo'),
    [category, setCategory] = useState<MemoryCategory>('decision'),
    [body, setBody] = useState('');
  const [exportScope, setExportScope] = useState<'repo' | 'global-user'>('repo'),
    [confirmExport, setConfirmExport] = useState(false);
  const live = useRef(true),
    lock = useRef(false),
    version = useRef(0);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      ++version.current;
    };
  }, []);
  useEffect(() => {
    let active = true;
    const n = ++version.current;
    setBusy(true);
    setError('');
    setView(undefined);
    api
      .memory(sid, filter.query, filter.include)
      .then((r) => {
        if (active && n === version.current) setView(r);
      })
      .catch((e) => {
        if (active && n === version.current) setError(String(e));
      })
      .finally(() => {
        if (active && n === version.current) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api, sid, filter]);
  async function apply(command: MemoryCommand) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError('');
    const n = ++version.current;
    try {
      const request = command.action === 'create' ? await prepareCreate(sid, command) : command;
      const receipt = await api.changeMemory(sid, request);
      if (request.action === 'create' && request.operationId) finishCreate(sid, request.operationId);
      if (!live.current || n !== version.current) return true;
      setConfirmExport(false);
      if (!filter.query && filter.include === undefined) {
        setView(receipt);
        return true;
      }
      // The receipt contains the full visible list. Keep the user's search and personal-memory filter.
      try {
        const filtered = await api.memory(sid, filter.query, filter.include);
        if (live.current && n === version.current) setView(filtered);
      } catch (refreshError) {
        if (live.current && n === version.current) {
          setView(undefined);
          setError('操作已保存，检索结果刷新失败。请重新检索。' + String(refreshError));
        }
      }
      return true;
    } catch (e) {
      if (live.current && n === version.current) setError(String(e));
      return false;
    } finally {
      lock.current = false;
      if (live.current && n === version.current) setBusy(false);
    }
  }
  const isolated = view?.clientProjectIsolated === true;
  const scopes = (isolated ? ['repo', 'session'] : ['global-user', 'repo', 'session']) as MemoryScope[];
  const selected = isolated && scope === 'global-user' ? 'repo' : scope;
  const fileScope = isolated ? 'repo' : exportScope;
  const hashKey = fileScope === 'repo' ? 'repo' : 'globalUser';
  const fileHash = view?.fileSha256[hashKey],
    fileError = view?.fileErrors?.[hashKey];
  const verifiedFile = fileHash !== undefined && !fileError;
  return (
    <section
      className="ext-block"
      aria-label="正式记忆与检索"
      data-memory-policy={view ? (isolated ? 'client-isolated' : 'personal') : undefined}
    >
      <SectionHeader
        title="记忆与检索"
        actions={
          view && (
            <Tag tone={isolated ? 'warn' : 'ok'}>
              {isolated ? '接单隔离 client-isolated' : '个人工作区三层记忆'}
            </Tag>
          )
        }
      />
      {error && <p role="alert">{error}</p>}
      <form
        className="ext-inline-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter({ ...filter, query: query.trim() });
        }}
      >
        <label className="ext-field-inline ext-field-grow">
          <span>关键词</span>
          <input
            className="ui-input"
            aria-label="检索关键词"
            value={query}
            maxLength={512}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Button type="submit" size="sm" variant="primary" disabled={busy}>
          检索记忆与会话
        </Button>
      </form>
      {!view && !error && <p role="status">正在读取工作区策略…</p>}
      {view && (
        <div className="ext-master-detail">
          <aside className="ext-side-card">
            <SectionHeader title="新增受控记忆" />
            <p className="ext-muted">
              {isolated
                ? '接单隔离已启用，仅写入当前客户工作区或本会话。'
                : '支持个人全局、工作区与当前会话三层作用域。'}
            </p>
            <form
              className="ext-fields"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await apply({ action: 'create', scope: selected, category, content: body.trim() }))
                  setBody('');
              }}
            >
              <div className="studio-row">
                <label>
                  作用域
                  <select
                    className="ui-select"
                    aria-label="记忆作用域"
                    disabled={busy}
                    value={selected}
                    onChange={(e) => setScope(e.target.value as MemoryScope)}
                  >
                    {scopes.map((s) => (
                      <option key={s} value={s}>
                        {names[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  类别
                  <select
                    className="ui-select"
                    aria-label="记忆类别"
                    disabled={busy}
                    value={category}
                    onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                  >
                    {Object.entries(types).map(([s, label]) => (
                      <option key={s} value={s}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                记忆正文
                <textarea
                  rows={3}
                  className="ui-textarea"
                  aria-label="记忆正文"
                  maxLength={8000}
                  disabled={busy}
                  required
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
              <Button type="submit" variant="primary" size="sm" disabled={busy || !body.trim()}>
                保存记忆
              </Button>
            </form>

            <details className="ext-fold">
              <summary>记忆文件导入与导出</summary>
              <div className="studio-row">
                <select
                  className="ui-select"
                  aria-label="记忆文件"
                  disabled={busy}
                  value={fileScope}
                  onChange={(e) => {
                    setExportScope(e.target.value as 'repo' | 'global-user');
                    setConfirmExport(false);
                  }}
                >
                  <option value="repo">工作区 MEMORY.md</option>
                  {!isolated && <option value="global-user">个人 USER.md</option>}
                </select>
                <Button
                  size="sm"
                  disabled={busy || !verifiedFile || fileHash === null}
                  onClick={() => void apply({ action: 'import', scope: fileScope, expectedSha256: fileHash })}
                >
                  导入记忆文件
                </Button>
                <Button size="sm" disabled={busy || !verifiedFile} onClick={() => setConfirmExport(true)}>
                  导出记忆文件
                </Button>
              </div>
              {!verifiedFile && <p role="alert">无法核验目标文件，导入与导出已暂停。{fileError}</p>}
              {verifiedFile && fileHash === null && <p className="ext-muted">文件尚不存在。确认导出后将创建该文件。</p>}
              {confirmExport && verifiedFile && (
                <p className="ext-muted">
                  将写入 {fileScope === 'repo' ? 'MEMORY.md' : 'USER.md'} · 当前 SHA{' '}
                  <code>{fileHash ?? '新文件'}</code>{' '}
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void apply({ action: 'export', scope: fileScope, expectedSha256: fileHash })}
                  >
                    确认写入记忆文件
                  </Button>
                </p>
              )}
            </details>
          </aside>

          <div className="ext-main-col">
            {!isolated && (
              <label className="ext-check-row">
                <input
                  type="checkbox"
                  aria-label="包含全局个人记忆"
                  checked={filter.include !== false}
                  disabled={busy}
                  onChange={(e) => setFilter({ ...filter, include: e.target.checked })}
                />
                <span>检索结果包含全局个人记忆</span>
              </label>
            )}
            <SectionHeader title={`匹配记忆（${view.items.length}）`} />
            {view.items.length === 0 && <p className="ext-muted">暂无匹配的受控记忆条目。</p>}
            {view.items.map((i) => (
              <MemoryRow key={i.id} item={i} busy={busy} apply={apply} />
            ))}
            <SectionHeader title={`匹配会话（${view.sessions.length}）`} />
            {view.sessions.length === 0 && <p className="ext-muted">暂无匹配的会话摘要。</p>}
            {view.sessions.map((s) => (
              <article className="ext-item" key={s.id} data-memory-session={s.id}>
                <div className="ext-item-row">
                  <strong>{s.title}</strong>
                  <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => dispatchZoneAction({ type: 'open_session_in_chat', sessionId: s.id })}
                  >
                    返回此会话
                  </Button>
                </div>
                <p className="ext-muted">{s.summary}</p>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
