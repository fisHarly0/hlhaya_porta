import { useEffect, useRef, useState } from 'react';
import type { PlazaCommand, PlazaGroup, PlazaResult } from '@hlhaya-porta/contracts';
import {
  PLAZA_LOGIN_ENABLED,
  compareModelsAcrossGroups,
  describeModelPricing,
  formatMultiplier,
  formatPlazaBalance,
  searchGroupModels,
  type PlazaModelEntry,
} from './plaza-view-model';

type PlazaReady = Extract<PlazaResult, { kind: 'ready' }>;

export interface PlazaPanelProps {
  loginEnabled?: boolean;
  onFallbackPersonalKey: () => void;
}

/**
 * Controlled main-window UI for window.porta.plaza (046-plaza.md).
 * Enforces explicit billing-group confirmation, group-switch context reset,
 * draft preservation on errors, stale-catalog wipe on refresh failure, and
 * honest revocation warnings without ever falling back to personal keys.
 */
export function PlazaPanel({ loginEnabled = PLAZA_LOGIN_ENABLED, onFallbackPersonalKey }: PlazaPanelProps) {
  const rpc = window.porta?.plaza;
  const revision = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);

  const [ready, setReady] = useState<PlazaReady | null>(null);
  const [browseMode, setBrowseMode] = useState<'group' | 'compare'>('group');
  const [browseGroupId, setBrowseGroupId] = useState<number>(0);
  const [query, setQuery] = useState('');
  const [pendingPick, setPendingPick] = useState<{ group: PlazaGroup; model: PlazaModelEntry } | null>(null);
  const [activePick, setActivePick] = useState<{ group: PlazaGroup; model: PlazaModelEntry } | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [needReselect, setNeedReselect] = useState(false);

  useEffect(() => {
    return () => {
      revision.current++;
      void rpc?.({ action: 'logout' }).catch(() => {});
    };
  }, [rpc]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);

  function clearCatalogAndChat(keepDraft = false) {
    setReady(null);
    setBrowseGroupId(0);
    setPendingPick(null);
    setActivePick(null);
    setLines([]);
    setNeedReselect(false);
    if (!keepDraft) setDraft('');
  }

  async function run(cmd: PlazaCommand) {
    if (!rpc || busy) return;
    const stamp = ++revision.current;
    setBusy(true);
    setError('');
    setNotice('');
    setNeedReselect(false);
    try {
      const result = await rpc(cmd);
      if (stamp !== revision.current) return;
      if (result.kind === 'closed') {
        clearCatalogAndChat(cmd.action === 'ask');
        if (cmd.action === 'logout' && result.revoked === false) {
          setNotice('本机授权已清除，但远端撤销未确认，授权可能仍有效至过期。');
        }
        return;
      }
      if (result.kind === 'error') {
        if (result.denied || cmd.action === 'refresh') {
          clearCatalogAndChat(cmd.action === 'ask');
        } else if (cmd.action === 'ask') {
          setNeedReselect(true);
        }
        setError(result.message);
        return;
      }
      if (result.kind === 'ready') {
        setReady(result);
        setBrowseGroupId((prev) =>
          result.groups.some((g) => g.id === prev) ? prev : (result.groups[0]?.id ?? 0),
        );
        setActivePick((prev) => {
          if (!prev) return null;
          const nextGroup = result.groups.find((g) => g.id === prev.group.id);
          const nextModel = nextGroup?.models.find((m) => m.name === prev.model.name);
          if (!nextGroup || !nextModel) {
            setLines([]);
            return null;
          }
          return { group: nextGroup, model: nextModel };
        });
        return;
      }
      if (result.kind === 'answer') {
        if (cmd.action === 'ask') {
          setLines((prev) => [...prev, cmd.text, result.text]);
          setDraft('');
        } else if (cmd.action === 'clear') {
          setLines([]);
          setDraft('');
        }
      }
    } catch {
      if (stamp !== revision.current) return;
      clearCatalogAndChat(cmd.action === 'ask');
      setError('无法连接桌面宿主官方广场服务，请关闭后重试。');
    } finally {
      if (stamp === revision.current) setBusy(false);
    }
  }

  function confirmSelection(group: PlazaGroup, model: PlazaModelEntry) {
    const groupChanged = activePick != null && activePick.group.id !== group.id;
    setActivePick({ group, model });
    setPendingPick(null);
    setError('');
    setNeedReselect(false);
    if (groupChanged) {
      setLines([]);
      setNotice(`已切换计费分组至「${group.name}」，对话上下文已按安全边界重置。`);
    }
  }

  if (!rpc) {
    return <p>请在新版桌面主窗口中使用 hlhaya 官方模型广场。</p>;
  }

  if (!loginEnabled && !ready) {
    return (
      <div className="pr-plaza-gate" data-plaza-gate="locked">
        <h3>hlhaya 模型广场（待站点部署上线）</h3>
        <p>
          桌面端浏览器 PKCE 授权、分组倍率展示、同名跨组对比与计费隔离界面均已就绪。当前等待
          <code> api.hlhaya.cn </code>
          开启 <code>PORTA_ENABLED</code> 并完成受控测试账号验收；上线前保留原有个人密钥与本机模式。
        </p>
        <div className="pr-row">
          <small>不引导创建密钥 · 上线后免密钥分组直连</small>
          <button type="button" onClick={onFallbackPersonalKey}>
            返回使用个人密钥
          </button>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="pr-auth">
        <h3>浏览器登录 hlhaya 模型广场</h3>
        <p>
          打开系统浏览器确认扣费账号并授予受限权限，无需创建或粘贴 API Key。新登录会清理旧个人授权，关闭窗口立即失效。
        </p>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="pr-row">
          <button type="button" className="pr-primary" disabled={busy} onClick={() => void run({ action: 'login' })}>
            {busy ? '正在等待浏览器授权…' : '使用浏览器登录 hlhaya'}
          </button>
          <button type="button" disabled={busy} onClick={onFallbackPersonalKey}>
            改用个人密钥
          </button>
        </div>
      </div>
    );
  }

  const currentGroup = ready.groups.find((g) => g.id === browseGroupId) ?? ready.groups[0];
  const groupModels = searchGroupModels(currentGroup, query);
  const compareRows = compareModelsAcrossGroups(ready.groups, query);

  return (
    <div className="pr-plaza">
      <div className="pr-wallet">
        <div>
          <small>{ready.report?.label || 'hlhaya 官方钱包'}</small>
          <strong>{formatPlazaBalance(ready.report)}</strong>
        </div>
        <div className="pr-tools">
          <button type="button" disabled={busy} onClick={() => void run({ action: 'refresh', session: ready.session })}>
            刷新目录
          </button>
          <button type="button" disabled={busy} onClick={() => void run({ action: 'logout' })}>
            退出广场
          </button>
        </div>
      </div>

      {notice && <p role="status">{notice}</p>}
      {error && (
        <div role="alert" className="pr-plaza-alert">
          <span>{error}</span>
          {needReselect && (
            <button type="button" onClick={() => { setActivePick(null); setNeedReselect(false); }}>
              重新选择分组或模型
            </button>
          )}
        </div>
      )}

      {!activePick ? (
        <>
          <div className="pr-row">
            <div className="pr-tools">
              <button type="button" aria-pressed={browseMode === 'group'} onClick={() => setBrowseMode('group')}>
                按分组浏览
              </button>
              <button type="button" aria-pressed={browseMode === 'compare'} onClick={() => setBrowseMode('compare')}>
                同名跨组对比
              </button>
            </div>
            <small>{ready.groups.length} 个可用分组</small>
          </div>

          <input
            type="search"
            value={query}
            placeholder={browseMode === 'group' ? '搜索当前分组内模型…' : '跨分组搜索模型或分组名…'}
            aria-label="搜索广场模型"
            onChange={(e) => setQuery(e.target.value)}
          />

          {pendingPick && (
            <div className="pr-plaza-confirm" role="region" aria-label="确认计费分组">
              <strong>
                确认进入：{pendingPick.group.name} · {pendingPick.model.name}
              </strong>
              <small>
                {describeModelPricing(pendingPick.model, pendingPick.group)} · 计费归属该分组，换组从空上下文开始，不回退个人密钥。
              </small>
              <div className="pr-tools">
                <button
                  type="button"
                  className="pr-primary"
                  onClick={() => confirmSelection(pendingPick.group, pendingPick.model)}
                >
                  确认并开始对话
                </button>
                <button type="button" onClick={() => setPendingPick(null)}>
                  取消
                </button>
              </div>
            </div>
          )}

          {browseMode === 'group' ? (
            <>
              <div className="pr-plaza-groups" role="tablist" aria-label="计费分组">
                {ready.groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    role="tab"
                    aria-selected={currentGroup?.id === g.id}
                    onClick={() => setBrowseGroupId(g.id)}
                  >
                    {g.name} ({formatMultiplier(g.rate_multiplier)})
                  </button>
                ))}
              </div>
              <ul className="pr-plaza-list">
                {groupModels.length === 0 ? (
                  <li><small>当前分组下没有匹配的文字模型。</small></li>
                ) : (
                  groupModels.map((m) => (
                    <li key={`${currentGroup!.id}:${m.name}`} className="pr-row">
                      <div>
                        <strong>{m.name}</strong>
                        <small>{describeModelPricing(m, currentGroup!)}</small>
                      </div>
                      <button type="button" onClick={() => setPendingPick({ group: currentGroup!, model: m })}>
                        选择
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </>
          ) : (
            <ul className="pr-plaza-list">
              {compareRows.length === 0 ? (
                <li><small>没有匹配的跨分组模型。</small></li>
              ) : (
                compareRows.map((row) => {
                  const group = ready.groups.find((g) => g.id === row.groupId)!;
                  return (
                    <li key={`${row.groupId}:${row.model.name}`} className="pr-row">
                      <div>
                        <strong>
                          {row.model.name} · <small>{row.groupName}</small>
                        </strong>
                        <small>{describeModelPricing(row.model, group)}</small>
                      </div>
                      <button type="button" onClick={() => setPendingPick({ group, model: row.model })}>
                        选此分组
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </>
      ) : (
        <>
          <div className="pr-row">
            <div>
              <strong>{activePick.model.name}</strong>
              <small>
                分组：{activePick.group.name} · {describeModelPricing(activePick.model, activePick.group)}
              </small>
            </div>
            <div className="pr-tools">
              <button type="button" disabled={busy} onClick={() => setActivePick(null)}>
                切换分组 / 模型
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run({ action: 'clear', session: ready.session })}
              >
                新对话
              </button>
            </div>
          </div>

          <div className="pr-log" role="log" ref={logRef}>
            {!lines.length && <p>已按所选分组建立隔离对话。仅发送本组最近十轮文字与当前问题，不携带本机工作区。</p>}
            {lines.map((text, i) => (
              <p key={i} className={i % 2 === 0 ? 'pr-question' : ''}>
                {text}
              </p>
            ))}
          </div>

          <textarea
            rows={3}
            value={draft}
            maxLength={8000}
            disabled={busy}
            aria-label="广场对话内容"
            placeholder="输入消息…"
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="pr-row">
            <small>发送按分组「{activePick.group.name}」结算 · 失败自动保留草稿</small>
            <button
              type="button"
              className="pr-primary"
              disabled={busy || !draft.trim()}
              onClick={() =>
                void run({
                  action: 'ask',
                  session: ready.session,
                  groupId: activePick.group.id,
                  model: activePick.model.name,
                  text: draft.trim(),
                })
              }
            >
              发送
            </button>
          </div>
        </>
      )}
    </div>
  );
}
