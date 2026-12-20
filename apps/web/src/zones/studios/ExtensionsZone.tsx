import { useState } from "react";
import type { CapabilityDescriptor, MemoryItem } from "@hlhaya-porta/contracts";
import { Button, Icon, SectionHeader, Tag, type TagTone } from "../../ui";
import { useFilePanel } from "../../shared/file-panel";
import {
  INITIAL_CAPABILITIES,
  INITIAL_COMPACTIONS,
  INITIAL_MEMORIES,
} from "./fixtures";
import "./studios.css";

type ExtensionTab = "workspace-dock" | "capabilities" | "memory";

function riskTone(risk: CapabilityDescriptor["riskLevel"]): TagTone {
  if (risk === "read") return "ok";
  if (risk === "write-proposal") return "info";
  if (risk === "exec-approval") return "warn";
  return "danger";
}

export function ExtensionsZone() {
  const panel = useFilePanel();
  const [subTab, setSubTab] = useState<ExtensionTab>("workspace-dock");
  const [caps, setCaps] = useState<CapabilityDescriptor[]>(INITIAL_CAPABILITIES);
  const [clientIsolated, setClientIsolated] = useState(true);
  const [loadGlobalPrefs, setLoadGlobalPrefs] = useState(true);
  const [memories, setMemories] = useState<MemoryItem[]>(INITIAL_MEMORIES);

  const toggleCapEnabled = (id: string) => {
    setCaps((prev) =>
      prev.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c)),
    );
  };

  const toggleLoadingMode = (id: string) => {
    setCaps((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, loadingMode: c.loadingMode === "eager" ? "deferred" : "eager" }
          : c,
      ),
    );
  };

  const cycleMemoryStatus = (id: string) => {
    const order: MemoryItem["status"][] = ["active", "stale", "revoked"];
    setMemories((prev) =>
      prev.map((m) =>
        m.id === id
          ? { ...m, status: order[(order.indexOf(m.status) + 1) % order.length] }
          : m,
      ),
    );
  };

  const visibleMemories = memories.filter(
    (m) => !(clientIsolated && m.scope === "global-user"),
  );

  return (
    <div className="zone-extensions-hub">
      <header className="ext-subnav" role="tablist" aria-label="工作区、能力与记忆视图切换">
        <div className="studio-row">
          <Button
            size="sm"
            role="tab"
            aria-selected={subTab === "workspace-dock"}
            variant={subTab === "workspace-dock" ? "primary" : "default"}
            onClick={() => setSubTab("workspace-dock")}
          >
            <Icon name="file" size={13} />
            共享工作区面板 (Code-Codex 融合)
          </Button>
          <Button
            size="sm"
            role="tab"
            aria-selected={subTab === "capabilities"}
            variant={subTab === "capabilities" ? "primary" : "default"}
            onClick={() => setSubTab("capabilities")}
          >
            <Icon name="sliders" size={13} />
            指令、Skills 与工具懒加载
          </Button>
          <Button
            size="sm"
            role="tab"
            aria-selected={subTab === "memory"}
            variant={subTab === "memory" ? "primary" : "default"}
            onClick={() => setSubTab("memory")}
          >
            <Icon name="layers" size={13} />
            三层记忆与接单隔离锁
          </Button>
        </div>
        <span className="studio-dim mono">
          {subTab === "workspace-dock" &&
            "多工作树标签/草稿隔离 · BOM/CRLF 保持 · 手改与提案冲突并排保留"}
          {subTab === "capabilities" &&
            "静态系统前缀锚定 · deferred 工具按需展开防 MCP Token 税"}
          {subTab === "memory" &&
            "client-isolated 编译期与运行期双锁阻断个人偏好串入客户仓"}
        </span>
      </header>

      {subTab === "workspace-dock" && (
        <div className="ext-dock-host">
          {panel.available ? (
            <div className="ext-dock-empty-card">
              <h3>共享工作区文件与验证台已就绪</h3>
              <p>可在受控授权目录内浏览源码、编辑草稿、查看内联 AI Diff 并运行受控流式终端。</p>
              <div>
                <Button variant="primary" onClick={() => panel.show(panel.binding?.path)}>
                  打开共享文件面板
                </Button>
              </div>
            </div>
          ) : (
            <div className="ext-dock-empty-card">
              <h3>当前处于本地预览态</h3>
              <p>连接桌面宿主窄桥或本地 Core Daemon 并授权工作区目录后，即可开启 CodeMirror 6 源码编辑、内联 Diff 审批与交互式验证台。</p>
            </div>
          )}
        </div>
      )}

      {subTab === "capabilities" && (
        <div className="zone-studio">
          <aside className="studio-form-pane" aria-label="生效项目指令与长会话压缩锚点">
            <SectionHeader title="当前生效指令链 (AGENTS.md)" />
            <div className="studio-slot-box">
              <div>
                <strong>1. 仓库级 AGENTS.md</strong> · <code>D:\AAA PROJECT\hlhaya_porta\AGENTS.md</code>
              </div>
              <div className="studio-dim">
                双角色权责边界、单文件 ≤ 500 行、禁止拼 URL Token、所有写入必验前像哈希。
              </div>
            </div>

            <SectionHeader title="长上下文压缩不变量锚点" />
            {INITIAL_COMPACTIONS.map((cmp) => (
              <div key={cmp.id} className="studio-slot-box">
                <div className="studio-row">
                  <Tag tone="ok">已省 ~{cmp.savedTokensEstimate} tokens</Tag>
                  <span className="mono studio-dim">截至 #{cmp.compactedUpToMessageId}</span>
                </div>
                <p className="studio-compact-copy">{cmp.summaryMarkdown}</p>
              </div>
            ))}
          </aside>

          <section className="studio-content-pane">
            <SectionHeader title="工具与 Skills 注册表（支持启停与懒加载模式切换）" />
            <div className="studio-table-wrap">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>能力标识与单行摘要</th>
                    <th>来源</th>
                    <th>装载模式</th>
                    <th>权限风险分级</th>
                    <th>控制</th>
                  </tr>
                </thead>
                <tbody>
                  {caps.map((cap) => (
                    <tr key={cap.id} className={!cap.enabled ? "studio-row-muted" : ""}>
                      <td>
                        <div className="mono">{cap.name}</div>
                        <div className="studio-dim">{cap.oneLineSummary}</div>
                      </td>
                      <td className="mono">{cap.source}</td>
                      <td>
                        <Tag tone={cap.loadingMode === "eager" ? "ok" : "info"}>
                          {cap.loadingMode === "eager" ? "eager 常驻" : "deferred 按需"}
                        </Tag>
                      </td>
                      <td>
                        <Tag tone={riskTone(cap.riskLevel)}>{cap.riskLevel}</Tag>
                      </td>
                      <td>
                        <div className="studio-row">
                          <Button size="sm" onClick={() => toggleLoadingMode(cap.id)}>
                            切换装载
                          </Button>
                          <Button
                            size="sm"
                            variant={cap.enabled ? "default" : "primary"}
                            onClick={() => toggleCapEnabled(cap.id)}
                          >
                            {cap.enabled ? "停用" : "启用"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === "memory" && (
        <div className="zone-studio">
          <aside className="studio-form-pane" aria-label="记忆装配隔离策略">
            <SectionHeader title="WorkspaceMemoryPolicy 隔离锁" />
            <label className="studio-row">
              <input
                type="checkbox"
                checked={clientIsolated}
                onChange={(e) => setClientIsolated(e.target.checked)}
              />
              <span>开启客户交付仓隔离模式 (client-isolated)</span>
            </label>

            <label className="studio-row">
              <input
                type="checkbox"
                disabled={clientIsolated}
                checked={clientIsolated ? false : loadGlobalPrefs}
                onChange={(e) => setLoadGlobalPrefs(e.target.checked)}
              />
              <span>注入个人全局偏好 (global-user / USER.md)</span>
            </label>

            <div className="studio-slot-box">
              {clientIsolated
                ? "当前为 client-isolated 模式：已物理阻断 global-user 个人偏好注入，仅装配当前仓库绑定了分支与 commit 的项目约束记忆。"
                : "当前为 personal 自用项目模式：允许联合装配个人全局偏好与项目仓库记忆。"}
            </div>
          </aside>

          <section className="studio-content-pane">
            <SectionHeader
              title="当前装配生效的记忆条目（含来源分支与状态流转）"
              actions={<Tag tone="info">生效中 {visibleMemories.length} 条</Tag>}
            />
            <div className="studio-table-wrap">
              <table className="studio-table">
                <thead>
                  <tr>
                    <th>作用域 / 类别</th>
                    <th>记忆正文与仓库锚点</th>
                    <th>状态</th>
                    <th>治理动作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleMemories.map((mem) => (
                    <tr key={mem.id}>
                      <td>
                        <Tag tone={mem.scope === "repo" ? "info" : "neutral"}>{mem.scope}</Tag>{" "}
                        <span className="mono">{mem.category}</span>
                      </td>
                      <td>
                        <div>{mem.content}</div>
                        {mem.commitSha && (
                          <div className="studio-dim mono">
                            {mem.branch}@{mem.commitSha}
                          </div>
                        )}
                      </td>
                      <td>
                        <Tag
                          tone={
                            mem.status === "active"
                              ? "ok"
                              : mem.status === "stale"
                                ? "warn"
                                : "danger"
                          }
                        >
                          {mem.status}
                        </Tag>
                      </td>
                      <td>
                        <Button size="sm" onClick={() => cycleMemoryStatus(mem.id)}>
                          流转状态
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
