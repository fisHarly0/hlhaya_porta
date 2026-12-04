import type { CheckFailureHandoff } from "./check-runner.js";

/**
 * 前端功能分区（Zone）注册与跨区联动契约
 * 约束：分区之间禁止直接 import 内部文件，所有跨区动作必须走 CrossZoneAction。
 */

export type ZoneId =
  | "chat"
  | "git-vault"
  | "image-studio"
  | "video-studio"
  | "relay-hub"
  | "extensions";

export interface ZoneManifest {
  id: ZoneId;
  title: string;
  shortLabel: string;
  description: string;
  order: number;
  /** 当前分区需要展示的待处理角标数（如待审批数、运行中视频任务数） */
  badgeCount?: number;
}

export type CrossZoneAction =
  | { type: "switch_zone"; target: ZoneId }
  | { type: "open_session_in_chat"; sessionId: string; highlightMessageId?: string }
  | { type: "open_repo_in_git_vault"; repoPath: string; focusSha?: string }
  | { type: "send_image_to_video_first_frame"; assetId: string; prompt?: string }
  | { type: "attach_media_to_chat"; assetId: string; sessionId?: string }
  | { type: "send_check_failure_to_chat"; handoff: CheckFailureHandoff };
