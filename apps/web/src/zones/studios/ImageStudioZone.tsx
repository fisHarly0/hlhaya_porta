import { useState } from "react";
import type { MediaAssetRef } from "@hlhaya-porta/contracts";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, InlineNotice, SectionHeader, Tag } from "../../ui";
import { INITIAL_IMAGE_ASSETS, STUDIO_IMAGE_CHANNELS } from "./fixtures";
import "./studios.css";

export function ImageStudioZone() {
  const [channelId, setChannelId] = useState(STUDIO_IMAGE_CHANNELS[0].id);
  const [ratio, setRatio] = useState("16:9");
  const [prompt, setPrompt] = useState("雨夜工业控制室，磷光终端屏幕特写，硬朗冷峻光影");
  const [negativePrompt, setNegativePrompt] = useState("模糊，过曝，多余水印");
  const [seedText, setSeedText] = useState("402918");
  const [refAssetId, setRefAssetId] = useState<string>("");
  const [assets, setAssets] = useState<MediaAssetRef[]>(INITIAL_IMAGE_ASSETS);
  const [selectedAssetId, setSelectedAssetId] = useState<string>(INITIAL_IMAGE_ASSETS[0].id);
  const [notice, setNotice] = useState<string>("");

  const activeChannel =
    STUDIO_IMAGE_CHANNELS.find((c) => c.id === channelId) ?? STUDIO_IMAGE_CHANNELS[0];
  const inspectedAsset = assets.find((a) => a.id === selectedAssetId) ?? assets[0];

  const handleGenerateImage = () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) return;
    const numericSeed = Number(seedText) || Math.floor(100000 + Math.random() * 899999);
    const id = `asset_img_${Date.now().toString(36).slice(-5)}`;
    const jobId = `job_img_${Date.now().toString(36).slice(-4)}`;
    const isComfy = activeChannel.driver === "comfyui-workflow";

    const created: MediaAssetRef = {
      id,
      kind: "image",
      localPath: `F:\\dev\\cache\\hlhaya_porta\\media\\${id}.png`,
      sha256: `${Math.random().toString(16).slice(2, 10)}${"a81f09c2".repeat(7)}`.slice(0, 64),
      mimeType: "image/png",
      width: ratio === "1:1" ? 1024 : ratio === "9:16" ? 720 : 1280,
      height: ratio === "1:1" ? 1024 : ratio === "9:16" ? 1280 : 720,
      sourceJobId: jobId,
      parentRefs: refAssetId ? [{ assetId: refAssetId, role: "style_ref" }] : undefined,
      recipe: {
        channelId: activeChannel.id,
        driver: activeChannel.driver,
        model: isComfy ? undefined : "gpt-image-2",
        workflowTemplateId: isComfy ? "wf-controlnet-lineart-v2" : undefined,
        workflowSnapshotJson: isComfy
          ? JSON.stringify({ seed: numericSeed, ratio, refAssetId: refAssetId || null })
          : undefined,
        prompt: cleanPrompt,
        negativePrompt: negativePrompt.trim() || undefined,
        aspectRatio: ratio,
        seed: numericSeed,
      },
      createdAt: new Date().toISOString(),
    };

    setAssets((prev) => [created, ...prev]);
    setSelectedAssetId(created.id);
    setNotice(
      `已按幂等键登记任务 ${jobId} 并固化 MediaRecipeSnapshot（产物 ${created.id}，可直接送入视频首帧）。`,
    );
  };

  return (
    <div className="zone-studio">
      <aside className="studio-form-pane" aria-label="图像生成参数面板">
        <SectionHeader title="生图渠道与可复现配方" />

        <label className="studio-field">
          <span>生图驱动渠道</span>
          <select
            className="ui-select"
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
          >
            {STUDIO_IMAGE_CHANNELS.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>
        </label>

        <div className="studio-grid-2">
          <label className="studio-field">
            <span>画幅比例</span>
            <select
              className="ui-select mono"
              value={ratio}
              onChange={(e) => setRatio(e.target.value)}
            >
              <option value="16:9">16:9 横屏</option>
              <option value="9:16">9:16 竖屏</option>
              <option value="1:1">1:1 方形</option>
            </select>
          </label>

          <label className="studio-field">
            <span>随机种子 (Seed)</span>
            <input
              className="ui-input ui-input--mono"
              value={seedText}
              onChange={(e) => setSeedText(e.target.value)}
            />
          </label>
        </div>

        <label className="studio-field">
          <span>风格/主体参考资产 (可选血缘绑定)</span>
          <select
            className="ui-select mono"
            value={refAssetId}
            onChange={(e) => setRefAssetId(e.target.value)}
          >
            <option value="">无参考图（纯文生图）</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                style_ref: {a.id}
              </option>
            ))}
          </select>
        </label>

        <label className="studio-field">
          <span>正向画面提示词（固化入 MediaRecipeSnapshot）</span>
          <textarea
            className="ui-textarea"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>

        <label className="studio-field">
          <span>反向排除词</span>
          <input
            className="ui-input"
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
          />
        </label>

        <div className="studio-row">
          <Button variant="primary" onClick={handleGenerateImage}>
            <Icon name="image" size={13} />
            生成并固化配方快照
          </Button>
          <Button
            onClick={() =>
              dispatchZoneAction({
                type: "send_image_to_video_first_frame",
                assetId: inspectedAsset.id,
                prompt: inspectedAsset.recipe?.prompt ?? prompt,
              })
            }
          >
            <Icon name="video" size={13} />
            送入视频首帧
          </Button>
        </div>
      </aside>

      <section className="studio-content-pane">
        {notice && (
          <InlineNotice tone="neutral" onDismiss={() => setNotice("")}>
            {notice}
          </InlineNotice>
        )}

        <SectionHeader
          title="图像资产库与血缘记录"
          actions={<Tag tone="info">共 {assets.length} 件落盘资产</Tag>}
        />

        <div className="studio-table-wrap">
          <table className="studio-table">
            <thead>
              <tr>
                <th>资产编号</th>
                <th>驱动与尺寸</th>
                <th>SHA-256 与种子</th>
                <th>跨区动作</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((asset) => {
                const isSelected = asset.id === inspectedAsset.id;
                return (
                  <tr
                    key={asset.id}
                    className={isSelected ? "studio-row-selected" : ""}
                    onClick={() => setSelectedAssetId(asset.id)}
                  >
                    <td className="mono">{asset.id}</td>
                    <td>
                      {asset.recipe?.driver ?? "external"} ·{" "}
                      <span className="mono">
                        {asset.width}x{asset.height}
                      </span>
                    </td>
                    <td className="mono">
                      sha256:{asset.sha256.slice(0, 10)}… · seed={asset.recipe?.seed ?? "—"}
                    </td>
                    <td>
                      <div className="studio-row">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatchZoneAction({
                              type: "send_image_to_video_first_frame",
                              assetId: asset.id,
                              prompt: asset.recipe?.prompt ?? prompt,
                            });
                          }}
                        >
                          设为视频首帧
                        </Button>
                        <Button
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatchZoneAction({
                              type: "open_session_in_chat",
                              sessionId: "sess-root",
                            });
                          }}
                        >
                          回溯对话
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {inspectedAsset && (
          <div className="studio-inspector-card">
            <SectionHeader
              title={`配方快照检查 · ${inspectedAsset.id}`}
              actions={<span className="mono studio-dim">{inspectedAsset.localPath}</span>}
            />
            <pre className="ui-code-block mono">
              {JSON.stringify(
                {
                  sourceJobId: inspectedAsset.sourceJobId,
                  parentRefs: inspectedAsset.parentRefs ?? [],
                  recipe: inspectedAsset.recipe,
                },
                null,
                2,
              )}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
