# 003 · 六分区桌面集成与端到端验收

集成树从工程 b8faeb9 创建，独立合入界面 1543841。两源工作树与 main 保留。根锁文件管理六包，Vite 输出和缓存按工作树隔离。桌面从构建目录加载 Web 的相对资源，正式入口缺失时明确报错。

## 宿主与契约

可信文件页面的主 frame 可以调用 status、saveCredential、createSession、turn、run、cancel、sessions、sessionTree、sessionDetail、forkSession、listQueue、enqueue、queueAction、getApproval、decideApproval、gitHistory、gitCommit 和 subscribeRunEvents。仅这些固定业务操作进入 preload，每个 IPC 校验发件窗口、主 frame、页面 URL 和参数。Core 启动令牌及 DPAPI 读取能力归主进程。status 提供授权工作区供用户选择，桌面桥优先于历史浏览器设置。新增会话的结果为 SessionSummary，随后读取详情。审批决定返回 ApprovalRequest。

订阅有独立句柄，主进程传递订阅起始序号、事件、正常结束或异常断流。重连先建订阅、按快照序号丢弃重复帧。退订、页面刷新、窗口销毁与宿主退出都释放流，停止 Run 只能显式 cancel。

## 验收

用真实 Windows Electron 正式入口、受控本地 HTTP 模拟上游、独立 SQLite 和 F 盘临时 Git 仓。通过六分区页面操作，检查凭据跨重启、无明文读取、流式首帧及重订、Fork、Send Now、停止挂起后新发与恢复、文件和命令审批幂等、前像哈希冲突、只读 Git 分页与详情。缺少 hunk 时明确显示。禁止用演示数据或旧壳代替。按本次进程身份核对退出。

根 build、typecheck、test 及 L2 均需成功，保留原 33 例与新增端到端证据。每个业务源码文件上限 500 行。记录剩余验收边界、main 合流和 AOCI 更新建议，实际合入与索引写入由用户另行决定。
