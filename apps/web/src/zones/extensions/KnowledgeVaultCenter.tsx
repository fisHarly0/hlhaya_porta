import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  KnowledgeQueryResult,
  KnowledgeSyncSummary,
  KnowledgeVaultState,
} from '@hlhaya-porta/contracts';
import type { DaemonConnectionConfig } from '../../shared/daemon-client';
import { formatPortaErrorMessage } from '../../shared/error-presenter';
import { useFilePanel } from '../../shared/file-panel';
import { knowledgeClient } from '../../shared/knowledge-client';
import { Button, SectionHeader, Tag } from '../../ui';

interface Props {
  conn: DaemonConnectionConfig;
  sessionId: string;
  workspacePath?: string;
}

export function KnowledgeVaultCenter({ conn, sessionId, workspacePath }: Props) {
  const api = useMemo(() => knowledgeClient(conn), [conn]);
  const panel = useFilePanel();
  const [state, setState] = useState<KnowledgeVaultState | null>(null);
  const [folderDraft, setFolderDraft] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [embedChannelId, setEmbedChannelId] = useState('');
  const [embedModel, setEmbedModel] = useState('');
  const [queryText, setQueryText] = useState('');
  const [queryResult, setQueryResult] = useState<KnowledgeQueryResult | null>(null);
  const [lastSync, setLastSync] = useState<KnowledgeSyncSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const res = await api.state(sessionId);
    setState(res);
    setEmbedChannelId(res.config.embedChannelId ?? '');
    setEmbedModel(res.config.embedModel ?? '');
    return res;
  }, [api, sessionId]);

  useEffect(() => {
    setError('');
    setNotice('');
    setQueryResult(null);
    setLastSync(null);
    void load().catch((e) => setError(formatPortaErrorMessage(e)));
  }, [load]);

  async function saveFoldersAndEmbed(nextFolders: string[], nextCh = embedChannelId, nextModel = embedModel) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await api.saveConfig({
        sessionId,
        folders: nextFolders,
        embedChannelId: nextCh || undefined,
        embedModel: nextCh ? nextModel || undefined : undefined,
      });
      setState(updated);
      setNotice('知识库索引配置已保存');
    } catch (e) {
      setError(formatPortaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runSync() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const summary = await api.sync(sessionId);
      setLastSync(summary);
      await load();
      setNotice(
        `同步完成：更新 ${summary.updatedFiles} 份、跳过未改动 ${summary.unchangedFiles} 份，共 ${summary.totalChunks} 分块`,
      );
    } catch (e) {
      setError(formatPortaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runUrlImport() {
    const raw = urlDraft.trim();
    if (busy || !raw) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.importUrl({ sessionId, url: raw });
      setUrlDraft('');
      await load();
      setNotice(
        `已入库网页「${res.title}」→ ${res.relativePath}（共 ${res.chunkCount} 分块${res.warning ? ` · ${res.warning}` : ''}）`,
      );
    } catch (e) {
      setError(formatPortaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    if (busy || !queryText.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.query({ sessionId, query: queryText.trim(), topK: 6 });
      setQueryResult(res);
    } catch (e) {
      setError(formatPortaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!state) return <p role="status" className="ext-pad-note">正在读取项目知识库状态…</p>;
  const folders = state.config.folders;
  const chosenChannel = state.embeddingOptions.find((o) => o.channelId === embedChannelId);

  return (
    <section className="ext-block" data-knowledge-vault="true">
      <SectionHeader
        title="本地混合检索项目知识库"
        actions={
          <div className="ext-item-actions">
            {state.config.clientProjectIsolated ? (
              <Tag tone="warn">客户隔离仓 · 零跨仓检索</Tag>
            ) : (
              <Tag tone="ok">工作区私有索引</Tag>
            )}
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void runSync()}>
              增量同步索引
            </Button>
          </div>
        }
      />

      {error && <p role="alert" className="ui-notice">{error}</p>}
      {notice && <p role="status" className="ui-notice">{notice}</p>}

      <div className="ext-master-detail">
        <aside className="ext-side-card">
          <h4>已索引目录与向量引擎</h4>
          <dl className="ext-meta">
            <dt>已索引文档</dt>
            <dd>{state.totalFiles} 份</dd>
            <dt>知识分块</dt>
            <dd>{state.totalChunks} 块（向量 {state.embeddedChunks}）</dd>
            {lastSync && (
              <>
                <dt>最近增量</dt>
                <dd data-sync-stats={`${lastSync.updatedFiles}:${lastSync.unchangedFiles}`}>
                  重算 {lastSync.updatedFiles} · 跳过 {lastSync.unchangedFiles}
                </dd>
              </>
            )}
          </dl>

          <div className="ext-fields">
            <div className="ext-inline-bar">
              {folders.map((f) => (
                <span key={f} className="ext-item-main mono">
                  <code>{f}</code>
                  {folders.length > 1 && (
                    <Button
                      size="sm"
                      variant="quiet"
                      disabled={busy}
                      onClick={() => void saveFoldersAndEmbed(folders.filter((x) => x !== f))}
                    >
                      移除
                    </Button>
                  )}
                </span>
              ))}
            </div>

            <div className="ext-inline-bar">
              <input
                className="ui-input"
                aria-label="新增知识库相对目录"
                placeholder="如 docs（支持 MD/代码/PDF/DOCX/XLSX/PPTX/HTML/CSV）"
                value={folderDraft}
                onChange={(e) => setFolderDraft(e.target.value)}
              />
              <Button
                size="sm"
                disabled={busy || !folderDraft.trim()}
                onClick={() => {
                  const next = [...new Set([...folders, folderDraft.trim()])];
                  setFolderDraft('');
                  void saveFoldersAndEmbed(next);
                }}
              >
                添加目录
              </Button>
            </div>

            <div className="ext-inline-bar">
              <input
                className="ui-input"
                aria-label="导入网页 URL 到知识库"
                placeholder="https://... 网页或公开 PDF 摘录入库"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
              />
              <Button
                size="sm"
                disabled={busy || !urlDraft.trim()}
                onClick={() => void runUrlImport()}
              >
                导入网页
              </Button>
            </div>

            <label>
              <span>可选 Embedding 重排渠道（未选则纯本地 BM25）</span>
              <select
                className="ui-select"
                aria-label="知识库向量渠道"
                value={embedChannelId}
                onChange={(e) => {
                  const chId = e.target.value;
                  const opt = state.embeddingOptions.find((o) => o.channelId === chId);
                  const nextMod = opt?.models[0] ?? '';
                  setEmbedChannelId(chId);
                  setEmbedModel(nextMod);
                  void saveFoldersAndEmbed(folders, chId, nextMod);
                }}
              >
                <option value="">纯本地 FTS5 BM25（零外发）</option>
                {state.embeddingOptions.map((o) => (
                  <option key={o.channelId} value={o.channelId}>
                    {o.channelName} ({o.channelId})
                  </option>
                ))}
              </select>
            </label>

            {embedChannelId && (
              <label>
                <span>Embedding 模型名称</span>
                <input
                  className="ui-input mono"
                  aria-label="知识库向量模型"
                  list="porta-embed-models"
                  value={embedModel}
                  onChange={(e) => setEmbedModel(e.target.value)}
                  onBlur={() => void saveFoldersAndEmbed(folders, embedChannelId, embedModel)}
                />
                <datalist id="porta-embed-models">
                  {chosenChannel?.models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>
            )}
          </div>

          {state.files.length > 0 && (
            <details className="ext-fold">
              <summary>查看已建档文件清单（{state.files.length}）</summary>
              <ul className="ext-tool-list">
                {state.files.map((f) => (
                  <li key={f.relativePath} className="ext-tool-row mono">
                    <div>{f.relativePath}</div>
                    <div className="ext-muted">
                      {f.chunkCount} 块 · {f.sha256.slice(0, 12)} · {f.hasEmbedding ? '已含向量' : 'BM25'}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </aside>

        <div className="ext-main-col">
          <h4>混合语义 / 关键词检索演练</h4>
          <form
            className="ext-inline-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
          >
            <label className="ext-field-inline ext-field-grow">
              <input
                className="ui-input"
                aria-label="知识库检索测试词"
                placeholder="输入设计概念、中文术语或代码标识符验证命中分块…"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
              />
            </label>
            <Button type="submit" variant="primary" size="sm" disabled={busy || !queryText.trim()}>
              执行混合检索
            </Button>
          </form>

          {queryResult && (
            <div data-knowledge-results={queryResult.modeUsed}>
              <p className="ext-status-line mono">
                模式：{queryResult.modeUsed === 'hybrid' ? 'BM25 + 向量余弦重排' : '纯本地 BM25'} · 命中{' '}
                {queryResult.hits.length} 条
              </p>
              {queryResult.hits.length === 0 ? (
                <p className="ext-muted">当前工作区知识库未检索到匹配分块。</p>
              ) : (
                <div className="ext-tool-list">
                  {queryResult.hits.map((hit) => (
                    <article key={hit.chunkId} className="ext-tool-row" data-knowledge-hit={hit.relativePath}>
                      <div className="ext-item-row">
                        <div className="ext-item-main">
                          <strong>{hit.heading}</strong>
                          <code className="mono">
                            {hit.relativePath}:{hit.startLine}–{hit.endLine}
                          </code>
                          <Tag tone="info">综合 {hit.score}</Tag>
                          {hit.vectorScore !== undefined && (
                            <span className="ext-muted mono">余弦 {hit.vectorScore}</span>
                          )}
                        </div>
                        {/^web\/[^/]+\/.+-[a-f0-9]{8}\.md$/i.test(hit.relativePath) ? (
                          <Tag tone="neutral">网页快照</Tag>
                        ) : workspacePath ? (
                          <Button
                            size="sm"
                            onClick={() => panel.show(workspacePath, hit.relativePath, hit.startLine)}
                          >
                            定位源码行
                          </Button>
                        ) : null}
                      </div>
                      <p className="ext-muted">{hit.snippet}</p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
