import { useState } from "react";
import { Button, Icon, Tag, type TagTone } from "../ui";
import "./acknowledgments.css";

type CreditCategory = "core" | "gateway" | "workbench" | "creative";

interface CreditEntry {
  id: string;
  name: string;
  author: string;
  license: string;
  relation: "自有移植" | "模块移植" | "开放协议兼容" | "思路与设计启发";
  relationTone: TagTone;
  category: CreditCategory;
  essence: string;
  discarded: string;
}

const CREDIT_ITEMS: CreditEntry[] = [
  {
    id: "gitviz-law",
    name: "gitviz & local-agent-workbench",
    author: "Harly（自有前置项目）",
    license: "MIT",
    relation: "自有移植",
    relationTone: "ok",
    category: "core",
    essence: "存档式提交 DAG 投影布局、Windows 逐段路径真身核验、前像 SHA-256 审批门与 DPAPI 凭据隔离。",
    discarded: "剥离旧单包主进程强耦合脚本，按多包六分区契约与 500 行文件上限重组。",
  },
  {
    id: "code-codex",
    name: "Rice-dog/code-codex",
    author: "Code-Codex Contributors",
    license: "MIT",
    relation: "模块移植",
    relationTone: "ok",
    category: "workbench",
    essence: "右侧共享工作区文件树过滤、多页签草稿驻留、行级选区引用与预览编辑状态机。",
    discarded: "不搬运独立全量 IDE 外壳，聚焦为对话旁按需呼出的轻量辅助舱。",
  },
  {
    id: "magpie",
    name: "yetone/magpie",
    author: "yetone",
    license: "MIT",
    relation: "模块移植",
    relationTone: "ok",
    category: "gateway",
    essence: "供应商预设建模、前缀缓存会话亲和、四类冷却退避，以及本机多 CLI 配置文件非破坏性局部改写与备份恢复。",
    discarded: "仅保留合规官方与自建网关通道，不引入非授权逆向网页抓取接口。",
  },
  {
    id: "cc-switch",
    name: "cc-switch",
    author: "farion1231 & Contributors",
    license: "MIT",
    relation: "模块移植",
    relationTone: "ok",
    category: "gateway",
    essence: "首字前故障转移、半开熔断名额归还、<think> 内联思考拆包、跨站密文剥离与外部 CLI 会话解析。",
    discarded: "解除对本地浏览器 Origin 的一刀切拦截，改为严格白名单 + 预检兼容桌面与 Web 双端。",
  },
  {
    id: "cccodroid",
    name: "cccodroid",
    author: "cccodroid Authors",
    license: "Apache-2.0",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "workbench",
    essence: "同会话串行回合锁、客户端幂等提交号、生成中途排队插话（Send Now / Held）与确定性分叉体验。",
    discarded: "不依赖特定 CLI 进程 stdin 强注入，改为在模型调用边界与本仓快照账本上实现通用协议级回溯。",
  },
  {
    id: "hermes-claude-mem",
    name: "hermes-agent & claude-mem",
    author: "Nous Research / claude-mem",
    license: "MIT",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "workbench",
    essence: "显式分层记忆（用户偏好 / 项目笔记 / 跨会话摘要）与可纠错、客户仓严格物理隔离的记忆治理思路。",
    discarded: "不捆绑常驻重型 Python 运行时，使用 Node 内置 SQLite FTS5 原生落地。",
  },
  {
    id: "cherry-anything",
    name: "Cherry Studio & AnythingLLM",
    author: "CherryHQ / Mintplex Labs",
    license: "Apache-2.0 / MIT",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "workbench",
    essence: "工作区级本地知识库（RAG）一键挂载、多模型对比评测、快捷小窗（Quick Ask）与 MCP 工具状态可视化。",
    discarded: "摒弃层层嵌套的繁琐配置页与重型捆绑依赖，保持单屏极简呼吸感与零外发隐私边界。",
  },
  {
    id: "newapi-sub2api",
    name: "One-API / New-API / Sub2API",
    author: "songquanpeng / Calcium-Ion 等",
    license: "MIT",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "gateway",
    essence: "逐尝试请求遥测流水、缓存命中 Token 明细计价与多维度日/月预算软硬熔断视图。",
    discarded: "不引入多租户后台管理、发卡计费商城等重型服务端包袱，专为个人与小团队本机工作台裁剪。",
  },
  {
    id: "dsh-go-hive",
    name: "ccch1mneyyy/dsh-Go（蜂巢协同交互启发）",
    author: "ccch1mneyyy",
    license: "AGPL-3.0（严守零源码与零资源拷贝）",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "workbench",
    essence: "多 Agent 蜂巢视觉隐喻、平行独立思考后汇总防从众（Anti-Groupthink）机制与共享任务板认领协同理念。",
    discarded: "严守 MIT 洁净室开发边界（零拷贝任何 Go/前端/图形源码），完全基于 Porta 自有 RelayGateway、SQLite 账本与 HEX_GATE 几何体系原创重构。",
  },
  {
    id: "sillytavern",
    name: "SillyTavern 开放卡片与世界书规范",
    author: "SillyTavern Community",
    license: "开放格式兼容（零源码拷贝）",
    relation: "开放协议兼容",
    relationTone: "warn",
    category: "creative",
    essence: "原生兼容 Character Card V2/V3 (.png tEXt / .json)、World Info 关键词触发世界书、多开场白与预设槽位顺序组装。",
    discarded: "严守 MIT 许可证洁净（零拷贝上游 AGPL 代码），摒弃数百项堆叠开关的旧式面板，且绝不内置越狱破甲词。",
  },
  {
    id: "mcp-vercel-sdk",
    name: "ModelContextProtocol & Vercel AI SDK",
    author: "Anthropic / Vercel",
    license: "MIT / Apache-2.0",
    relation: "开放协议兼容",
    relationTone: "ok",
    category: "core",
    essence: "标准化 MCP stdio/HTTP 工具总线握手与四协议流式多模态事件编解码底座。",
    discarded: "关闭底层 SDK 隐式自动重试（maxRetries=0），防止与外层网关故障转移叠加放大计费。",
  },
  {
    id: "impeccable-retro",
    name: "Impeccable & cool-retro-term",
    author: "pbakaus / Swordfish90",
    license: "MIT / GPL（仅视觉致敬）",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "creative",
    essence: "Impeccable 反模板化极简设计纪律（温润书页/现代云白无框层次），以及手动「终端黑夜」模式的柔和磷光质感致敬。",
    discarded: "日常默认跟随系统温润护眼，不把高眩光扫描线强加于日常阅读，终端黑夜仅在用户手动开启时激活。",
  },
  {
    id: "open-design-video",
    name: "nexu-io/open-design",
    author: "Open Design Contributors",
    license: "Apache-2.0",
    relation: "模块移植",
    relationTone: "ok",
    category: "creative",
    essence: "视频模型家族（Seedance / Wan / Veo / Kling / Sora）分辨率、时长与尺寸合法枚举自动吸附纯函数，根除 400 参数报错。",
    discarded: "不捆绑外部重型守护进程，直接内聚为本仓媒体准备层的纯函数并写入配方审计备注。",
  },
  {
    id: "gpt-image-comfy",
    name: "gpt_image_playground & comfystudio",
    author: "CookSleep / joaofernandes",
    license: "MIT / ComfyUI 公开协议",
    relation: "模块移植",
    relationTone: "ok",
    category: "creative",
    essence: "@图N 内联缩略提及、涂鸦箭头与百分比批注钉、声明式点路径生图映射、ComfyUI PNG 反解预检及 8 字节实时潜空间预览。",
    discarded: "零拷贝上游 GPL 代码；预览帧仅走限速内存 SSE 绝不污染磁盘，涂鸦衍生图全部绑定 CAS 父子血缘。",
  },
  {
    id: "infinite-canvas-workbench",
    name: "basketikun/infinite-canvas",
    author: "basketikun",
    license: "MIT",
    relation: "模块移植",
    relationTone: "ok",
    category: "creative",
    essence: "统一创作工坊（快创画廊 / 无限画布 / 分镜时间线）渐进式披露、媒体等比尺寸计算与空间编排架构。",
    discarded: "摒弃分散前端黑盒状态，统一沉淀至 Core SQLite 与 StudioCas 内容寻址资产库。",
  },
  {
    id: "canvas-drag-pixel-inspire",
    name: "Canvas-Chat, FreeCanvas, InvokeAI & FrameRonin",
    author: "Canvas-Chat / FreeCanvas / InvokeAI / FrameRonin",
    license: "MIT / Apache-2.0 / 净室交互启发",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "creative",
    essence: "跨区实体 380ms 弹簧拖放、系统原生文件拖出、画布连线松手径向派生节点、四角连通域抠图与宫格切图。",
    discarded: "零外部源码拷贝，纯 TypeScript 与 HTML5 Canvas/SVG 独立净室实现并执行 lstat + realpath 沙盒核验。",
  },
  {
    id: "ffmpeg-minidrama-opencut",
    name: "FFmpeg Project, LocalMiniDrama, OpenCut & Pixelle-Video",
    author: "FFmpeg Team / LocalMiniDrama / OpenCut / Pixelle-Video",
    license: "LGPL-2.1+ / MIT / Apache-2.0",
    relation: "思路与设计启发",
    relationTone: "ok",
    category: "creative",
    essence: "内置 LGPL-2.1+ FFmpeg 离线合片、-sseof 尾帧提取续接下一镜、@角色 多图参考编译、配音字幕合成与极简三轨漫剧时间线。",
    discarded: "严禁启用 GPL/nonfree 编译标志，全程通过独立子进程数组参数调用，不做几十轨臃肿剪辑台。",
  },
  {
    id: "opendesign-hyperframes",
    name: "open-design & HyperFrames",
    author: "nexu-io / HeyGen",
    license: "Apache-2.0",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "creative",
    essence: "工作区 DESIGN.md 品牌令牌自动注入、Tweaks 零 Token 滑杆微调固化与确定性逐帧寻位合成 MP4-as-chip 动效芯片。",
    discarded: "严禁使用非自由商业视频渲染引擎或 allow-same-origin 同源沙盒，离屏渲染分区强制拦截全部外部网络请求。",
  },
  {
    id: "arena-cache-savings-v3",
    name: "cherry-studio, sub2api-cost-console & CodexBar",
    author: "CherryHQ / Sub2API / CodexBar Contributors",
    license: "Apache-2.0 / MIT",
    relation: "思路与设计启发",
    relationTone: "info",
    category: "gateway",
    essence: "一问多模同屏竞速择优采纳主线回复（平行候选折叠归档可分叉），以及 90 天 Prompt 缓存命中省钱热力看板。",
    discarded: "摒弃重型多栏嵌套边框与外发遥测，直接复用本地会话谱系树与 SQLite 账本纯函数计算。",
  },
  {
    id: "codemirror-6",
    name: "CodeMirror 6",
    author: "Marijn Haverbeke & Contributors",
    license: "MIT",
    relation: "模块移植",
    relationTone: "ok",
    category: "core",
    essence: "纯前端轻量可扩展代码编辑器，为工作区面板提供增量语法高亮、代码折叠、括号匹配、多光标与 Ctrl+F/H 查找替换。",
    discarded: "各语言包全部按扩展名动态懒加载（不拖慢首屏聊天启动），配色全量绑定 Porta 日夜与终端主题变量。",
  },
];

