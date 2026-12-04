# 021：本地混合检索项目知识库（Local Hybrid RAG Vault）

## 1. 目标与边界

在 `扩展与记忆` 分区新增「项目知识库」主从双栏工作台，并在对话输入舱提供按需开启的「知识库检索」增强开关，打通纯本地可溯源分块索引与跨仓硬隔离检索：

1. **双模分块索引引擎（SQLite FTS5 BM25 + 可选 Embedding 余弦重排）**：
   - 仅扫描当前授权工作区内显式登记的相对目录（如 `docs`、`specs`），自动跳过 `.git`、`node_modules`、`.aoci`、`.env*`、符号链接与二进制文件；
   - 按标题层级与语义段落切分代码块与文稿块，精确记录 1-based `startLine–endLine` 与源文件 `sha256`，落库与外发向量化前统一经 `redactSecrets` 脱敏；
   - 基于 `(workspaceId, relativePath, sha256, embedSignature)` 实施增量同步：未变更文件 **0 重复切块、0 重复 Embedding 请求**；
   - 未配置 Embedding 渠道或向量端点不可用时，零报错自动退化为高精度本地 FTS5 BM25 检索。
2. **严格工作区硬隔离与对话按需引用证言**：
   - 复用 `MemoryService.boundContext` 隔离判定：客户隔离工作区（`clientProjectIsolated: true`）的知识库分块与检索严格锁定在本仓边界内，与个人仓及其他工作区零串仓；
   - 对话回合开启 `useKnowledgeVault` 后自动注入 Top-K 命中片段，并在助手消息底部折叠展示可点击的 `relativePath:startLine–endLine` 来源证言，点击直达右侧共享文件面板对应行。
