import type { ZoneManifest } from "@hlhaya-porta/contracts";

export const ZONE_MANIFESTS: ZoneManifest[] = [
  {
    id: "chat",
    title: "对话与历史分叉树",
    shortLabel: "01 对话 / 谱系",
    description: "流式推理、工具折叠、确定性 Fork 与外部会话复盘",
    order: 1,
  },
  {
    id: "git-vault",
    title: "Gitviz 存档版本地图",
    shortLabel: "02 Git 存档树",
    description: "游戏存档式提交 DAG、未提交保护与独立 Worktree",
    order: 2,
  },
  {
    id: "relay-hub",
    title: "中转站与熔断路由",
    shortLabel: "03 中转路由",
    description: "四协议网关、主备切站、半开熔断与逐尝试计费流水",
    order: 3,
  },
  {
    id: "image-studio",
    title: "专门图像创作台",
    shortLabel: "04 图像创作",
    description: "云端生图、ComfyUI 模板与配方血缘画廊",
    order: 4,
  },
  {
    id: "video-studio",
    title: "专门视频创作台",
    shortLabel: "05 视频创作",
    description: "首尾帧图生视频与长异步幂等轮询队列",
    order: 5,
  },
  {
    id: "extensions",
    title: "MCP 懒加载与记忆",
    shortLabel: "06 扩展 / 记忆",
    description: "MCP 按需展开、Skills 与接单隔离三层记忆",
    order: 6,
  },
];