const TABS: Array<{ id: "all" | CreditCategory; label: string }> = [
  { id: "all", label: "全部致谢" },
  { id: "core", label: "核心底座" },
  { id: "gateway", label: "中转与多端" },
  { id: "workbench", label: "对话与记忆" },
  { id: "creative", label: "故事与视觉" },
];

interface AcknowledgmentsModalProps {
  open: boolean;
  onClose: () => void;
}

export function AcknowledgmentsModal({ open, onClose }: AcknowledgmentsModalProps) {
  const [tab, setTab] = useState<"all" | CreditCategory>("all");
  if (!open) return null;

  const visible = tab === "all" ? CREDIT_ITEMS : CREDIT_ITEMS.filter((i) => i.category === tab);

  return (
    <div
      className="ack-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="开源致谢与灵感来源名录"
      onClick={onClose}
    >
      <div className="ack-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="ack-head">
          <div>
            <h2 className="ack-title">开源致谢与设计灵感名录</h2>
            <p className="ack-subtitle">
              取成熟开源之精华、去繁冗耦合之糟粕——谨向所有上游开源作者、开放协议制定者与灵感先行者致谢
            </p>
          </div>
          <Button size="sm" variant="quiet" onClick={onClose}>
            <Icon name="close" size={13} />
            关闭
          </Button>
        </header>

        <div className="ack-tabs" role="tablist" aria-label="致谢分类">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`ack-tab ${tab === t.id ? "is-active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="ack-list">
          {visible.map((item) => (
            <article key={item.id} className="ack-card">
              <div className="ack-card-head">
                <span className="ack-card-name">{item.name}</span>
                <div className="ack-card-badges">
                  <Tag tone={item.relationTone}>{item.relation}</Tag>
                  <Tag tone="neutral">{item.license}</Tag>
                </div>
              </div>
              <p className="ack-card-muted">作者 / 社区：{item.author}</p>
              <p className="ack-card-row">
                <strong>取其精华：</strong>
                {item.essence}
              </p>
              <p className="ack-card-muted">
                <strong>去其糟粕：</strong>
                {item.discarded}
              </p>
            </article>
          ))}
        </div>

        <footer className="ack-foot">
          <span>完整许可证全文与文件级归属见仓库根目录 THIRD_PARTY_NOTICES.md 与 docs/ACKNOWLEDGMENTS.md</span>
          <span>遵循 MIT 许可证洁净红线</span>
        </footer>
      </div>
    </div>
  );
}
