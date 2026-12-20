import type {
  CreateHiveRoomInput,
  HiveMode,
  HiveRoom,
  HiveSeatRole,
  HiveSeatStatus,
  HiveTaskStatus,
} from "@hlhaya-porta/contracts";

export const HIVE_ROLE_META: Record<
  HiveSeatRole,
  { label: string; code: string; desc: string }
> = {
  coordinator: { label: "统筹官", code: "CRD", desc: "拆解边界、排布依赖与节奏把控" },
  architect: { label: "架构师", code: "ARC", desc: "系统边界、接口契约与演进权衡" },
  builder: { label: "工程主笔", code: "BLD", desc: "落地实现、关键路径与异常收敛" },
  reviewer: { label: "对抗审查", code: "REV", desc: "独立挑刺、安全隐患与反例核验" },
  researcher: { label: "调研员", code: "RES", desc: "协议规范、竞品比对与事实取证" },
  synthesizer: { label: "汇总官", code: "SYN", desc: "提炼多席共识、分歧与最终行动方案" },
};

export const HIVE_STATUS_META: Record<
  HiveSeatStatus,
  { label: string; tone: "neutral" | "warn" | "ok" | "danger" }
> = {
  idle: { label: "待命", tone: "neutral" },
  thinking: { label: "独立思考中", tone: "warn" },
  working: { label: "执行任务中", tone: "warn" },
  done: { label: "已交付", tone: "ok" },
  error: { label: "异常", tone: "danger" },
};

export const HIVE_TASK_STATUS_META: Record<
  HiveTaskStatus,
  { label: string; tone: "neutral" | "info" | "warn" | "ok" | "danger" }
> = {
  todo: { label: "待认领", tone: "neutral" },
  claimed: { label: "已认领", tone: "info" },
  running: { label: "执行中", tone: "warn" },
  done: { label: "已完成", tone: "ok" },
  blocked: { label: "受阻", tone: "danger" },
};

export interface HiveTemplate {
  id: string;
  label: string;
  subtitle: string;
  mode: HiveMode;
  build: (models: string[]) => CreateHiveRoomInput;
}

function pickModel(models: string[], index: number, fallback: string): string {
  if (models.length === 0) return fallback;
  return models[index % models.length] ?? fallback;
}

export const HIVE_TEMPLATES: HiveTemplate[] = [
  {
    id: "council-arch",
    label: "架构评审议事厅（4 席）",
    subtitle: "3 席并行独立思考 + 1 席汇总官裁决",
    mode: "council",
    build: (models) => ({
      title: "架构评审议事厅",
      mode: "council",
      seats: [
        { name: "架构席", role: "architect", model: pickModel(models, 0, "gpt-5.4") },
        { name: "工程席", role: "builder", model: pickModel(models, 1, "claude-opus-4-6") },
        { name: "对抗审查席", role: "reviewer", model: pickModel(models, 2, "gemini-3.1-pro") },
        { name: "汇总裁决席", role: "synthesizer", model: pickModel(models, 0, "gpt-5.4") },
      ],
    }),
  },
  {
    id: "taskboard-squad",
    label: "全栈分工攻坚组（4 席）",
    subtitle: "共享任务板认领、并行执行与交付核验",
    mode: "taskboard",
    build: (models) => ({
      title: "全栈攻坚分工板",
      mode: "taskboard",
      seats: [
        { name: "统筹席", role: "coordinator", model: pickModel(models, 0, "gpt-5.4") },
        { name: "架构实现席", role: "architect", model: pickModel(models, 1, "claude-opus-4-6") },
        { name: "工程落地席", role: "builder", model: pickModel(models, 2, "gemini-3.1-pro") },
        { name: "质检审查席", role: "reviewer", model: pickModel(models, 3, "deepseek-r1") },
      ],
    }),
  },
  {
    id: "council-product",
    label: "产品与方案推演团（3 席）",
    subtitle: "深度调研 + 逆向质疑 + 结论汇总",
    mode: "council",
    build: (models) => ({
      title: "产品推演蜂巢",
      mode: "council",
      seats: [
        { name: "技术调研席", role: "researcher", model: pickModel(models, 0, "gemini-3.1-pro") },
        { name: "红队质疑席", role: "reviewer", model: pickModel(models, 1, "claude-opus-4-6") },
        { name: "汇总官", role: "synthesizer", model: pickModel(models, 2, "gpt-5.4") },
      ],
    }),
  },
];

