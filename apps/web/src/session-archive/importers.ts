import type {
  ChatMessage,
  ChatMessagePart,
  SessionDetail,
  SessionOrigin,
} from "@hlhaya-porta/contracts";
import { redactSecrets, redactUnknown } from "./redact";

const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const MAX_IMPORT_MESSAGES = 2000;

export interface ImportedSessionResult {
  session: SessionDetail;
  detectedFormat: "porta-archive" | "codex-jsonl" | "claude-code-jsonl" | "gemini-json";
  redactionCount: number;
  droppedMalformedParts: number;
}

type JsonRecord = Record<string, unknown>;

function asRecord(v: unknown): JsonRecord | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as JsonRecord) : null;
}

function safeIso(raw: unknown, fallback: string): string {
  if (typeof raw === "string" && Number.isFinite(Date.parse(raw))) {
    return new Date(raw).toISOString();
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return new Date(raw > 1e12 ? raw : raw * 1000).toISOString();
  }
  return fallback;
}

function normalizeClosedArgsJson(raw: unknown): string | null {
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const clean = redactUnknown(parsed);
        return JSON.stringify(clean.value);
      }
    } catch {
      return null;
    }
    return null;
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return JSON.stringify(redactUnknown(raw).value);
  }
  return null;
}

function makeBaseSession(
  origin: SessionOrigin,
  title: string,
  model: string,
  workspacePath: string | undefined,
  now: string,
  messages: ChatMessage[],
): SessionDetail {
  const cleanTitle = redactSecrets(title.trim() || `导入会话 (${origin})`).text.slice(0, 96);
  const createdAt = messages[0]?.createdAt ?? now;
  const updatedAt = messages.at(-1)?.createdAt ?? now;
  return {
    id: `sess-imp-${crypto.randomUUID().slice(0, 8)}`,
    title: cleanTitle,
    origin,
    workspacePath: workspacePath?.trim() || undefined,
    model: model.trim() || "imported-external",
    runStatus: "completed",
    createdAt,
    updatedAt,
    messages,
    runs: [],
    compactions: [],
    queuedInputs: [],
    pendingApprovals: [],
    mediaJobs: [],
  };
}

