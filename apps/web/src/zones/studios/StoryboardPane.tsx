import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ExportStoryboardResult,
  StoryboardProject,
  StoryboardShot,
  StudioAsset,
  StudioChannel,
  StudioJob,
  StudioRequest,
} from '@hlhaya-porta/contracts';
import type { StudioClient } from '../../shared/studio-client';
import { Button, SectionHeader } from '../../ui';
import { AssetPreview } from './AssetPreview';
import { StoryboardShotCard } from './StoryboardShotCard';

interface Props {
  api: StudioClient;
  sessionId: string;
  catalog: StudioChannel[];
  assets: StudioAsset[];
  onReloadAssets(): Promise<unknown>;
}

function emptyShot(index: number): StoryboardShot {
  return {
    id: crypto.randomUUID(),
    title: `Shot ${index}`,
    prompt: '',
  };
}

export function StoryboardPane({ api, sessionId, catalog, assets, onReloadAssets }: Props) {
  const imageChannels = catalog.filter((c) => c.kind === 'image');
  const videoChannels = catalog.filter((c) => c.kind === 'video');
  const [imgChId, setImgChId] = useState(imageChannels[0]?.channelId ?? '');
  const [imgModel, setImgModel] = useState(imageChannels[0]?.models[0] ?? '');
  const [vidChId, setVidChId] = useState(videoChannels[0]?.channelId ?? '');
  const [vidModel, setVidModel] = useState(videoChannels[0]?.models[0] ?? '');

  const [project, setProject] = useState<StoryboardProject | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exportDir, setExportDir] = useState('storyboard-archive');
  const [exportReceipt, setExportReceipt] = useState<ExportStoryboardResult | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [playingSeq, setPlayingSeq] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loadStoryboard = useCallback(async () => {
    const data = await api.storyboard(sessionId);
    if (!alive.current) return data;
    if (data.shots.length === 0) {
      setProject({ ...data, shots: [emptyShot(1), emptyShot(2)] });
    } else {
      setProject(data);
    }
    return data;
  }, [api, sessionId]);

  useEffect(() => {
    void loadStoryboard().catch((e) => {
      if (alive.current) setError(String(e));
    });
  }, [loadStoryboard]);

  useEffect(() => {
    if (!playingSeq || !project || project.shots.length === 0) return;
    const timer = setTimeout(() => {
      if (activeIdx + 1 < project.shots.length) {
        setActiveIdx((i) => i + 1);
      } else {
        setPlayingSeq(false);
      }
    }, 1400);
    return () => clearTimeout(timer);
  }, [playingSeq, activeIdx, project]);

  function updateShot(idx: number, patch: Partial<StoryboardShot>) {
    setProject((prev) => {
      if (!prev) return prev;
      const shots = prev.shots.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...prev, shots };
    });
  }

  async function persistShots(title: string, shots: StoryboardShot[]) {
    const saved = await api.saveStoryboard({
      sessionId,
      title,
      shots: shots.map((s) => ({
        id: s.id,
        title: s.title,
        prompt: s.prompt,
        document: s.document?.relativePath.trim() ? s.document : undefined,
        boundDocSha256: s.boundDocSha256,
        firstFrameJobId: s.firstFrameJobId,
        firstFrameAssetId: s.firstFrameAssetId,
        videoJobId: s.videoJobId,
        videoAssetId: s.videoAssetId,
      })),
    });
    if (alive.current) setProject(saved);
    return saved;
  }

  async function waitJobCompleted(jobId: string): Promise<StudioJob> {
    for (let i = 0; i < 60; i++) {
      const job = await api.job(sessionId, jobId);
      if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
        return job;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    return api.job(sessionId, jobId);
  }

  async function generateFirstFrame(idx: number) {
    if (!project || busy) return;
    const shot = project.shots[idx];
    if (!shot || !shot.prompt.trim()) {
      setError('请先填写该分镜的提示词');
      return;
    }
    if (!imgChId || !imgModel) {
      setError('尚未配置可用的图像生成渠道');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const request: StudioRequest = {
        sessionId,
        requestId: crypto.randomUUID(),
        kind: 'image',
        channelId: imgChId,
        model: imgModel,
        prompt: shot.prompt.trim(),
        params: { response_format: 'b64_json' },
        document: shot.document?.relativePath.trim() ? shot.document : undefined,
        references: [],
      };
      const preview = await api.preview(request);
      const submitted = await api.submit(request, preview.confirmation);
      const finished = await waitJobCompleted(submitted.id);
      if (finished.status !== 'completed' || !finished.assets[0]) {
        throw new Error('分镜首帧生成未完成：' + (finished.reason ?? finished.status));
      }
      const createdAsset = finished.assets[0];
      const nextShots = project.shots.map((s, i) =>
        i === idx
          ? {
              ...s,
              firstFrameJobId: finished.id,
              firstFrameAssetId: createdAsset.id,
              boundDocSha256: createdAsset.source?.sha256 ?? preview.source?.sha256,
              drift: undefined,
            }
          : s,
      );
      await onReloadAssets();
      await persistShots(project.title, nextShots);
      if (alive.current) setNotice(`${shot.title} 首帧已生成（${createdAsset.sha256.slice(0, 12)}）`);
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function handoffShotVideo(idx: number) {
    if (!project || busy) return;
    const shot = project.shots[idx];
    if (!shot?.firstFrameAssetId) {
      setError('请先生成或绑定分镜首帧图');
      return;
    }
    if (!vidChId || !vidModel) {
      setError('尚未配置可用的视频生成渠道');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const frameAsset =
        assets.find((a) => a.id === shot.firstFrameAssetId) ??
        (await api.asset(sessionId, shot.firstFrameAssetId));
      const request: StudioRequest = {
        sessionId,
        requestId: crypto.randomUUID(),
        kind: 'video',
        channelId: vidChId,
        model: vidModel,
        prompt: shot.prompt.trim() || '按首帧构图推进镜头',
        params: { durationSec: 3 },
        document: shot.document?.relativePath.trim() ? shot.document : undefined,
        references: [
          {
            assetId: frameAsset.id,
            role: 'first_frame',
            expectedSha256: frameAsset.sha256,
          },
        ],
      };
      const preview = await api.preview(request);
      const submitted = await api.submit(request, preview.confirmation);
      const finished = await waitJobCompleted(submitted.id);
      if (finished.status !== 'completed' || !finished.assets[0]) {
        throw new Error('分镜视频生成未完成：' + (finished.reason ?? finished.status));
      }
      const videoAsset = finished.assets[0];
      const nextShots = project.shots.map((s, i) =>
        i === idx
          ? {
              ...s,
              videoJobId: finished.id,
              videoAssetId: videoAsset.id,
            }
          : s,
      );
      await onReloadAssets();
      await persistShots(project.title, nextShots);
      if (alive.current) setNotice(`${shot.title} 视频已串联完成（${videoAsset.sha256.slice(0, 12)}）`);
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  if (!project) return <p role="status" className="studio-empty-status">正在载入分镜故事板…</p>;
  const activeShot = project.shots[activeIdx] ?? project.shots[0];
  const activeAsset = activeShot
    ? assets.find((a) => a.id === (activeShot.videoAssetId ?? activeShot.firstFrameAssetId))
    : undefined;

  return (
    <div className="storyboard-pane" data-storyboard-view="true">
      <div className="storyboard-head-bar">
        <div className="studio-row">
          <input
            className="ui-input"
            aria-label="故事板标题"
            value={project.title}
            onChange={(e) => setProject({ ...project, title: e.target.value })}
          />
          <Button
            size="sm"
            disabled={busy || project.shots.length >= 32}
            onClick={() =>
              setProject({ ...project, shots: [...project.shots, emptyShot(project.shots.length + 1)] })
            }
          >
            新增分镜格
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void persistShots(project.title, project.shots).then(
                () => setNotice('分镜故事板已保存'),
                (e) => setError(String(e)),
              )
            }
          >
            保存分镜板
          </Button>
          <Button
            size="sm"
            variant="quiet"
            disabled={busy}
            onClick={() => void loadStoryboard().catch((e) => setError(String(e)))}
          >
            重检文稿漂移
          </Button>
        </div>

        <div className="studio-row">
          {imageChannels.length > 0 && (
            <select
              className="ui-select"
              aria-label="分镜首帧渠道"
              value={imgChId}
              onChange={(e) => {
                const ch = imageChannels.find((c) => c.channelId === e.target.value);
                setImgChId(e.target.value);
                setImgModel(ch?.models[0] ?? '');
              }}
            >
              {imageChannels.map((c) => (
                <option key={c.channelId} value={c.channelId}>
                  首帧：{c.name} / {c.models[0]}
                </option>
              ))}
            </select>
          )}
          {videoChannels.length > 0 && (
            <select
              className="ui-select"
              aria-label="分镜视频渠道"
              value={vidChId}
              onChange={(e) => {
                const ch = videoChannels.find((c) => c.channelId === e.target.value);
                setVidChId(e.target.value);
                setVidModel(ch?.models[0] ?? '');
              }}
            >
              {videoChannels.map((c) => (
                <option key={c.channelId} value={c.channelId}>
                  视频：{c.name} / {c.models[0]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && <p role="alert" className="ui-notice">{error}</p>}
      {notice && <p role="status" className="ui-notice">{notice}</p>}

      <div className="storyboard-shots">
        {project.shots.map((shot, idx) => (
          <StoryboardShotCard
            key={shot.id}
            shot={shot}
            idx={idx}
            isActive={idx === activeIdx}
            busy={busy}
            onSelect={() => setActiveIdx(idx)}
            onChange={(patch) => updateShot(idx, patch)}
            onGenerateFrame={() => void generateFirstFrame(idx)}
            onHandoffVideo={() => void handoffShotVideo(idx)}
          />
        ))}
      </div>

      <section className="storyboard-player" data-storyboard-player="true" data-active-shot={activeIdx + 1}>
        <SectionHeader
          title={`分镜序列连播 · 当前第 ${activeIdx + 1} / ${project.shots.length} 镜`}
          actions={
            <div className="studio-row">
              <Button
                size="sm"
                disabled={activeIdx <= 0}
                onClick={() => {
                  setPlayingSeq(false);
                  setActiveIdx((i) => Math.max(0, i - 1));
                }}
              >
                上一镜
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  if (!playingSeq && activeIdx >= project.shots.length - 1) setActiveIdx(0);
                  setPlayingSeq((p) => !p);
                }}
              >
                {playingSeq ? '暂停连播' : '连续播放分镜链'}
              </Button>
              <Button
                size="sm"
                disabled={activeIdx >= project.shots.length - 1}
                onClick={() => {
                  setPlayingSeq(false);
                  setActiveIdx((i) => Math.min(project.shots.length - 1, i + 1));
                }}
              >
                下一镜
              </Button>
            </div>
          }
        />
        {activeAsset ? (
          <AssetPreview key={activeAsset.id} api={api} sessionId={sessionId} asset={activeAsset} />
        ) : (
          <p className="studio-muted">当前镜头尚未生成首帧图或视频片段。</p>
        )}

        <div className="storyboard-export-bar">
          <input
            className="ui-input"
            aria-label="归档导出相对目录"
            value={exportDir}
            onChange={(e) => setExportDir(e.target.value)}
          />
          <Button
            size="sm"
            disabled={busy || !exportDir.trim()}
            onClick={() => {
              setBusy(true);
              setError('');
              void persistShots(project.title, project.shots)
                .then(() => api.exportStoryboard({ sessionId, relativeDir: exportDir.trim() }))
                .then((res) => {
                  if (!alive.current) return;
                  setExportReceipt(res);
                  setNotice(`已导出 ${res.shotCount} 镜血缘归档至 ${res.lineageRelativePath}`);
                })
                .catch((e) => {
                  if (alive.current) setError(String(e));
                })
                .finally(() => {
                  if (alive.current) setBusy(false);
                });
            }}
          >
            导出分镜归档
          </Button>
          {exportReceipt && (
            <span className="mono studio-muted" data-export-lineage={exportReceipt.lineageSha256}>
              <code>{exportReceipt.lineageRelativePath}</code> · <code>{exportReceipt.lineageSha256.slice(0, 12)}</code>
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
