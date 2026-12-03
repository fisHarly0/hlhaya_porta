# 015 结束后的接续单

2026-12-04。按用户要求，收完 015 暂停。下次从 **016 对话工作台** 开始。016–024 尚未立项或实现，2.0.0 安装包尚未生成。全程只使用本地 Git。

## 接班时先查什么

1. 主仓在 `D:\AAA PROJECT\hlhaya_porta`。读 `AGENTS.md`、`docs/roles/engineering.md`、`docs/handoff.md` 与 `docs/verification.md` 的顶部记录。完整任务书在 `F:\Codex\work\hlhaya_porta\013-024-跨日旗舰2.0全景总任务书.md`。
2. 在主仓执行下列只读核对。暂停基线是 015 业务提交之后的**独立索引提交**。业务和索引各有一笔；暂停后若主线又有新提交，先读增量再选基点。

```powershell
$repo = 'D:\AAA PROJECT\hlhaya_porta'
git -C $repo status --short --branch
git -C $repo log -4 --oneline
git -C $repo worktree list
& 'E:\dev\tools\aoci-code\0.2.0-rc2\aoci.exe' --repo $repo status
```

3. 核对主仓干净、AOCI 卷布局为 volumes-v1，missing、stale、unbaselined、orphan 均为 0。015 的工程树在 `F:\hlhaya_porta-worktrees\feat-phase4-porta-mcp-server`，用于回看当时实现。恢复后从已核对的 main 新开 `feat/phase4-chat-workbench-pro`，目标目录 `F:\hlhaya_porta-worktrees\feat-phase4-chat-workbench-pro`。第一份新规格为 016，本轮没有创建该工作树。

## 已有交付

| 阶段 | 内容 | 业务提交 | 独立索引 | 全仓测试 |
| --- | --- | --- | --- | --- |
| Stage 0 | #06 品牌、昼夜主题及六区基线 | c528ddb | d85dbc3 | 203/203 |
| 013 | 本机引擎、私有渠道与四维自检 | c183632 | 32e2c3d | 215/215 |
| 014 | 六客户端、无损配置迁移与三级日预算 | 1ae0562 | 7b457dd | 234/234 |
| 015 | Porta stdio MCP 服务与五客户端挂载 | 以本文件所在业务提交为准 | 紧随业务提交的索引提交 | 247/247 |

015 使用官方 SDK 1.32.0。无工作区开放 3 个工具，绑定已授权根后开放 10 个。配置片段分别覆盖 Antigravity、Claude Desktop、Codex CLI、Cursor 和 OpenCode。管理令牌、内部绑定 ID、原始历史提示及其他工作区数据均不进入对外结果。命名快照先预览，确认绑定同一服务进程并复核文件前像；客户仓记忆的隔离在 Core 执行。[五种客户端配置](mcp-clients.md) · [015 规格](specs/015-porta-mcp-server.md) · [验证记录](verification.md)

## 016 从哪里接

- 生命周期、回收站与全文搜索从 `packages/core/src/store.ts`、`schema.ts`、`workflow-store.ts` 入手。已有 deleted_at、会话谱系、活动回合及审批表。建议把搜索与生命周期放入独立模块。验证旧库回填、中文短词和代码标识符，以及软删后搜索不可见、恢复可定位、活动或待审批会话禁止彻删。清除聊天正文时保留必要的已结算费用与文件操作审计。
- 压缩沿用 compactions、CompactionRecord 和原消息序号。原生推理当前在 `packages/core/src/tool-loop.ts` 取得全部已提交消息。验收应检查模拟上游实际收到的摘要和尾部回合、摘要哈希与覆盖序号。旧消息仍须可阅读、可分叉。官方引擎另有自己的线程绑定，验证它在压缩后怎样重建上下文。
- 界面从 `SessionGraphPane.tsx`、`MessageStream.tsx` 和 `useChatWorkspace.ts` 接入更多菜单、搜索定位和同源分叉双栏。已有消息锚点可复用。桌面窄桥在独立模块增加具名方法。最终由正式窗口实点，记录两个分支共同边界、回合耗时和已知或未知用量。

## 此后阶段

| 阶段 | 主交付 |
| --- | --- |
| 017 | 文件、符号、Git 引用，原子多文件审批与节点撤回 |
| 018 | 已登记检查的实时输出、取消、错误位置与送回对话 |
| 019 | 四协议图像与文档输入、隔离的 Artifact 预览 |
| 020 | 图片蒙版、双镜头故事板及素材对比 |
| 021 | 工作区隔离的 FTS5 与可选向量检索、增量索引 |
| 022 | 分阶段原生协作与双模型回归评测 |
| 023 | 托盘、速问窗口、默认关闭的出站远程审批桥 |
| 024 | 大数据量与键盘验收、2.0.0 打包、安装卸载与完整报告 |

## 运行约束与已知坑

- 每阶段跑根 build、typecheck、test、正式 Windows 窗口、源码 500 行上限、impeccable 和 L2；快进本地 main 后通过绑定 CLI 维护 AOCI 并独立提交。用户已授权索引提交包含根目录 aoci.code.txt，须核对 verify、check 和四类漂移。测试只用隔离用户与本地回环。构建在 `F:\dev\build\hlhaya_porta`，缓存、日志与 pnpm store 在 `F:\dev\cache\hlhaya_porta`。
- 保持 Windows 测试用户的标准 AppData 子目录和专用 ACL。PowerShell 的模块分析缓存曾因非标准布局写在工作树。引擎退出应核验已创建的子进程实例；旧数字 PID 可能已被系统复用。双工作树夹具不重发遗失回执的写请求。相关反例已保留在测试包中。
- 07:15 左右实测 F 盘约余 1.89 GiB。按现有 #06 实包，便携目录约 500 MiB，安装器约 157 MiB，独立安装、临时解压和三个冷启动用户另外占用空间。024 前按当时实际载荷重算。旧 1.0 发布目录和候选包的摘要不同，不能据名称当作重复文件清理。
