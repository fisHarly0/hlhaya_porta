import { useEffect, useMemo, useState } from 'react';
import type { SessionSummary, StudioChannel } from '@hlhaya-porta/contracts';
import { portaClient, type DaemonConnectionConfig } from '../../shared/daemon-client';
import { studioClient } from '../../shared/studio-client';
import { dispatchZoneAction } from '../../shared/zone-bus';
import { Button } from '../../ui';
import { StudioBody } from './StudioSingleBody';
import './studios.css';
import './live-studio.css';
import './studio-v2.css';

type Kind = 'image' | 'video';

interface Props {
  conn: DaemonConnectionConfig;
  activeSessionId: string;
  selectSession(id: string): void;
  kind: Kind;
  firstFrame?: string;
  presetPrompt?: string;
}

export function LiveStudio({ conn, activeSessionId, selectSession, kind, firstFrame, presetPrompt }: Props) {
  const api = useMemo(() => studioClient(conn), [conn]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]),
    [catalog, setCatalog] = useState<StudioChannel[]>([]);
  const [viewMode, setViewMode] = useState<'single' | 'storyboard'>('single');
  const [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [booting, setBooting] = useState(false),
    [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([portaClient.fetchSessions(conn), api.catalog()])
      .then(([items, ch]) => {
        if (active) {
          setSessions(items.filter((s) => s.workspaceId));
          setCatalog(ch);
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, conn, reloadKey]);

  const sid = sessions.find((s) => s.id === activeSessionId)?.id ?? sessions[0]?.id ?? '';
  const channels = useMemo(() => catalog.filter((c) => c.kind === kind), [catalog, kind]);

  async function quickInitWorkspace() {
    if (booting) return;
    setBooting(true);
    setError('');
    try {
      const chosen = await portaClient.pickWorkspace(conn);
      if (!chosen) return;
      const created = await portaClient.createSession(conn, {
        title: kind === 'image' ? '图像创作工作区' : '视频创作工作区',
        model: 'gpt-6-astra',
        workspacePath: chosen.path,
      });
      selectSession(created.id);
      setReloadKey((n) => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBooting(false);
    }
  }

  return (
    <section
      aria-label={kind === 'image' ? '图像工作台' : '视频工作台'}
      data-studio-kind={kind}
      className="live-studio"
    >
      <div className="studio-row studio-toolbar studio-toolbar-split">
        <label className="ext-field-inline">
          <span>工作区</span>
          <select
            className="ui-select"
            aria-label="工作台会话"
            value={sid}
            onChange={(e) => selectSession(e.target.value)}
          >
            {!sessions.length && <option value="">尚未绑定工作区</option>}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · {s.workspacePath}
              </option>
            ))}
          </select>
        </label>
        <div className="studio-mode-tabs" role="group" aria-label="工作台视图模式">
          <Button
            size="sm"
            variant={viewMode === 'single' ? 'primary' : 'quiet'}
            onClick={() => setViewMode('single')}
          >
            单次创作
          </Button>
          <Button
            size="sm"
            variant={viewMode === 'storyboard' ? 'primary' : 'quiet'}
            onClick={() => setViewMode('storyboard')}
          >
            分镜故事板
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="ui-notice">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status" className="studio-empty-status">
          正在读取可用会话与渠道…
        </p>
      ) : !sid ? (
        <div className="studio-empty-guide">
          <div className="studio-empty-card">
            <h3>{kind === 'image' ? '选择项目目录以开启图像创作' : '选择项目目录以开启视频创作'}</h3>
            <p>生成资产与配方血缘会归档到所选工作区，便于与剧本、分镜或项目文稿联动。</p>
            <div className="studio-row">
              {conn.mode === 'desktop' && (
                <Button variant="primary" disabled={booting} onClick={() => void quickInitWorkspace()}>
                  选择文件夹并立即开启
                </Button>
              )}
              <Button variant="quiet" onClick={() => dispatchZoneAction({ type: 'switch_zone', target: 'chat' })}>
                前往对话区管理会话
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <StudioBody
          key={sid + kind}
          api={api}
          sid={sid}
          kind={kind}
          viewMode={viewMode}
          catalog={catalog}
          channels={channels}
          firstFrame={firstFrame}
          presetPrompt={presetPrompt}
          send={(a) => {
            selectSession(sid);
            setViewMode('single');
            dispatchZoneAction({ type: 'send_image_to_video_first_frame', assetId: a.id });
          }}
        />
      )}
    </section>
  );
}
