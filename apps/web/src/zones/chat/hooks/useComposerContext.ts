import { useEffect, useMemo, useState } from "react";
import type {
  ChatMessage,
  GitContextTarget,
  PromptTemplateItem,
  RewindPreviewResponse,
  SessionDetail,
  WorkspaceFileMatch,
  WorkspaceSelection,
  WorkspaceSymbolMatch,
} from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { contextClient } from "../../../shared/context-client";

export type ContextMenuOption =
  | { kind: "git"; target: GitContextTarget; label: string; detail: string }
  | { kind: "symbol"; item: WorkspaceSymbolMatch }
  | { kind: "file"; item: WorkspaceFileMatch }
  | { kind: "template"; item: PromptTemplateItem }
  | { kind: "manage-templates" };

const MOCK_TEMPLATES: PromptTemplateItem[] = [
  {
    id: "tpl-review",
    slug: "review",
    title: "代码深度审查",
    description: "聚焦并发竞态、前像冲突与安全边界",
    body: "请针对当前引用的代码执行深度审查，重点排查并发竞态、幂等边界与安全漏洞。",
    builtin: true,
  },
  {
    id: "tpl-rootcause",
    slug: "rootcause",
    title: "根因定位排查",
    description: "基于报错与源码证据定位真实根因",
    body: "请结合所附报错与源码定位真实根因并给出最小修复方案。",
    builtin: true,
  },
];

const GIT_OPTIONS: Array<{ target: GitContextTarget; label: string; detail: string }> = [
  { target: "unstaged", label: "@git:unstaged", detail: "附带当前工作树未暂存改动（自动脱敏与排除敏感路径）" },
  { target: "staged", label: "@git:staged", detail: "附带当前暂存区改动 Diff（自动脱敏）" },
  { target: "head", label: "@git:head", detail: "附带最近一次 Git 提交摘要与补丁" },
];

export function detectComposerTrigger(text: string):
  | { mode: "at"; query: string; replaceStart: number }
  | { mode: "slash"; query: string; replaceStart: number }
  | null {
  if (/^\/[a-zA-Z0-9_-]*$/.test(text)) {
    return { mode: "slash", query: text.slice(1).toLowerCase(), replaceStart: 0 };
  }
  const atMatch = /(?:^|\s)@([^\s@]*)$/.exec(text);
  if (atMatch) {
    const token = atMatch[1] ?? "";
    const replaceStart = text.length - token.length - 1;
    return { mode: "at", query: token, replaceStart };
  }
  return null;
}