export function createDemoHiveRoom(): HiveRoom {
  const now = "2026-12-20T02:00:00.000Z";
  const roomId = "00000000-0000-4000-8000-000000000321";
  const sArch = "00000000-0000-4000-8000-000000000001";
  const sBuild = "00000000-0000-4000-8000-000000000002";
  const sRev = "00000000-0000-4000-8000-000000000003";
  const sSynth = "00000000-0000-4000-8000-000000000004";
  const roundId = "00000000-0000-4000-8000-000000000099";
  return {
    id: roomId,
    title: "Porta v3.2 发布前架构评审",
    mode: "council",
    status: "idle",
    createdAt: now,
    updatedAt: now,
    seats: [
      {
        id: sArch,
        name: "架构席",
        role: "architect",
        model: "gpt-5.4",
        persona: "聚焦模块边界、单向依赖契约与升级兼容性。",
        status: "done",
        ttftMs: 410,
        costUsd: 0.0042,
        lastSummary: "建议将双源更新器与广场流式解耦到独立窄桥，严守 preload 白名单不变。",
        updatedAt: now,
      },
      {
        id: sBuild,
        name: "工程席",
        role: "builder",
        model: "claude-opus-4-6",
        persona: "聚焦 Windows 落地细节、流式容错与测试覆盖。",
        status: "done",
        ttftMs: 520,
        costUsd: 0.0068,
        lastSummary: "下载流应先落盘 .part 临时文件再做 SHA-256 原子重命名，失败立即清理。",
        updatedAt: now,
      },
      {
        id: sRev,
        name: "对抗审查席",
        role: "reviewer",
        model: "gemini-3.1-pro",
        persona: "专注寻找重定向劫持、许可证污染与并发竞态漏洞。",
        status: "done",
        ttftMs: 380,
        costUsd: 0.0029,
        lastSummary: "必须逐跳校验 302 重定向域名白名单，且在 cancel/logout 后禁止任何迟到 SSE delta 泄漏。",
        updatedAt: now,
      },
      {
        id: sSynth,
        name: "汇总裁决席",
        role: "synthesizer",
        model: "gpt-5.4",
        persona: "综合各席位独立判断，输出共识、分歧与可执行清单。",
        status: "done",
        ttftMs: 460,
        costUsd: 0.0051,
        lastSummary: "三席一致通过安全基线：先跑通双源白名单校验与取消隔离，再开放 Hex Hive 分工板。",
        updatedAt: now,
      },
    ],
    messages: [
      {
        id: "m-demo-1",
        roomId,
        roundId,
        seatName: "统筹者（你）",
        kind: "user",
        content: "评估 Porta v3.2 桌面端发布前最关键的 3 项安全与体验闸门，各席位独立给出判断。",
        createdAt: now,
      },
      {
        id: "m-demo-2",
        roomId,
        roundId,
        seatId: sArch,
        seatName: "架构席",
        seatRole: "architect",
        kind: "seat_thought",
        model: "gpt-5.4",
        ttftMs: 410,
        costUsd: 0.0042,
        content:
          "1. 契约单向依赖不可破坏：所有新能力必须经 packages/contracts 定义后再接入 Core 与 Desktop。\n2. 左侧导航保持 5 项骨架不变，蜂巢协同作为对话顶栏第三模式切入，避免菜单膨胀。",
        createdAt: now,
      },
      {
        id: "m-demo-3",
        roomId,
        roundId,
        seatId: sBuild,
        seatName: "工程席",
        seatRole: "builder",
        kind: "seat_thought",
        model: "claude-opus-4-6",
        ttftMs: 520,
        costUsd: 0.0068,
        content:
          "1. 安装包下载采用流式边写边算 SHA-256，校验通过后再原子重命名。\n2. 兼容 Windows 重定向 Downloads 目录异常，提供 userData/downloads 安全回退。",
        createdAt: now,
      },
      {
        id: "m-demo-4",
        roomId,
        roundId,
        seatId: sRev,
        seatName: "对抗审查席",
        seatRole: "reviewer",
        kind: "seat_thought",
        model: "gemini-3.1-pro",
        ttftMs: 380,
        costUsd: 0.0029,
        content:
          "1. 任何 HTTPS 302 跳转必须逐跳检查白名单主机，防止经合法入口跳转至恶意源。\n2. 广场 SSE 流式仅经 window 事件分发，绝不新增第二个含 plaza/token 关键字的 bridge 方法。",
        createdAt: now,
      },
      {
        id: "m-demo-5",
        roomId,
        roundId,
        seatId: sSynth,
        seatName: "汇总裁决席",
        seatRole: "synthesizer",
        kind: "synthesis",
        model: "gpt-5.4",
        ttftMs: 460,
        costUsd: 0.0051,
        content:
          "【核心共识】三席一致主张以『零越权窄桥 + 流式原子校验 + 5 项清爽骨架』为 v3.2 发布底线。\n【关键关注】需通过真实 Electron 窗口 E2E 与 6-CLI 开关台测试验证非对称环境。\n【行动步骤】① 锁定双源 SHA-256 与广场 SSE 取消测试；② 上线 Hex Hive 双模式；③ 执行 L2 门禁封板。",
        createdAt: now,
      },
    ],
    tasks: [
      {
        id: "t-demo-1",
        roomId,
        title: "核验六角蜂巢盘 850px 窄屏与暗色/书页双主题对比度",
        detail: "确认 SVG 蜂巢节点、状态环与悬停检视卡在温润书页/现代云白/终端黑夜下均无裁切。",
        status: "done",
        assigneeSeatId: sArch,
        outputSummary: "已通过 3 套语义令牌映射校验，SVG 节点完全响应 --term-* 变量。",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "t-demo-2",
        roomId,
        title: "编写 HiveService 并发独立思考与汇总官单测",
        detail: "验证各席位互不可见当前轮输出、汇总官读取全部成功席位及 cancel 中止收敛。",
        status: "claimed",
        assigneeSeatId: sBuild,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "t-demo-3",
        roomId,
        title: "复核开源致谢与 MIT 洁净室边界声明",
        detail: "在开源致谢名录中清晰标注灵感启发来源及零 AGPL 源码拷贝声明。",
        status: "todo",
        assigneeSeatId: sRev,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}
