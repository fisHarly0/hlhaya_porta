import type { ZoneId, ZoneManifest } from "@hlhaya-porta/contracts";
import type { IconName } from "../ui";

export interface WebZoneEntry extends ZoneManifest {
  icon: IconName;
}

export type PrimaryZoneId = Exclude<ZoneId, "image-studio" | "video-studio">;

export function normalizeZoneId(id: ZoneId): PrimaryZoneId {
  if (id === "image-studio" || id === "video-studio") return "studio";
  return id;
}

export const ZONE_MANIFESTS: WebZoneEntry[] = [
  {
    id: "chat",
    title: "对话与历史谱系",
    shortLabel: "对话与谱系",
    description: "流式推理、工具折叠、酒馆故事创作与确定性分叉拓扑",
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
    id: "studio",
    title: "统一视觉与分镜创作工坊",
    shortLabel: "创作工坊",
    description: "快创画廊、无限画布、分镜时间线与 ComfyUI 全血引擎",
    order: 3,
    icon: "sparkles",
  },
  {
    id: "relay-hub",
    title: "中转站与熔断路由",
    shortLabel: "中转路由",
    description: "四协议网关、主备切站、半开熔断与逐尝试计费流水",
    order: 4,
    icon: "relay",
  },
  {
    id: "extensions",
    title: "MCP 懒加载与记忆",
    shortLabel: "扩展与记忆",
    description: "MCP 按需展开、项目 Skills 与接单隔离三层记忆",
    order: 5,
    icon: "extensions",
  },
];

export function findZoneManifest(id: ZoneId): WebZoneEntry {
  const normalized = normalizeZoneId(id);
  return ZONE_MANIFESTS.find((z) => z.id === normalized) ?? ZONE_MANIFESTS[0];
}
