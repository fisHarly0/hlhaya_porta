import { useEffect, useState } from 'react';
import { mcpClients, mcpConfigSnippet, type McpClient, type McpLaunch } from '@hlhaya-porta/contracts';
import { requireBridge, type DaemonConnectionConfig } from '../../shared/daemon-client';
import { workspaceClient } from '../../shared/workspace-client';
import { Button } from '../../ui';
import { SettingsDialog } from '../../ui/SettingsDialog';

const profiles: Record<McpClient, [string, string]> = {
  antigravity: ['Antigravity', '在 MCP Servers → Manage MCP Servers → View raw config 中合并配置。'],
  'claude-desktop': [
    'Claude Desktop',
    '在开发者设置中编辑 claude_desktop_config.json，保存后重启 Claude Desktop。',
  ],
  codex: ['Codex CLI', '将配置合并到当前 Codex 配置目录的 config.toml。'],
  cursor: ['Cursor', '将配置合并到当前项目的 .cursor/mcp.json。'],
  opencode: ['OpenCode', '将配置合并到 OpenCode 2 的 opencode.json 或 opencode.jsonc。'],
};
const cli: McpLaunch = { command: 'porta', args: ['mcp-serve'] };
type Props = { conn: DaemonConnectionConfig; workspaceId?: string };

export function McpMount(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="quiet" onClick={() => setOpen(true)}>
        挂载 Porta
      </Button>
      {open && <McpDialog key={props.workspaceId ?? ''} {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

export function McpDialog({ conn, workspaceId, onClose }: Props & { onClose(): void }) {
  const desktop = conn.mode === 'desktop' || !!window.porta;
  const [client, setClient] = useState<McpClient>('antigravity');
  const [launch, setLaunch] = useState<McpLaunch>();
  const [root, setRoot] = useState('');
  const [bound, setBound] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [issue, setIssue] = useState('');
  const [rootIssue, setRootIssue] = useState('');

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    (async () => requireBridge().mcpLaunch())()
      .then((value) => {
        if (active) setLaunch(value);
      })
      .catch(() => {
        if (active) setIssue('宿主未能提供启动命令，请重新打开此窗口。');
      });
    return () => {
      active = false;
    };
  }, [desktop]);
  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    workspaceClient(desktop ? { ...conn, mode: 'desktop' } : conn)
      .listWorkspaces()
      .then((rows) => {
        if (!active) return;
        const current = rows.find((r) => r.workspaceId === workspaceId);
        if (current) setRoot(current.rootPath);
        else setRootIssue('当前会话的目录已不在授权列表中。');
      })
      .catch(() => {
        if (active) setRootIssue('读取授权工作区失败。');
      });
    return () => {
      active = false;
    };
  }, [workspaceId, conn, desktop]);

  const launcher = desktop ? launch : cli;
  const workspacePath = bound && root ? root : undefined;
  let preview = '',
    formatError = '';
  if (launcher) {
    try {
      preview = mcpConfigSnippet(client, launcher, workspacePath);
    } catch (e) {
      formatError = e instanceof Error ? e.message : '无法生成配置。';
    }
  }
  const canCopy = !!preview && (desktop || installed);
  async function copy() {
    if (busy || !canCopy) return;
    setBusy(true);
    setNotice('');
    setIssue('');
    try {
      if (desktop) await requireBridge().copyMcpConfig(client, workspacePath);
      else {
        if (!navigator.clipboard?.writeText) throw Error('CLIPBOARD_UNAVAILABLE');
        if (workspacePath) {
          const roots = await workspaceClient(conn).listWorkspaces();
          if (!roots.some((r) => r.workspaceId === workspaceId && r.rootPath === workspacePath)) {
            setBound(false);
            setRoot('');
            setRootIssue('当前会话的目录已不在授权列表中。');
            return;
          }
        }
        await navigator.clipboard.writeText(preview);
      }
      setNotice('已复制配置');
    } catch {
      setIssue(
        desktop
          ? '复制失败，请重新核对工作区授权或打开配置窗口。'
          : '浏览器无法写入剪贴板，请手动复制下方配置。',
      );
    } finally {
      setBusy(false);
    }
  }
  function change(fn: () => void) {
    setNotice('');
    if (launcher) setIssue('');
    fn();
  }
  return (
    <SettingsDialog title="挂载 Porta 到客户端" busy={busy} onClose={onClose}>
      <div className="settings-fields">
        <label>
          客户端
          <select
            aria-label="MCP 客户端"
            className="ui-select"
            disabled={busy}
            value={client}
            onChange={(e) => change(() => setClient(e.target.value as McpClient))}
          >
            {mcpClients.map((id) => (
              <option value={id} key={id}>
                {profiles[id][0]}
              </option>
            ))}
          </select>
        </label>
        {workspaceId && (
          <label className="settings-check">
            <input
              type="checkbox"
              aria-label="绑定当前工作区"
              disabled={busy || !root}
              checked={bound}
              onChange={(e) => change(() => setBound(e.target.checked))}
            />
            绑定当前工作区{root ? ' · ' + root : ''}
          </label>
        )}
        {rootIssue && <p role="alert">{rootIssue}</p>}
        <p className="settings-note">
          {workspacePath
            ? '该客户端可通过 Porta 工具读取此项目的数据，并按项目策略写入记忆。'
            : '当前配置开放全局概览及 Profile 操作。项目工具需绑定已授权目录。'}
        </p>
        {!desktop && (
          <label className="settings-check">
            <input
              type="checkbox"
              aria-label="已安装 Porta CLI"
              checked={installed}
              disabled={busy}
              onChange={(e) => change(() => setInstalled(e.target.checked))}
            />
            已安装 Porta CLI，客户端可从 PATH 启动 porta
          </label>
        )}
        <p className="settings-note">{profiles[client][1]}</p>
        {preview && (
          <pre tabIndex={0} aria-label="MCP 配置片段" className="mcp-config-preview" data-mcp-config>
            {preview}
          </pre>
        )}
        {!launcher && !issue && <p role="status">正在读取宿主启动命令…</p>}
        {(formatError || issue) && <p role="alert">{formatError || issue}</p>}
        <div className="settings-actions">
          <Button size="sm" variant="primary" disabled={busy || !canCopy} onClick={() => void copy()}>
            复制配置
          </Button>
          {notice && <span role="status">{notice}</span>}
        </div>
      </div>
    </SettingsDialog>
  );
}
