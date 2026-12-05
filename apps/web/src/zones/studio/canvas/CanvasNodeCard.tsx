import type { CanvasNode, CanvasPortKind, StudioChannel } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../../ui";

interface CanvasNodeCardProps {
  node: CanvasNode;
  selected: boolean;
  resolvedMediaUrl?: string;
  channels: StudioChannel[];
  onSelect: (id: string, multi: boolean) => void;
  onStartMove: (id: string, clientX: number, clientY: number) => void;
  onStartResize: (id: string, clientX: number, clientY: number) => void;
  onStartWire: (nodeId: string, port: CanvasPortKind, clientX: number, clientY: number) => void;
  onFinishWireOnPort: (targetNodeId: string, targetPort: CanvasPortKind) => void;
  onPatchData: (nodeId: string, patch: Record<string, unknown>) => void;
  onRunGenerator: (nodeId: string) => void;
}

export function portsForKind(kind: CanvasNode["kind"], mediaKind?: string): {
  inputs: CanvasPortKind[];
  outputs: CanvasPortKind[];
} {
  switch (kind) {
    case "text-card":
      return { inputs: ["prompt"], outputs: ["prompt"] };
    case "image-card":
      return { inputs: ["image"], outputs: ["image"] };
    case "video-card":
      return { inputs: ["video"], outputs: ["video"] };
    case "persona-card":
      return { inputs: [], outputs: ["persona"] };
    case "comfy-recipe-card":
      return { inputs: [], outputs: ["workflow"] };
    case "generator-card":
      return {
        inputs: ["prompt", "image", "workflow"],
        outputs: [mediaKind === "video" ? "video" : "image"],
      };
    case "artifact-card":
      return { inputs: ["prompt"], outputs: [] };
    default:
      return { inputs: [], outputs: [] };
  }
}

