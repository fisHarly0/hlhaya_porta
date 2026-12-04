import { useEffect, useMemo, useState } from 'react';
import type { RemoteBridgePairTicket, RemoteBridgeState } from '@hlhaya-porta/contracts';
import type { DaemonConnectionConfig } from '../../shared/daemon-client';
import { remoteBridgeClient } from '../../shared/remote-bridge-client';
import { Button, SettingsDialog, Tag } from '../../ui';
import './remote-bridge.css';

export function RemoteBridgeModal({
  conn,
  onClose,
}: {
  conn: DaemonConnectionConfig;
  onClose(): void;
}) {
  const api = useMemo(() => remoteBridgeClient(conn), [conn]);
  const [state, setState] = useState<RemoteBridgeState | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState('https://api.telegram.org');
  const [botToken, setBotToken] = useState('');
  const [ticket, setTicket] = useState<RemoteBridgePairTicket | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .state()
      .then((s) => {
        if (!alive) return;
        setState(s);
        setEnabled(s.enabled);
        setApiBaseUrl(s.apiBaseUrl);
        setTicket(s.activePairTicket);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [api]);

  async function saveTokenOnly() {
    if (!botToken.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.saveToken(botToken.trim());
      setBotToken('');
      const fresh = await api.state();
      setState(fresh);
      setNotice('Bot 凭据已通过 Windows DPAPI 加密写入保险库');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveConfig() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const fresh = await api.saveConfig({
        enabled,
        apiBaseUrl: apiBaseUrl.trim(),
      });
      setState(fresh);
      setNotice('受控远程审批桥配置已保存');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function issuePairCode() {
    setBusy(true);
    setError('');
    try {
      const issued = await api.createPairCode();
      setTicket(issued);
      const fresh = await api.state();
      setState(fresh);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function unpairNow() {
    setBusy(true);
    setError('');
    try {
      const fresh = await api.unpair();
      setState(fresh);
      setTicket(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function pollNow() {
    setBusy(true);
    setError('');
    try {
      const fresh = await api.pollOnce();
      setState(fresh);
      setTicket(fresh.activePairTicket);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsDialog title="受控远程通知与审批桥" onClose={onClose} busy={busy}>
      <div className="rb-modal-body">
        <div className="rb-badges">
          <Tag tone={state?.enabled ? 'ok' : 'neutral'}>
            {state?.enabled ? '出站轮询已开启' : '默认已关闭'}
          </Tag>
          <Tag tone="neutral">零入站监听端口</Tag>
          <Tag tone={state?.hasBotToken ? 'ok' : 'warn'}>
            {state?.hasBotToken ? 'DPAPI 凭据已就绪' : '未录入 Bot 凭据'}
          </Tag>
        </div>

        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}

        {conn.mode === 'desktop' && (
          <fieldset className="rb-box">
            <legend>1. Bot 凭据（DPAPI 加密只写保存）</legend>
            <div className="rb-row">
              <input
                type="password"
                aria-label="远程 Bot 凭据"
                placeholder="粘贴 Telegram / 兼容 Bot Token…"
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
              />
              <Button
                size="sm"
                disabled={busy || !botToken.trim()}
                onClick={() => void saveTokenOnly()}
              >
                加密保存凭据
              </Button>
            </div>
          </fieldset>
        )}

        <fieldset className="rb-box">
          <legend>2. 出站接口与轮询开关（仅限 https:// 或本机回环模拟端）</legend>
          <div className="rb-row">
            <input
              aria-label="远程 IM 接口基址"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
            />
            <label className="rb-row">
              <input
                type="checkbox"
                aria-label="启用出站轮询"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              启用出站轮询
            </label>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void saveConfig()}>
              保存审批桥配置
            </Button>
          </div>
        </fieldset>

        <fieldset className="rb-box">
          <legend>3. 一次性 6 位配对码与单账号绑定</legend>
          <div className="rb-row">
            {state?.pairedChatId ? (
              <>
                <span data-testid="paired-chat-id">
                  已绑定唯一账号：<code>{state.pairedChatId}</code>
                </span>
                <Button size="sm" disabled={busy} onClick={() => void unpairNow()}>
                  解除绑定
                </Button>
              </>
            ) : (
              <>
                <span>当前尚未绑定远程账号（未配对消息一律静默丢弃）</span>
                <Button size="sm" disabled={busy} onClick={() => void issuePairCode()}>
                  生成 6 位配对码
                </Button>
              </>
            )}
            <Button size="sm" disabled={busy || !state?.enabled} onClick={() => void pollNow()}>
              立即同步
            </Button>
          </div>
          {ticket && !state?.pairedChatId && (
            <p>
              请在机器人私聊发送 <code>/pair {ticket.code}</code>（配对码：
              <code className="rb-pair-code" data-testid="pair-code-value">
                {ticket.code}
              </code>
              ，5 分钟内单次有效）
            </p>
          )}
        </fieldset>

        {state && (
          <details open>
            <summary>安全审计记录（最近 {state.audit.length} 条）</summary>
            <ul className="rb-audit-list" data-testid="rb-audit-list">
              {state.audit.map((a) => (
                <li key={a.id} data-audit-event={a.event}>
                  <code>[{a.event}]</code> {a.chatId ? `(chat:${a.chatId}) ` : ''}
                  {a.detail}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </SettingsDialog>
  );
}
