import { useEffect, useState } from 'react';
import { engineStatus, type EngineInfo } from '../../../shared/engine-status';
import type { DaemonConnectionConfig } from '../../../shared/daemon-client';
import { Button } from '../../../ui';
import { EngineSettings } from './EngineSettings';

export function useEngineChoice(
  conn: DaemonConnectionConfig,
  sessionId: string,
  active?: EngineInfo['engine'],
) {
  const [revision, reload] = useState(0);
  const [listing, setListing] = useState<{ sessionId: string; items?: EngineInfo[]; error?: string }>();
  const [choice, setChoice] = useState<{ sessionId: string; engine: EngineInfo['engine'] }>();
  const [approval, setApproval] = useState('');
  const engine = active ?? (choice?.sessionId === sessionId ? choice.engine : 'porta-native');
  const codex = engine === 'codex-app-server';
  useEffect(() => {
    let live = true;
    setListing(undefined);
    if (codex && sessionId && conn.mode !== 'mock')
      engineStatus(conn, sessionId)
        .then((r) => {
          if (live) setListing({ sessionId, items: r.engines });
        })
        .catch((e) => {
          if (live) setListing({ sessionId, error: String(e) });
        });
    return () => {
      live = false;
    };
  }, [conn, sessionId, codex, revision]);
  const current = listing?.sessionId === sessionId ? listing : undefined;
  // Reading Codex account details starts a local app-server. Only probe it after the user selects it.
  const info: EngineInfo | undefined = codex
    ? current?.items?.find((x) => x.engine === engine)
    : { engine: 'porta-native', available: true, billingLabel: '个人中转渠道' };
  const fingerprint = info?.billingFingerprint;
  const key = JSON.stringify([sessionId, fingerprint]);
  const authorized = !!fingerprint && approval === key;
  return {
    engine,
    desktop: conn.mode === 'desktop',
    info,
    codex,
    authorized,
    error: current?.error,
    ready: conn.mode === 'mock' || (!!info?.available && (!codex || authorized)),
    setEngine: (value: EngineInfo['engine']) => {
      setChoice({ sessionId, engine: value });
      setApproval('');
    },
    confirm: (enabled: boolean) => setApproval(enabled ? key : ''),
    refresh: () => {
      setApproval('');
      setListing(undefined);
      reload((n) => n + 1);
    },
  };
}

export function EngineChoice({ model, busy }: { model: ReturnType<typeof useEngineChoice>; busy: boolean }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  return (
    <div className="chat-engine-bar" aria-label="执行引擎与费用来源">
      <label className="chat-composer-pill">
        <span>引擎</span>
        <select
          className="ui-select chat-inline-select"
          aria-label="执行引擎"
          value={model.engine}
          disabled={busy}
          onChange={(e) => model.setEngine(e.target.value as EngineInfo['engine'])}
        >
          <option value="porta-native">Porta Native</option>
          <option value="codex-app-server">Codex CLI</option>
        </select>
      </label>
      {model.codex && (
        <div className="chat-codex-gate">
          {model.desktop && (
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => setSettingsOpen(true)}>
              引擎设置
            </Button>
          )}
          {model.desktop && settingsOpen && (
            <EngineSettings onClose={() => setSettingsOpen(false)} onChanged={model.refresh} />
          )}
          {model.info ? (
            <span className="chat-codex-meta" data-engine-billing={model.engine}>
              {model.info.version && 'v' + model.info.version + ' · '}
              {model.info.model && '模型 ' + model.info.model + ' · '}
              {model.info.billingLabel}
            </span>
          ) : (
            <span role="status" className="chat-codex-meta">
              {model.error ?? '正在读取 Codex 引擎状态…'}
            </span>
          )}
          {model.info && !model.info.available && (
            <span role="alert" className="chat-codex-err">
              {model.info.unavailableReason || '此工作区未启用该引擎。'}
            </span>
          )}
          {model.info?.available && !busy && (
            <label className="chat-codex-check">
              <input
                type="checkbox"
                aria-label="确认本次 Codex 费用来源"
                checked={model.authorized}
                onChange={(e) => model.confirm(e.target.checked)}
              />
              <span>确认额度</span>
            </label>
          )}
          {!busy && (
            <Button size="sm" variant="quiet" onClick={model.refresh}>
              刷新引擎信息
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