export function useComposerContext({
  conn,
  activeWorkspaceId,
  current,
  input,
  setInput,
  addQuote,
  setSessions,
  setActiveId,
  setStatusNotice,
}: {
  conn: DaemonConnectionConfig;
  activeWorkspaceId?: string;
  current?: SessionDetail;
  input: string;
  setInput: (next: string | ((prev: string) => string)) => void;
  addQuote: (q: WorkspaceSelection) => void;
  setSessions: (
    updater:
      | Record<string, SessionDetail>
      | ((prev: Record<string, SessionDetail>) => Record<string, SessionDetail>),
  ) => void;
  setActiveId: (id: string) => void;
  setStatusNotice: (msg: string) => void;
}) {
  const [templates, setTemplates] = useState<PromptTemplateItem[]>(MOCK_TEMPLATES);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [fileMatches, setFileMatches] = useState<WorkspaceFileMatch[]>([]);
  const [symbolMatches, setSymbolMatches] = useState<WorkspaceSymbolMatch[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [gitContextsBySession, setGitContextsBySession] = useState<
    Record<string, GitContextTarget[]>
  >({});

  const [rewindTarget, setRewindTarget] = useState<ChatMessage | null>(null);
  const [rewindPreview, setRewindPreview] = useState<RewindPreviewResponse | null>(null);
  const [rewindBusy, setRewindBusy] = useState(false);

  const sessionKey = current?.id ?? "__draft__";
  const activeGitContexts = gitContextsBySession[sessionKey] ?? [];

  useEffect(() => {
    if (conn.mode === "mock") return;
    let cancelled = false;
    void contextClient
      .templates(conn)
      .then((items) => {
        if (!cancelled) setTemplates(items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [conn]);

  const trigger = useMemo(() => detectComposerTrigger(input), [input]);

  useEffect(() => {
    setActiveIndex(0);
    if (!trigger || trigger.mode !== "at" || !activeWorkspaceId || conn.mode === "mock") {
      setFileMatches([]);
      setSymbolMatches([]);
      return;
    }
    const q = trigger.query.replace(/^(?:file:|symbol:|sym:)/i, "");
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all([
        contextClient.searchFiles(conn, activeWorkspaceId, q, 8),
        contextClient.searchSymbols(conn, activeWorkspaceId, q, 8),
      ])
        .then(([files, syms]) => {
          if (!cancelled) {
            setFileMatches(files);
            setSymbolMatches(syms);
          }
        })
        .catch(() => {});
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeWorkspaceId, conn, trigger?.mode, trigger?.query]);

  const options = useMemo<ContextMenuOption[]>(() => {
    if (!trigger) return [];
    if (trigger.mode === "slash") {
      const matched = templates
        .filter(
          (t) =>
            !trigger.query ||
            t.slug.toLowerCase().includes(trigger.query) ||
            t.title.toLowerCase().includes(trigger.query),
        )
        .map((item): ContextMenuOption => ({ kind: "template", item }));
      return [...matched, { kind: "manage-templates" }];
    }
    if (!activeWorkspaceId) return [];
    const qLow = trigger.query.toLowerCase();
    const out: ContextMenuOption[] = [];
    for (const g of GIT_OPTIONS) {
      if (!qLow || g.label.includes(qLow) || g.target.includes(qLow) || "git".includes(qLow)) {
        out.push({ kind: "git", ...g });
      }
    }
    if (!qLow.startsWith("git:")) {
      for (const s of symbolMatches) out.push({ kind: "symbol", item: s });
      for (const f of fileMatches) out.push({ kind: "file", item: f });
    }
    return out.slice(0, 14);
  }, [activeWorkspaceId, fileMatches, symbolMatches, templates, trigger]);

  const applyOption = (opt: ContextMenuOption) => {
    if (!trigger) return;
    if (opt.kind === "manage-templates") {
      setInput("");
      setTemplateModalOpen(true);
      return;
    }
    if (opt.kind === "template") {
      setInput(opt.item.body + "\n");
      return;
    }
    const stripped = input.slice(0, trigger.replaceStart);
    setInput(stripped);
    if (opt.kind === "git") {
      setGitContextsBySession((prev) => {
        const cur = prev[sessionKey] ?? [];
        return cur.includes(opt.target)
          ? prev
          : { ...prev, [sessionKey]: [...cur, opt.target] };
      });
      return;
    }
    if (!activeWorkspaceId) return;
    if (opt.kind === "symbol") {
      addQuote({
        workspaceId: activeWorkspaceId,
        relativePath: opt.item.relativePath,
        startLine: opt.item.startLine,
        endLine: opt.item.endLine,
        sha256: opt.item.sha256,
      });
    } else if (opt.kind === "file") {
      addQuote({
        workspaceId: activeWorkspaceId,
        relativePath: opt.item.relativePath,
        startLine: 1,
        endLine: Math.min(120, Math.max(1, opt.item.totalLines)),
        sha256: opt.item.sha256,
      });
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (options.length === 0) return false;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % options.length);
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + options.length) % options.length);
      return true;
    }
    if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey)) {
      const picked = options[activeIndex] ?? options[0];
      if (picked) {
        e.preventDefault();
        applyOption(picked);
        return true;
      }
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (trigger) setInput(input.slice(0, trigger.replaceStart));
      return true;
    }
    return false;
  };

  const removeGitContext = (target: GitContextTarget) => {
    setGitContextsBySession((prev) => ({
      ...prev,
      [sessionKey]: (prev[sessionKey] ?? []).filter((t) => t !== target),
    }));
  };

  const clearGitContexts = () => {
    setGitContextsBySession((prev) => ({ ...prev, [sessionKey]: [] }));
  };

  const saveTemplates = async (items: PromptTemplateItem[]) => {
    try {
      if (conn.mode !== "mock") {
        setTemplates(await contextClient.saveTemplates(conn, items));
      } else {
        setTemplates(items);
      }
      setTemplateModalOpen(false);
      setStatusNotice("已保存快捷指令模板。");
    } catch (err) {
      setStatusNotice(`保存模板失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const openRewind = async (msg: ChatMessage) => {
    if (!current || msg.commitState !== "committed") return;
    setRewindTarget(msg);
    setRewindPreview(null);
    if (conn.mode === "mock") {
      setRewindPreview({
        sessionId: current.id,
        fromMessageId: msg.id,
        fromOrdinal: msg.ordinal,
        canRevertFiles: true,
        items: [],
      });
      return;
    }
    try {
      setRewindPreview(await contextClient.previewRewind(conn, current.id, msg.id));
    } catch (err) {
      setStatusNotice(`读取回溯预览失败：${err instanceof Error ? err.message : String(err)}`);
      setRewindTarget(null);
    }
  };

  const executeRewind = async (revertFiles: boolean) => {
    if (!current || !rewindTarget) return;
    setRewindBusy(true);
    try {
      if (conn.mode !== "mock") {
        const res = await contextClient.executeRewind(conn, current.id, {
          fromMessageId: rewindTarget.id,
          revertFiles,
          operationId: crypto.randomUUID(),
        });
        setSessions((prev) => ({ ...prev, [res.forkedSession.id]: res.forkedSession }));
        setActiveId(res.forkedSession.id);
        setRewindTarget(null);
        setRewindPreview(null);
        setStatusNotice(
          revertFiles
            ? `已回溯至 #${rewindTarget.ordinal} 并安全撤回 ${res.revertedChanges.length} 个受控文件修改。`
            : `已从 #${rewindTarget.ordinal} 创建分叉会话（保留当前磁盘文件）。`,
        );
      }
    } catch (err) {
      setStatusNotice(`回溯执行失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRewindBusy(false);
    }
  };

  return {
    options,
    activeIndex,
    setActiveIndex,
    applyOption,
    handleComposerKeyDown,
    activeGitContexts,
    removeGitContext,
    clearGitContexts,
    templates,
    templateModalOpen,
    setTemplateModalOpen,
    saveTemplates,
    rewindTarget,
    setRewindTarget,
    rewindPreview,
    rewindBusy,
    openRewind,
    executeRewind,
  };
}