function parseCodexLines(rows: JsonRecord[], fileHint?: string): ImportedSessionResult {
  const now = new Date().toISOString();
  let workspacePath: string | undefined;
  let model = "codex-cli";
  let sessionHint = "";
  let redactions = 0;
  let dropped = 0;
  const messages: ChatMessage[] = [];

  const pushMsg = (
    role: ChatMessage["role"],
    parts: ChatMessagePart[],
    at: string,
    interrupted = false,
  ) => {
    if (parts.length === 0 || messages.length >= MAX_IMPORT_MESSAGES) return;
    messages.push({
      id: `msg-${messages.length + 1}`,
      ordinal: messages.length + 1,
      role,
      parts,
      commitState: interrupted ? "interrupted_partial" : "committed",
      createdAt: at,
    });
  };

  for (const row of rows) {
    const at = safeIso(row.timestamp ?? row.created_at ?? row.at, now);
    const type = String(row.type ?? "");
    const payload = asRecord(row.payload) ?? row;

    if (type === "session_meta" || type === "thread.started") {
      if (typeof payload.cwd === "string") workspacePath = payload.cwd;
      if (typeof payload.model === "string") model = payload.model;
      if (typeof payload.thread_id === "string") sessionHint = payload.thread_id.slice(0, 8);
      else if (typeof payload.id === "string") sessionHint = payload.id.slice(0, 8);
      continue;
    }

    if (type === "turn_context") {
      if (typeof payload.cwd === "string") workspacePath = payload.cwd;
      if (typeof payload.model === "string") model = payload.model;
      continue;
    }

    // Codex exec --json item.completed events
    if (type === "item.completed" || type === "item.updated") {
      const item = asRecord(row.item);
      if (!item) continue;
      const itemType = String(item.type ?? "");
      if (itemType === "agent_message" && typeof item.text === "string") {
        const r = redactSecrets(item.text);
        redactions += r.redactionCount;
        pushMsg("assistant", [{ type: "text", text: r.text }], at);
      } else if (itemType === "reasoning" && typeof item.text === "string") {
        const r = redactSecrets(item.text);
        redactions += r.redactionCount;
        pushMsg("assistant", [{ type: "reasoning", text: r.text }], at);
      } else if (itemType === "command_execution") {
        const callId = String(item.id ?? `cmd-${messages.length + 1}`);
        const cmdR = redactSecrets(String(item.command ?? ""));
        const outR = redactSecrets(String(item.aggregated_output ?? ""));
        redactions += cmdR.redactionCount + outR.redactionCount;
        pushMsg(
          "assistant",
          [
            {
              type: "tool_call",
              toolCallId: callId,
              toolName: "shell_command",
              toolArgsJson: JSON.stringify({ command: cmdR.text, exitCode: item.exit_code ?? null }),
            },
            {
              type: "tool_result",
              toolCallId: callId,
              toolName: "shell_command",
              toolResult: outR.text,
              isError: typeof item.exit_code === "number" && item.exit_code !== 0,
            },
          ],
          at,
          item.status === "in_progress",
        );
      }
      continue;
    }

    // Codex rollout response_item records
    const itemType = String(payload.type ?? type);
    if (itemType === "message") {
      const rawRole = String(payload.role ?? "");
      if (rawRole !== "user" && rawRole !== "assistant") continue;
      const content = Array.isArray(payload.content) ? payload.content : [];
      const parts: ChatMessagePart[] = [];
      for (const c of content) {
        const block = asRecord(c);
        const textVal = block?.text ?? (typeof c === "string" ? c : undefined);
        if (typeof textVal === "string" && textVal.trim()) {
          const r = redactSecrets(textVal);
          redactions += r.redactionCount;
          parts.push({ type: "text", text: r.text });
        }
      }
      pushMsg(rawRole, parts, at, payload.status === "incomplete");
    } else if (itemType === "reasoning") {
      const summaries = Array.isArray(payload.summary) ? payload.summary : [];
      const text = summaries
        .map((s) => String(asRecord(s)?.text ?? ""))
        .filter(Boolean)
        .join("\n");
      if (text) {
        const r = redactSecrets(text);
        redactions += r.redactionCount;
        pushMsg("assistant", [{ type: "reasoning", text: r.text }], at);
      }
    } else if (itemType === "function_call") {
      const argsJson = normalizeClosedArgsJson(payload.arguments);
      if (!argsJson) {
        dropped++;
        continue;
      }
      const r = redactSecrets(argsJson);
      redactions += r.redactionCount;
      pushMsg(
        "assistant",
        [
          {
            type: "tool_call",
            toolCallId: String(payload.call_id ?? `call-${messages.length + 1}`),
            toolName: String(payload.name ?? "tool"),
            toolArgsJson: r.text,
          },
        ],
        at,
      );
    } else if (itemType === "function_call_output") {
      const out = redactUnknown(payload.output ?? "");
      redactions += out.redactionCount;
      pushMsg(
        "tool",
        [
          {
            type: "tool_result",
            toolCallId: String(payload.call_id ?? `call-${messages.length + 1}`),
            toolName: String(payload.name ?? "tool_output"),
            toolResult: out.value,
          },
        ],
        at,
      );
    }
  }

  const firstUser = messages
    .find((m) => m.role === "user")
    ?.parts.find((p) => p.type === "text")?.text;
  const title =
    firstUser?.split(/\r?\n/)[0]?.slice(0, 44) ||
    fileHint ||
    `[Codex 导入] ${sessionHint || "历史复盘"}`;

  return {
    session: makeBaseSession("codex", `[外部导入] Codex · ${title}`, model, workspacePath, now, messages),
    detectedFormat: "codex-jsonl",
    redactionCount: redactions,
    droppedMalformedParts: dropped,
  };
}

function parseClaudeCodeLines(rows: JsonRecord[], fileHint?: string): ImportedSessionResult {
  const now = new Date().toISOString();
  let workspacePath: string | undefined;
  let model = "claude-code";
  let redactions = 0;
  let dropped = 0;
  const messages: ChatMessage[] = [];

  for (const row of rows) {
    if (messages.length >= MAX_IMPORT_MESSAGES) break;
    if (typeof row.cwd === "string") workspacePath = row.cwd;
    const at = safeIso(row.timestamp ?? row.createdAt, now);
    const msg = asRecord(row.message);
    const rawRole = String(msg?.role ?? row.type ?? "");
    if (rawRole !== "user" && rawRole !== "assistant") continue;
    if (typeof msg?.model === "string") model = msg.model;

    const rawContent = msg?.content ?? row.content;
    const parts: ChatMessagePart[] = [];
    if (typeof rawContent === "string" && rawContent.trim()) {
      const r = redactSecrets(rawContent);
      redactions += r.redactionCount;
      parts.push({ type: "text", text: r.text });
    } else if (Array.isArray(rawContent)) {
      for (const item of rawContent) {
        const b = asRecord(item);
        if (!b) continue;
        if (b.type === "text" && typeof b.text === "string") {
          const r = redactSecrets(b.text);
          redactions += r.redactionCount;
          parts.push({ type: "text", text: r.text });
        } else if (b.type === "thinking" && typeof b.thinking === "string") {
          const r = redactSecrets(b.thinking);
          redactions += r.redactionCount;
          parts.push({ type: "reasoning", text: r.text });
        } else if (b.type === "tool_use") {
          const args = normalizeClosedArgsJson(b.input ?? {});
          if (!args) {
            dropped++;
            continue;
          }
          const r = redactSecrets(args);
          redactions += r.redactionCount;
          parts.push({
            type: "tool_call",
            toolCallId: String(b.id ?? `tu-${messages.length + 1}`),
            toolName: String(b.name ?? "tool"),
            toolArgsJson: r.text,
          });
        } else if (b.type === "tool_result") {
          const out = redactUnknown(b.content ?? "");
          redactions += out.redactionCount;
          parts.push({
            type: "tool_result",
            toolCallId: String(b.tool_use_id ?? `tu-${messages.length + 1}`),
            toolName: "tool_result",
            toolResult: out.value,
            isError: Boolean(b.is_error),
          });
        }
      }
    }

    if (parts.length > 0) {
      messages.push({
        id: `msg-${messages.length + 1}`,
        ordinal: messages.length + 1,
        role: rawRole,
        parts,
        commitState: "committed",
        createdAt: at,
      });
    }
  }

  const firstUser = messages
    .find((m) => m.role === "user")
    ?.parts.find((p) => p.type === "text")?.text;
  const title = firstUser?.split(/\r?\n/)[0]?.slice(0, 44) || fileHint || "Claude Code 会话";

  return {
    session: makeBaseSession(
      "claude-code",
      `[外部导入] Claude · ${title}`,
      model,
      workspacePath,
      now,
      messages,
    ),
    detectedFormat: "claude-code-jsonl",
    redactionCount: redactions,
    droppedMalformedParts: dropped,
  };
}

