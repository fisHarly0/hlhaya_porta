import type { ZoneId, ZoneManifest } from "@hlhaya-porta/contracts";
import type { IconName } from "../ui";

export interface WebZoneEntry extends ZoneManifest {
  icon: IconName;
}

export const ZONE_MANIFESTS: WebZoneEntry[] = [
  {
    id: "chat",
    title: "对话与历史谱系",
    shortLabel: "对话与谱系",
    description: "流式推理、工具折叠、确定性分叉拓扑与外部会话复盘",
    order: 1,
    icon: "chat",
  },
  {
    id: "git-vault",
    title: "Git 存档地图",
    shortLabel: "Git 存档树",
    description: "游戏存档式提交 DAG、连续折叠、行级差异与独立 Worktree",
    order: 2,
    icon: "git",
  },
  {
    id: "relay-hub",
    title: "中转站与熔断路由",
    shortLabel: "中转路由",
    description: "四协议网关、主备切站、半开熔断与逐尝试计费流水",
    order: 3,
    icon: "relay",
  },
  {
    id: "image-studio",
    title: "图像创作工作台",
    shortLabel: "图像工作台",
    description: "云端生图、ComfyUI 模板与配方血缘记录",
    order: 4,
    icon: "image",
  },
  {
    id: "video-studio",
    title: "视频创作工作台",
    shortLabel: "视频工作台",
    description: "首尾帧图生视频与长异步幂等轮询队列",
    order: 5,
    icon: "video",
  },
  {
    id: "extensions",
    title: "MCP 懒加载与记忆",
    shortLabel: "扩展与记忆",
    description: "MCP 按需展开、Skills 与接单隔离三层记忆",
    order: 6,
    icon: "extensions",
  },
];

export function findZoneManifest(id: ZoneId): WebZoneEntry {
  return ZONE_MANIFESTS.find((z) => z.id === id) ?? ZONE_MANIFESTS[0];
}