export function CanvasNodeCard({
  node,
  selected,
  resolvedMediaUrl,
  channels,
  onSelect,
  onStartMove,
  onStartResize,
  onStartWire,
  onFinishWireOnPort,
  onPatchData,
  onRunGenerator,
}: CanvasNodeCardProps) {
  if (node.kind === "group") return null;

  const mediaKind = node.data.mediaKind === "video" ? "video" : "image";
  const { inputs, outputs } = portsForKind(node.kind, mediaKind);
  const status = typeof node.data.status === "string" ? node.data.status : "";
  const errorMsg = typeof node.data.error === "string" ? node.data.error : "";
  const previewSrc =
    resolvedMediaUrl ||
    (typeof node.data.dataUrl === "string" ? node.data.dataUrl : "");

  return (
    <article
      data-canvas-node={node.id}
      data-canvas-kind={node.kind}
      className={`canvas-node-card ${selected ? "is-selected" : ""} ${node.locked ? "is-locked" : ""}`}
      style={{
        transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
        width: node.width,
        height: node.height,
        zIndex: node.zIndex,
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        onSelect(node.id, e.shiftKey || e.ctrlKey || e.metaKey);
      }}
    >
      <header
        className="canvas-node-head"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          onSelect(node.id, e.shiftKey || e.ctrlKey || e.metaKey);
          onStartMove(node.id, e.clientX, e.clientY);
        }}
      >
        <span className="canvas-node-title">{node.label ?? node.kind}</span>
        <div className="canvas-node-tags">
          {status === "running" && <Tag tone="info">生成中</Tag>}
          {status === "completed" && <Tag tone="ok">已完成</Tag>}
          {status === "failed" && <Tag tone="danger">失败</Tag>}
        </div>
      </header>

      <div className="canvas-node-body">
        {node.kind === "text-card" && (
          <textarea
            aria-label={`文本卡输入 ${node.id}`}
            className="ui-textarea canvas-node-textarea"
            placeholder="输入画面描述、镜头语言或风格词..."
            value={typeof node.data.text === "string" ? node.data.text : ""}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => onPatchData(node.id, { text: e.target.value })}
          />
        )}

        {node.kind === "image-card" && (
          <div className="canvas-node-media">
            {previewSrc ? (
              <img src={previewSrc} alt={node.label ?? "画布图像"} draggable={false} />
            ) : (
              <span className="studio-v3-muted mono">
                {typeof node.data.sha256 === "string"
                  ? `sha256:${node.data.sha256.slice(0, 10)}`
                  : "待绑定图像资产"}
              </span>
            )}
          </div>
        )}

        {node.kind === "video-card" && (
          <div className="canvas-node-media">
            {previewSrc ? (
              <video src={previewSrc} controls muted loop playsInline />
            ) : (
              <span className="studio-v3-muted mono">视频资产卡</span>
            )}
          </div>
        )}

        {node.kind === "generator-card" && (
          <div className="canvas-gen-body" onPointerDown={(e) => e.stopPropagation()}>
            <div className="canvas-gen-row">
              <select
                aria-label={`生成卡类型 ${node.id}`}
                className="ui-select"
                value={mediaKind}
                onChange={(e) => onPatchData(node.id, { mediaKind: e.target.value })}
              >
                <option value="image">图像生成</option>
                <option value="video">视频生成</option>
              </select>
              {channels.filter((c) => c.kind === mediaKind).length > 0 && (
                <select
                  aria-label={`生成卡渠道 ${node.id}`}
                  className="ui-select"
                  value={typeof node.data.channelId === "string" ? node.data.channelId : ""}
                  onChange={(e) => onPatchData(node.id, { channelId: e.target.value })}
                >
                  {channels
                    .filter((c) => c.kind === mediaKind)
                    .map((c) => (
                      <option key={c.channelId} value={c.channelId}>
                        {c.name}
                      </option>
                    ))}
                </select>
              )}
            </div>
            <input
              type="text"
              aria-label={`生成卡补充提示词 ${node.id}`}
              className="ui-input"
              placeholder="补充提示词（自动拼接上游连线文本卡）"
              value={typeof node.data.prompt === "string" ? node.data.prompt : ""}
              onChange={(e) => onPatchData(node.id, { prompt: e.target.value })}
            />
            {errorMsg && <div className="canvas-gen-err">{errorMsg}</div>}
            <Button
              size="sm"
              variant="primary"
              data-run-generator={node.id}
              disabled={status === "running"}
              onClick={() => onRunGenerator(node.id)}
            >
              {status === "running" ? "生成中..." : "运行节点生成"}
            </Button>
          </div>
        )}

        {(node.kind === "persona-card" ||
          node.kind === "comfy-recipe-card" ||
          node.kind === "artifact-card") && (
          <div className="canvas-gen-body">
            <span className="studio-v3-muted">
              {typeof node.data.summary === "string"
                ? node.data.summary
                : typeof node.data.visualPrompt === "string"
                  ? node.data.visualPrompt
                  : node.kind}
            </span>
          </div>
        )}
      </div>

      {inputs.length > 0 && (
        <div className="canvas-ports is-in">
          {inputs.map((port) => (
            <button
              key={`in-${port}`}
              type="button"
              className={`canvas-port-dot port-${port}`}
              data-port-dir="in"
              data-port-kind={port}
              data-node-id={node.id}
              title={`输入端口：${port}`}
              onPointerUp={(e) => {
                e.stopPropagation();
                onFinishWireOnPort(node.id, port);
              }}
            />
          ))}
        </div>
      )}

      {outputs.length > 0 && (
        <div className="canvas-ports is-out">
          {outputs.map((port) => (
            <button
              key={`out-${port}`}
              type="button"
              className={`canvas-port-dot port-${port}`}
              data-port-dir="out"
              data-port-kind={port}
              data-node-id={node.id}
              title={`按住拖出连线：${port}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                onStartWire(node.id, port, e.clientX, e.clientY);
              }}
            />
          ))}
        </div>
      )}

      <div
        className="canvas-resize-handle"
        data-resize-handle={node.id}
        title="拖拽缩放卡片尺寸"
        onPointerDown={(e) => {
          e.stopPropagation();
          onStartResize(node.id, e.clientX, e.clientY);
        }}
      />
    </article>
  );
}
