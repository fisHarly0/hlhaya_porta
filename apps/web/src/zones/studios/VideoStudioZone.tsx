import { useEffect, useState } from "react";
import type { MediaJobRecord } from "@hlhaya-porta/contracts";
import { Button, Icon, InlineNotice, SectionHeader, Tag, type TagTone } from "../../ui";
import {
  INITIAL_IMAGE_ASSETS,
  INITIAL_VIDEO_JOBS,
  STUDIO_VIDEO_CHANNELS,
} from "./fixtures";
import "./studios.css";

function statusTone(status: MediaJobRecord["status"]): TagTone {
  if (status === "completed") return "ok";
  if (status === "submit_uncertain") return "warn";
  if (status === "running" || status === "submitting" || status === "queued") return "info";
  if (status === "failed") return "danger";
  return "neutral";
}

export function VideoStudioZone({
  firstFrameAssetId,
  presetPrompt,
}: {
  firstFrameAssetId?: string;
  presetPrompt?: string;
}) {
  const [channelId, setChannelId] = useState(STUDIO_VIDEO_CHANNELS[0].id);
  const [firstFrame, setFirstFrame] = useState(
    firstFrameAssetId ?? INITIAL_IMAGE_ASSETS[0].id,
  );
  const [lastFrame, setLastFrame] = useState("");
  const [motionPrompt, setMotionPrompt] = useState(
    presetPrompt ?? "镜头缓慢向前推进，终端光标轻微闪烁，窗外冷雨滑落",
  );
  const [jobs, setJobs] = useState<MediaJobRecord[]>(INITIAL_VIDEO_JOBS);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (firstFrameAssetId) setFirstFrame(firstFrameAssetId);
  }, [firstFrameAssetId]);

  useEffect(() => {
    if (presetPrompt) setMotionPrompt(presetPrompt);
  }, [presetPrompt]);

  const activeChannel =
    STUDIO_VIDEO_CHANNELS.find((c) => c.id === channelId) ?? STUDIO_VIDEO_CHANNELS[0];

  const submitVideoJob = (simulateCrashUncertain = false) => {
    const cleanPrompt = motionPrompt.trim();
    if (!cleanPrompt) return;
    const jobId = `job_vid_${Date.now().toString(36).slice(-4)}`;
    const idempotencyKey = crypto.randomUUID();
    const refs = [
      ...(firstFrame ? [{ assetId: firstFrame, role: "first_frame" as const }] : []),
      ...(lastFrame ? [{ assetId: lastFrame, role: "last_frame" as const }] : []),
    ];

    const record: MediaJobRecord = {
      jobId,
      idempotencyKey,
      requestHash: `sha256:${idempotencyKey.slice(0, 8)}`,
      channelId: activeChannel.id,
      kind: "video",
      status: simulateCrashUncertain ? "submit_uncertain" : "running",
      cancelState: "none",
      progressPercent: simulateCrashUncertain ? undefined : 35,
      remoteTaskId: simulateCrashUncertain ? undefined : `remote_${jobId}`,
      stageMessage: simulateCrashUncertain
        ? "请求发出后未收到 remoteTaskId 落盘确认；已冻结自动重提以防二次扣费"
        : "已登记 remoteTaskId，正在按 Fire-and-Poll 周期轮询远端渲染进度…",
      recipe: {
        channelId: activeChannel.id,
        driver: activeChannel.driver,
        prompt: cleanPrompt,
        aspectRatio: "16:9",
      },
      references: refs,
      assets: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setJobs((prev) => [record, ...prev]);
    setNotice(
      simulateCrashUncertain
        ? `已模拟未知提交窗口：任务 ${jobId} 进入 submit_uncertain 保护态，请手动核对远端账单或查单。`
        : `已提交异步视频任务 ${jobId}（幂等键 ${idempotencyKey.slice(0, 8)}…），重启宿主后可凭 remoteTaskId 续查。`,
    );
  };

  const reconcileUncertainJob = (jobId: string, foundOnRemote: boolean) => {
    setJobs((prev) =>
      prev.map((j) => {
        if (j.jobId !== jobId) return j;
        if (foundOnRemote) {
          return {
            ...j,
            status: "completed",
            remoteTaskId: `reconciled_${jobId}`,
            progressPercent: 100,
            stageMessage: "经人工查单找回远端任务并下载落盘，零重复扣费",
            updatedAt: new Date().toISOString(),
          };
        }
        return {
          ...j,
          status: "cancelled",
          stageMessage: "经核实远端未受理扣费，已安全作废本地未知挂起记录",
          updatedAt: new Date().toISOString(),
        };
      }),
    );
    setNotice(
      foundOnRemote
        ? `任务 ${jobId} 已通过查单认领远端产物，未发生重复提交。`
        : `任务 ${jobId} 已确认未扣费并作废。`,
    );
  };

  const stopOrCancelRunningJob = (job: MediaJobRecord) => {
    const ch = STUDIO_VIDEO_CHANNELS.find((c) => c.id === job.channelId);
    const remoteCancelable = Boolean(ch?.capabilities?.supportsRemoteCancel);
    setJobs((prev) =>
      prev.map((j) =>
        j.jobId === job.jobId
          ? {
              ...j,
              status: "cancelled",
              cancelState: remoteCancelable ? "remote_confirmed" : "local_polling_stopped",
              stageMessage: remoteCancelable
                ? "远端已确认中止渲染任务 (remote_confirmed)"
                : "仅停止本地轮询 (local_polling_stopped)，上游不支持撤单退费",
            }
          : j,
      ),
    );
  };

  return (
    <div className="zone-studio">
      <aside className="studio-form-pane" aria-label="视频生成分镜输入">
        <SectionHeader title="图生视频与首尾帧绑定" />

        <label className="studio-field">
          <span>异步视频渠道</span>
          <select
            className="ui-select"
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
          >
            {STUDIO_VIDEO_CHANNELS.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>
        </label>

        <div className="studio-slot-box">
          <div className="studio-dim">渠道幂等能力声明：</div>
          <div className="studio-row">
            <Tag tone={activeChannel.capabilities?.supportsUpstreamIdempotencyKey ? "ok" : "warn"}>
              上游幂等键: {activeChannel.capabilities?.supportsUpstreamIdempotencyKey ? "支持" : "无"}
            </Tag>
            <Tag tone={activeChannel.capabilities?.supportsRemoteCancel ? "info" : "neutral"}>
              远端取消: {activeChannel.capabilities?.supportsRemoteCancel ? "支持" : "仅停本地轮询"}
            </Tag>
          </div>
        </div>

        <label className="studio-field">
          <span>首帧参考资产 (first_frame)</span>
          <select
            className="ui-select mono"
            value={firstFrame}
            onChange={(e) => setFirstFrame(e.target.value)}
          >
            <option value="">不绑定首帧（纯文生视频）</option>
            {INITIAL_IMAGE_ASSETS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id}
              </option>
            ))}
            {firstFrame &&
              !INITIAL_IMAGE_ASSETS.some((a) => a.id === firstFrame) && (
                <option value={firstFrame}>{firstFrame} (刚从生图区送入)</option>
              )}
          </select>
        </label>

        <label className="studio-field">
          <span>尾帧参考资产 (last_frame，可选)</span>
          <select
            className="ui-select mono"
            value={lastFrame}
            onChange={(e) => setLastFrame(e.target.value)}
          >
            <option value="">不绑定尾帧</option>
            {INITIAL_IMAGE_ASSETS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id}
              </option>
            ))}
          </select>
        </label>

        <label className="studio-field">
          <span>镜头运动提示词</span>
          <textarea
            className="ui-textarea"
            rows={3}
            value={motionPrompt}
            onChange={(e) => setMotionPrompt(e.target.value)}
          />
        </label>

        <div className="studio-row">
          <Button variant="primary" onClick={() => submitVideoJob(false)}>
            <Icon name="video" size={13} />
            提交异步视频任务
          </Button>
          <Button onClick={() => submitVideoJob(true)}>
            演练未知中断窗口
          </Button>
        </div>
      </aside>

      <section className="studio-content-pane">
        {notice && (
          <InlineNotice tone="neutral" onDismiss={() => setNotice("")}>
            {notice}
          </InlineNotice>
        )}

        <SectionHeader title="长异步视频任务队列（Fire-and-Poll 防双扣模型）" />

        <div className="studio-table-wrap">
          <table className="studio-table">
            <thead>
              <tr>
                <th>任务 / 幂等键</th>
                <th>首尾帧引用</th>
                <th>状态与取消粒度</th>
                <th>进度说明与人工核对动作</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.jobId}>
                  <td className="mono">
                    <div>{job.jobId}</div>
                    <div className="studio-dim">idem:{job.idempotencyKey.slice(0, 8)}</div>
                  </td>
                  <td className="mono">
                    {job.references.map((r) => `${r.role}:${r.assetId}`).join(", ") || "纯文本"}
                  </td>
                  <td>
                    <div className="studio-row">
                      <Tag tone={statusTone(job.status)}>{job.status}</Tag>
                      {job.cancelState !== "none" && (
                        <Tag tone="neutral">{job.cancelState}</Tag>
                      )}
                    </div>
                  </td>
                  <td>
                    <div>{job.stageMessage}</div>
                    {job.status === "submit_uncertain" && (
                      <div className="studio-row studio-top-gap">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => reconcileUncertainJob(job.jobId, true)}
                        >
                          向远端查单认领产物
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => reconcileUncertainJob(job.jobId, false)}
                        >
                          确认未扣费并作废
                        </Button>
                      </div>
                    )}
                    {job.status === "running" && (
                      <div className="studio-row studio-top-gap">
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => stopOrCancelRunningJob(job)}
                        >
                          中止任务
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
