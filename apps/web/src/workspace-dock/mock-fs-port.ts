import type {
  WorkspaceDescriptor,
  WorkspaceEntry,
  WorkspaceFileDocument,
  WorkspaceFsPort,
  WorkspaceListResult,
  WorkspaceSaveOutcome,
  WorkspaceSaveRequest,
  WorkspaceSearchHit,
} from "./contracts";
import {
  MAX_EDITABLE_BYTES,
  computeBytesSha256Hex,
  detectRawTextPolicy,
  serializeNormalizedText,
} from "./tab-draft-store";
import { basename, parentPath } from "./tree-model";

interface SeedRawFile {
  relativePath: string;
  rawContent: string;
  previewKind?: WorkspaceFileDocument["previewKind"];
  imageSvgDataUrl?: string;
  readonlyReason?: string;
  pendingProposal?: WorkspaceFileDocument["pendingProposal"];
}

const WORKSPACES: WorkspaceDescriptor[] = [
  {
    workspaceId: "wt-main",
    label: "主仓 · main",
    rootPath: "D:\\AAA PROJECT\\hlhaya_porta",
    branch: "main",
    isWorktree: false,
  },
  {
    workspaceId: "wt-web",
    label: "界面工作树 · feat/phase1-web-ui",
    rootPath: "F:\\hlhaya_porta-worktrees\\feat-phase1-web-ui",
    branch: "feat/phase1-web-ui",
    isWorktree: true,
  },
];

