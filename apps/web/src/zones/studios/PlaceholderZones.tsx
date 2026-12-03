import { dispatchZoneAction } from "../../shared/zone-bus";

export function ImageStudioPreviewZone() {
  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <section className="term-panel">
        <div className="term-heading">IMAGE STUDIO // 专门图像创作区 (Phase 2 契约已就绪)</div>
        <p style={{ margin: "0 0 10px", color: "var(--term-text)" }}>
          已对接 <code>@hlhaya-porta/contracts</code> 中的 <code>MediaSubmitRequest</code>（强制{" "}
          <code>idempotencyKey</code> 防重扣费）与 <code>MediaRecipeSnapshot</code>（固化工作流 JSON 与 Seed 血缘）。
        </p>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              dispatchZoneAction({
                type: "send_image_to_video_first_frame",
                assetId: "asset_img_demo_01",
                prompt: "雨夜赛博工业控制室，磷光终端屏幕缓慢推进镜头",
              })
            }
          >
            演练跨区总线：将示例图作为首帧送往视频区
          </button>
        </div>
      </section>
    </div>
  );
}

export function VideoStudioPreviewZone({
  firstFrameAssetId,
  presetPrompt,
}: {
  firstFrameAssetId?: string;
  presetPrompt?: string;
}) {
  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <section className="term-panel">
        <div className="term-heading">VIDEO STUDIO // 专门视频创作区 (Phase 2 异步队列槽位)</div>
        <p style={{ margin: "0 0 8px", color: "var(--term-text)" }}>
          采用 Fire-and-Poll 状态机，覆盖 Veo / Sora / 可灵 / 即梦 / 本地 ComfyUI 视频流，支持崩溃后{" "}
          <code>submit_uncertain</code> 防双扣保护。
        </p>
        <div
          style={{
            padding: 10,
            border: "1px solid var(--term-line)",
            background: "var(--term-bg)",
            fontSize: 12,
          }}
        >
          <div>
            首帧参考槽 (first_frame):{" "}
            <strong style={{ color: "var(--term-fg)" }}>
              {firstFrameAssetId ?? "尚未从图像区传入"}
            </strong>
          </div>
          <div style={{ marginTop: 4, color: "var(--term-dim)" }}>
            镜头提示词: {presetPrompt ?? "等待输入或从图像区一键带入…"}
          </div>
        </div>
      </section>
    </div>
  );
}

export function ExtensionsPreviewZone() {
  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <section className="term-panel">
        <div className="term-heading">EXTENSIONS & MEMORY // 能力懒加载与三层记忆区</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 12 }}>
          <div style={{ border: "1px solid var(--term-line-soft)", padding: 10, background: "var(--term-bg)" }}>
            <strong style={{ color: "var(--term-bright)" }}>工具懒加载 (deferred MCP)</strong>
            <p style={{ color: "var(--term-dim)", margin: "6px 0 0" }}>
              核心常驻工具控制在 ≤10 个；外部 MCP 默认仅暴露一行摘要，通过检索按需展开完整 Schema，保护前缀缓存。
            </p>
          </div>
          <div style={{ border: "1px solid var(--term-line-soft)", padding: 10, background: "var(--term-bg)" }}>
            <strong style={{ color: "var(--term-bright)" }}>三层记忆与接单隔离锁</strong>
            <p style={{ color: "var(--term-dim)", margin: "6px 0 0" }}>
              显式分离 <code>USER.md</code> 与仓库级 <code>MEMORY.md</code>；接单仓开启{" "}
              <code>mode: "client-isolated"</code> 时自动阻断个人口癖注入。
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
