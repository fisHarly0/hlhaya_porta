# 验证记录（Verification Log）

本文件记录每个可验收版本的真实入口验证、环境、命令、结果与未验证项；严禁把“未执行”写成“已通过”。

## v0.1.0（2026-12-03 · 仓库初始化与接单标准化基线）

- **环境**：Windows · Node `v24.22.1` · pnpm · Git `2.49.0.windows.1` · AOCI `0.2.0-rc2`
- **已验证**：
  - `preflight.ps1 -Path "D:\AAA PROJECT\hlhaya_porta"`：确认 Git 根、`main` 分支、清单入口与 AOCI 基线（29 文件）。
  - `aoci init --locale zh-CN --scope-profile production` 与 `aoci scan`：生成 `.aoci/`、`aoci.txt`、`aoci.meta.txt`、`aoci.code.txt`、`.gitattributes` 并建立 29 文件基线。
  - `repo-release-check.ps1 -Path "D:\AAA PROJECT\hlhaya_porta" -Level L2 -FailOnFail`：通过（`PASS=9, WARN=0, FAIL=0`）。
- **未验证 / 待完成**：
  - AOCI 语义索引条目（当前 `authoring_required`，missing 26）：待首次完整 AOCI Guide / Maintain 批次填充，或在 Phase 1 核心代码落稳后一并写入。
  - `pnpm typecheck`、`pnpm test`、`pnpm build`：当前仅完成契约与骨架，尚未安装依赖与写入工程实现，将在 `001` 任务单验收时补齐真实命令输出。
  - 真实中转站联调与桌面端实机启动：待 Phase 1 工程实现与 `apps/web` / `apps/desktop` 落地后实测。
