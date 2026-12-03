# 011 · 本地 CLI 与只读定时巡检

从本机当前 SID 专属的 runtime.json 发现守护进程，核验文件身份、所有者、ACL、进程存活及回环端口。porta 支持 status、sessions、ask --session、team list、aoci、quota、cli-switch 和 profile use。ask 仅在显式调用时派发一次。在终端显示配置键级 Diff 后确认；脚本调用可以显式 --yes 或使用预览号 --apply。CLI 输出不含管理令牌或网关令牌。

规则绑定到会话及真实工作区，持久化至 SQLite。运行间隔至少 15 分钟，连续失败三次即暂停，重启重新加载。Git 脏树检查使用 `--no-optional-locks`；AOCI 只读核对漂移；渠道连通性仅发送无凭据 HEAD，配额读取已经观测的窗口。后台产生的修改建议只进入待人工处理的提案队列；托盘显示待办。

验收包含 SID 握手拒绝、显式发问、CLI 预览与应用、任意路由拒绝、客户工作区隔离、规则幂等、失败暂停、重启定时触发与本次 PID 回收。在正式 Windows 六分区窗口操作巡检并检查真实数据库与零计费计数。
