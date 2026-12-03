import { useEffect, useRef, useState } from 'react';
import type { ExtensionState, ExtensionTool } from '@hlhaya-porta/contracts';
import type { InsightsClient } from '../../shared/insights-client';
import { Button, SectionHeader, Tag } from '../../ui';
function ToolList({ tools }: { tools: ExtensionTool[] }) {
  return (
    <ul className="ext-tool-list">
      {tools.map((t) => (
        <li key={t.name} className="ext-tool-row" data-mcp-tool={t.name}>
          <div className="ext-item-main">
            <code>{t.name}</code>
            <Tag tone="info">按需加载</Tag>
            <Tag tone={t.requiresApproval ? 'warn' : 'ok'}>
              {t.requiresApproval ? '需审批' : '登记只读'}
            </Tag>
          </div>
          <p className="ext-muted">{t.summary}</p>
        </li>
      ))}
    </ul>
  );
}
export function CapabilityCenter({ api, sid }: { api: InsightsClient; sid: string }) {
  const [value, setValue] = useState<ExtensionState>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [query, setQuery] = useState(''),
    [tools, setTools] = useState<ExtensionTool[]>();
  const active = useRef(true),
    lock = useRef(false),
    version = useRef(0);
  useEffect(() => {
    active.current = true;
    const n = ++version.current;
    api
      .extensions(sid)
      .then((v) => {
        if (active.current && n === version.current) setValue(v);
      })
      .catch((e) => {
        if (active.current && n === version.current) setError(String(e));
      });
    return () => {
      active.current = false;
      ++version.current;
    };
  }, [api, sid]);
  async function apply(fn: () => Promise<ExtensionState>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setTools(undefined);
    ++version.current;
    try {
      const v = await fn();
      if (active.current) setValue(v);
    } catch (e) {
      if (active.current) setError(String(e));
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function search() {
    const n = ++version.current;
    setError('');
    try {
      const x = await api.tools(sid, query.trim());
      if (active.current && n === version.current) setTools(x.tools);
    } catch (e) {
      if (active.current && n === version.current) setError(String(e));
    }
  }
  return (
    <section className="ext-block" aria-label="宿主能力目录">
      <SectionHeader
        title="能力与 Skills"
        actions={
          <Button size="sm" disabled={busy} onClick={() => void apply(() => api.extensions(sid))}>
            刷新扩展状态
          </Button>
        }
      />
      {error && <p role="alert">{error}</p>}
      {!value && !error && <p role="status">正在读取扩展目录…</p>}
      {value && (
        <>
          <div className="ext-safe-bar" data-safe-mode={value.safeMode}>
            <div className="ext-item-main">
              <strong>Safe Mode {value.safeMode ? '已开启' : '已关闭'}</strong>
              <Tag tone={value.safeMode ? 'warn' : 'ok'}>
                {value.safeMode ? '仅限内置工具' : '外部扩展就绪'}
              </Tag>
            </div>
            <Button
              size="sm"
              variant={value.safeMode ? 'primary' : 'default'}
              disabled={busy}
              onClick={() => void apply(() => api.safeMode(sid, !value.safeMode))}
            >
              {value.safeMode ? '关闭 Safe Mode' : '开启 Safe Mode'}
            </Button>
          </div>
          <p className="ext-muted">此开关作用于整个宿主。开启后暂停外部 MCP 与第三方 Skills，内置工作区文件与 Git 仍可使用。</p>
          <SectionHeader title="登记的 MCP 服务" />
          {!value.servers.length && <p className="ext-muted">宿主未登记 MCP 服务。</p>}
          {value.servers.map((s) => (
            <article key={s.id} className="ext-item" data-mcp-server={s.id} data-server-status={s.status}>
              <div className="ext-item-row">
                <div className="ext-item-main">
                  <strong>{s.label}</strong>
                  <Tag tone="info">{s.transport}</Tag>
                  <Tag tone={s.enabled ? 'ok' : 'neutral'}>{s.status}</Tag>
                </div>
                <Button
                  size="sm"
                  variant={s.enabled ? 'default' : 'primary'}
                  disabled={busy || value.safeMode}
                  onClick={() => void apply(() => api.server(sid, s.id, !s.enabled))}
                >
                  {s.enabled ? '停用 MCP' : '启用 MCP'}
                </Button>
              </div>
              <details>
                <summary>工具目录（{s.tools.length}）</summary>
                <ToolList tools={s.tools} />
              </details>
            </article>
          ))}
          <form
            className="ext-inline-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <label className="ext-field-inline ext-field-grow">
              <span>查找延迟工具</span>
              <input
                className="ui-input"
                aria-label="延迟工具关键词"
                maxLength={256}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <Button type="submit" size="sm" disabled={busy || value.safeMode}>
              查找工具
            </Button>
          </form>
          {tools && <>{tools.length ? <ToolList tools={tools} /> : <p className="ext-muted">没有匹配的工具。</p>}</>}
          <SectionHeader title="项目 Skills" />
          {!value.skills.length && <p className="ext-muted">当前工作区没有可用的项目 Skills。</p>}
          {value.skills.map((s) => (
            <article className="ext-item" key={s.name} data-project-skill={s.name}>
              <div className="ext-item-row">
                <div className="ext-item-main">
                  <strong>{s.name}</strong>
                  <Tag tone={s.enabled ? 'ok' : 'neutral'}>{s.enabled ? '已启用' : '已停用'}</Tag>
                </div>
                <Button
                  size="sm"
                  disabled={busy || value.safeMode}
                  onClick={() => void apply(() => api.skill(sid, s.name, !s.enabled))}
                >
                  {s.enabled ? '停用 Skill' : '启用 Skill'}
                </Button>
              </div>
              <p className="ext-muted">{s.summary}</p>
            </article>
          ))}
        </>
      )}
    </section>
  );
}