export function importExternalTranscript(rawText: string, fileName?: string): ImportedSessionResult {
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_IMPORT_BYTES) {
    throw new Error("ARCHIVE_TOO_LARGE: 导入日志超过 8 MiB 上限");
  }
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("EMPTY_ARCHIVE: 导入内容为空");
  }

  // 1. 尝试完整 JSON（Porta 原生归档或 Gemini CLI JSON 会话文件）
  if (trimmed.startsWith("{")) {
    try {
      const whole = asRecord(JSON.parse(trimmed));
      if (whole?.schema === "porta.session.archive.v1" && asRecord(whole.session)) {
        const clean = redactUnknown(whole.session);
        const session = clean.value as SessionDetail;
        if (!Array.isArray(session.messages)) {
          throw new Error("INVALID_PORTA_ARCHIVE: 缺少 messages 数组");
        }
        return {
          session: {
            ...session,
            id: `sess-imp-${crypto.randomUUID().slice(0, 8)}`,
          },
          detectedFormat: "porta-archive",
          redactionCount: clean.redactionCount,
          droppedMalformedParts: 0,
        };
      }
      if (whole && Array.isArray(whole.messages)) {
        const now = new Date().toISOString();
        let redactions = 0;
        const msgs: ChatMessage[] = [];
        for (const item of whole.messages) {
          if (msgs.length >= MAX_IMPORT_MESSAGES) break;
          const m = asRecord(item);
          if (!m) continue;
          const role = m.type === "gemini" || m.role === "model" ? "assistant" : String(m.type ?? m.role);
          if (role !== "user" && role !== "assistant") continue;
          const parts: ChatMessagePart[] = [];
          if (Array.isArray(m.thoughts)) {
            const thoughtText = m.thoughts
              .map((t) => String(asRecord(t)?.description ?? t ?? ""))
              .filter(Boolean)
              .join("\n");
            if (thoughtText) {
              const r = redactSecrets(thoughtText);
              redactions += r.redactionCount;
              parts.push({ type: "reasoning", text: r.text });
            }
          }
          if (typeof m.content === "string" && m.content.trim()) {
            const r = redactSecrets(m.content);
            redactions += r.redactionCount;
            parts.push({ type: "text", text: r.text });
          }
          if (parts.length > 0) {
            msgs.push({
              id: `msg-${msgs.length + 1}`,
              ordinal: msgs.length + 1,
              role,
              parts,
              commitState: "committed",
              createdAt: safeIso(m.timestamp, now),
            });
          }
        }
        return {
          session: makeBaseSession(
            "gemini-cli",
            `[外部导入] Gemini · ${fileName ?? "CLI 会话"}`,
            String(whole.model ?? "gemini-cli"),
            typeof whole.projectRoot === "string" ? whole.projectRoot : undefined,
            now,
            msgs,
          ),
          detectedFormat: "gemini-json",
          redactionCount: redactions,
          droppedMalformedParts: 0,
        };
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("INVALID_PORTA_ARCHIVE")) throw err;
      // 非单对象 JSON，继续按 JSONL 逐行解析
    }
  }

  // 2. 逐行解析 JSONL（Codex CLI 或 Claude Code）
  const rows: JsonRecord[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      throw new Error("INVALID_JSONL: 存在无法解析的 JSON 行");
    }
    const rec = asRecord(parsed);
    if (rec) rows.push(rec);
  }
  if (rows.length === 0) {
    throw new Error("EMPTY_ARCHIVE: 未识别出有效会话记录");
  }

  const isClaude = rows.some(
    (r) =>
      asRecord(r.message)?.content !== undefined ||
      r.parentUuid !== undefined ||
      String(r.version ?? "").includes("claude"),
  );
  const result = isClaude ? parseClaudeCodeLines(rows, fileName) : parseCodexLines(rows, fileName);
  if (result.session.messages.length === 0) {
    throw new Error("NO_MESSAGES_PARSED: 日志中未提取到可复盘的对话消息");
  }
  return result;
}