const ARCHITECTURE_DIAGRAM_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="160" viewBox="0 0 520 160"><rect width="520" height="160" fill="#050b08" stroke="#00ff9c"/><rect x="20" y="45" width="130" height="70" fill="#091510" stroke="#00ff9c"/><text x="36" y="84" fill="#00ff9c" font-family="monospace" font-size="13">apps/web UI</text><rect x="195" y="45" width="130" height="70" fill="#091510" stroke="#00ff9c"/><text x="210" y="84" fill="#00ff9c" font-family="monospace" font-size="13">Core + SQLite</text><rect x="370" y="45" width="130" height="70" fill="#091510" stroke="#00ff9c"/><text x="382" y="84" fill="#00ff9c" font-family="monospace" font-size="13">Relay Gateway</text><path d="M150 80H195M325 80H370" stroke="#00ff9c" stroke-width="2"/></svg>`,
  );

const SEED_FILES_BY_WORKSPACE: Record<string, SeedRawFile[]> = {
  "wt-main": [
    {
      relativePath: "AGENTS.md",
      rawContent: [
        "# hlhaya_porta 协作总纲 (main 基线)",
        "",
        "- 架构与工程主负责人：Astra (Codex)",
        "- 产品体验与界面负责人：当前模型",
        "- 单源码文件硬上限：500 行",
        "- 所有磁盘写操作必须复核前像 SHA-256，禁止盲写覆盖。",
      ].join("\r\n"),
      previewKind: "markdown",
    },
    {
      relativePath: "apps/web/src/App.tsx",
      rawContent: [
        'import { useState } from "react";',
        "",
        "// [main 主仓版本] 尚未合入 003 桌面窄桥扩展前的主线入口",
        "export function App() {",
        '  const [activeZone] = useState("chat");',
        "  return <div data-workspace=\"wt-main\">Porta Main Shell ({activeZone})</div>;",
        "}",
      ].join("\r\n"),
    },
    {
      relativePath: "packages/contracts/src/session.ts",
      rawContent: [
        "export type RunStatus =",
        '  | "idle"',
        '  | "running"',
        '  | "waiting_approval"',
        '  | "interrupted"',
        '  | "completed"',
        '  | "failed"',
        '  | "cancelled";',
        "",
        "export interface QueuedInputItem {",
        "  id: string;",
        "  clientTurnId: string;",
        "  text: string;",
        "  createdAt: string;",
        "  sendNow: boolean;",
        "}",
      ].join("\n"),
    },
    {
      relativePath: "packages/contracts/src/relay.ts",
      rawContent: [
        "export interface ProviderOpaqueMeta {",
        "  channelId: string;",
        '  protocol: "openai-responses" | "anthropic-messages" | "gemini-native" | "openai-chat";',
        "  itemId?: string;",
        "}",
      ].join("\n"),
    },
    {
      relativePath: "packages/contracts/src/security.ts",
      rawContent: [
        "export interface DaemonSecurityConfig {",
        "  bindHost: \"127.0.0.1\";",
        "  allowedOrigins: string[];",
        "  requireHeaderToken: true;",
        "}",
      ].join("\n"),
    },
    {
      relativePath: "packages/contracts/src/git.ts",
      rawContent: [
        "export interface GitWorkspaceGuard {",
        "  observedHeadSha: string;",
        "  isClean: boolean;",
        "  blocksBranchCheckoutOrReset: boolean;",
        "}",
      ].join("\n"),
    },
    {
      relativePath: "packages/contracts/src/media.ts",
      rawContent: [
        "export type MediaJobStatus =",
        '  | "queued"',
        '  | "submitting"',
        '  | "submit_uncertain"',
        '  | "running"',
        '  | "completed";',
      ].join("\n"),
    },
    {
      relativePath: "docs/architecture-overview.svg",
      rawContent: "<svg/>",
      previewKind: "image",
      imageSvgDataUrl: ARCHITECTURE_DIAGRAM_SVG,
    },
    {
      relativePath: "docs/legacy-mixed-eol.txt",
      rawContent: "\uFEFF第一行使用 CRLF 结尾\r\n第二行混入了单独 LF 结尾\n第三行再次 CRLF\r\n",
    },
  ],
  "wt-web": [
    {
      relativePath: "AGENTS.md",
      rawContent: [
        "# hlhaya_porta 界面工作树副本 (feat/phase1-web-ui)",
        "",
        "- 当前工作树专用于六分区界面与 Code-Codex 文件面板验证。",
        "- 与主仓同名文件拥有独立的标签页实例与草稿缓冲池。",
      ].join("\n"),
      previewKind: "markdown",
    },
    {
      relativePath: "apps/web/src/App.tsx",
      rawContent: [
        'import { useState } from "react";',
        'import type { ZoneId } from "@hlhaya-porta/contracts";',
        "",
        "// [feat/phase1-web-ui 工作树版本] 已接入三通道状态栏与主题调色抽屉",
        "export function App() {",
        '  const [activeZone, setActiveZone] = useState<ZoneId>("chat");',
        "  return (",
        '    <div className="porta-shell" data-workspace="wt-web">',
        "      <button onClick={() => setActiveZone(\"git-vault\")}>{activeZone}</button>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    },
    {
      relativePath: "packages/contracts/src/session.ts",
      rawContent: [
        "export interface QueuedInputItem {",
        "  id: string;",
        "  clientTurnId: string;",
        "  text: string;",
        "  createdAt: string;",
        "  sendNow: boolean;",
        "}",
      ].join("\n"),
    },
  ],
};

class InMemoryWorkspaceFs implements WorkspaceFsPort {
  #docs = new Map<string, WorkspaceFileDocument>();
  #ready: Promise<void>;
  #artificialDelayMs = 0;

  constructor() {
    this.#ready = this.#init();
  }

  setArtificialDelayMs(ms: number): void {
    this.#artificialDelayMs = ms;
  }

  async simulateExternalDiskMutation(
    workspaceId: string,
    relativePath: string,
    appendedLine: string,
  ): Promise<WorkspaceFileDocument | undefined> {
    await this.#ready;
    const key = `${workspaceId}::${relativePath}`;
    const current = this.#docs.get(key);
    if (!current) return undefined;
    const targetEol = current.encoding.lineEnding === "crlf" ? "crlf" : "lf";
    const nextText = `${current.text}\n${appendedLine}`;
    const serialized = serializeNormalizedText(nextText, current.encoding.hasUtf8Bom, targetEol);
    const sha256 = await computeBytesSha256Hex(serialized.bytes);
    const updated: WorkspaceFileDocument = {
      ...current,
      text: nextText,
      sha256,
      encoding: {
        ...current.encoding,
        byteLength: serialized.bytes.byteLength,
      },
    };
    this.#docs.set(key, updated);
    return updated;
  }

  async #init(): Promise<void> {
    for (const [workspaceId, list] of Object.entries(SEED_FILES_BY_WORKSPACE)) {
      for (const seed of list) {
        const policy = detectRawTextPolicy(seed.rawContent);
        const bytes = new TextEncoder().encode(seed.rawContent);
        const sha256 = await computeBytesSha256Hex(bytes);
        const doc: WorkspaceFileDocument = {
          workspaceId,
          relativePath: seed.relativePath,
          name: basename(seed.relativePath),
          previewKind: seed.previewKind ?? "text",
          sha256,
          encoding: {
            hasUtf8Bom: policy.hasUtf8Bom,
            lineEnding: policy.lineEnding,
            byteLength: policy.byteLength,
          },
          text: policy.normalizedText,
          imageSvgDataUrl: seed.imageSvgDataUrl,
          readonlyReason: seed.readonlyReason,
        };
        if (workspaceId === "wt-web" && seed.relativePath === "packages/contracts/src/session.ts") {
          const proposedText = [
            "export interface QueuedInputItem {",
            "  id: string;",
            "  clientTurnId: string;",
            "  text: string;",
            "  createdAt: string;",
            "  sendNow: boolean;",
            "  held: boolean;",
            '  state: "queued" | "consumed" | "deleted";',
            "}",
          ].join("\n");
          doc.pendingProposal = {
            approvalId: "appr-ws-session-01",
            runId: "run-003-sync",
            summary: "补充 QueuedInputItem.held 与持久化状态字段",
            targetBaseSha256: sha256,
            proposedText,
            diffPreview: [
              "@@ -4,4 +4,6 @@ export interface QueuedInputItem",
              "   createdAt: string;",
              "   sendNow: boolean;",
              "+  held: boolean;",
              '+  state: "queued" | "consumed" | "deleted";',
              " }",
            ].join("\n"),
          };
        }
        this.#docs.set(`${workspaceId}::${seed.relativePath}`, doc);
      }
    }
  }

  async listWorkspaces(): Promise<WorkspaceDescriptor[]> {
    await this.#ready;
    return WORKSPACES;
  }

  async listDirectory(
    workspaceId: string,
    relativePath: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<WorkspaceListResult> {
    await this.#ready;
    if (this.#artificialDelayMs > 0) {
      await new Promise((r) => setTimeout(r, this.#artificialDelayMs));
    }
    const entriesMap = new Map<string, WorkspaceEntry>();
    for (const [key, doc] of this.#docs) {
      if (!key.startsWith(`${workspaceId}::`)) continue;
      let cursorPath = doc.relativePath;
      let p = parentPath(cursorPath);
      if (p === relativePath) {
        entriesMap.set(doc.relativePath, {
          id: doc.relativePath,
          name: doc.name,
          relativePath: doc.relativePath,
          kind: "file",
          sizeBytes: doc.encoding.byteLength,
          change: doc.pendingProposal ? "modified" : undefined,
        });
      }
      while (cursorPath) {
        const dir = parentPath(cursorPath);
        if (dir && parentPath(dir) === relativePath) {
          entriesMap.set(dir, {
            id: dir,
            name: basename(dir),
            relativePath: dir,
            kind: "directory",
          });
        }
        cursorPath = dir;
      }
      p = "";
      void p;
    }

    const all = [...entriesMap.values()];
    const pageSize = options?.limit ?? 3;
    const startIdx = options?.cursor ? Number(options.cursor) : 0;
    const slice = all.slice(startIdx, startIdx + pageSize);
    const nextIdx = startIdx + pageSize;
    return {
      entries: slice,
      nextCursor: nextIdx < all.length ? String(nextIdx) : undefined,
    };
  }

  async readFile(workspaceId: string, relativePath: string): Promise<WorkspaceFileDocument> {
    await this.#ready;
    const doc = this.#docs.get(`${workspaceId}::${relativePath}`);
    if (!doc) throw new Error(`[FILE_NOT_FOUND] 未找到 ${relativePath}`);
    return { ...doc, encoding: { ...doc.encoding } };
  }

  async saveFile(req: WorkspaceSaveRequest): Promise<WorkspaceSaveOutcome> {
    await this.#ready;
    const key = `${req.workspaceId}::${req.relativePath}`;
    const current = this.#docs.get(key);
    if (!current) {
      return { ok: false, code: "READ_ONLY", message: "目标文件不存在或未授权写入。" };
    }
    if (current.sha256 !== req.expectedSha256) {
      return {
        ok: false,
        code: "VERSION_CONFLICT",
        message: `磁盘版本已变更为 ${current.sha256.slice(0, 10)}…（当前草稿基于 ${req.expectedSha256.slice(0, 10)}…），已保留你的草稿供并排比对。`,
        latestDiskDocument: { ...current },
      };
    }
    const serialized = serializeNormalizedText(
      req.normalizedText,
      req.preserveBom,
      req.targetLineEnding,
    );
    if (serialized.bytes.byteLength > MAX_EDITABLE_BYTES) {
      return {
        ok: false,
        code: "OVERSIZE_LIMIT",
        message: "草稿体积超过 64 KB 安全在线编辑上限。",
      };
    }
    const nextSha = await computeBytesSha256Hex(serialized.bytes);
    const updated: WorkspaceFileDocument = {
      ...current,
      text: req.normalizedText,
      sha256: nextSha,
      encoding: {
        hasUtf8Bom: req.preserveBom,
        lineEnding: req.targetLineEnding,
        byteLength: serialized.bytes.byteLength,
      },
    };
    this.#docs.set(key, updated);
    return { ok: true, document: updated };
  }

  async searchText(workspaceId: string, query: string): Promise<WorkspaceSearchHit[]> {
    await this.#ready;
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    const hits: WorkspaceSearchHit[] = [];
    for (const [key, doc] of this.#docs) {
      if (!key.startsWith(`${workspaceId}::`)) continue;
      if (doc.previewKind !== "text" && doc.previewKind !== "markdown") continue;
      const lines = doc.text.split("\n");
      lines.forEach((line, idx) => {
        if (line.toLocaleLowerCase().includes(q)) {
          hits.push({
            workspaceId,
            relativePath: doc.relativePath,
            lineNumber: idx + 1,
            linePreview: line.trim().slice(0, 96),
          });
        }
      });
    }
    return hits;
  }
}

export const defaultMockWorkspaceFs = new InMemoryWorkspaceFs();
