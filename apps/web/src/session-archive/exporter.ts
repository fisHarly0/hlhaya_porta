import type { ChatMessage, SessionDetail, SessionSummary } from "@hlhaya-porta/contracts";
import { redactSecrets, redactUnknown } from "./redact";

export interface MarkdownExportOptions {
  includeInterrupted?: boolean;
  includeToolPayloads?: boolean;
  lineageAncestors?: SessionSummary[];
}

export interface PortaArchiveEnvelope {
  schema: "porta.session.archive.v1";
  exportedAt: string;
  redactionCount: number;
  session: SessionDetail;
}

const ROLE_NAMES: Record<ChatMessage["role"], string> = {
  system: "系统约束",
  user: "用户",
  assistant: "助手",
  tool: "工具回执",
};

export function exportSessionToMarkdown(
  session: SessionDetail,
  options: MarkdownExportOptions = {},
): { markdown: string; redactionCount: number } {
  const includeInterrupted = options.includeInterrupted ?? true;
  const includeToolPayloads = options.includeToolPayloads ?? true;
  let redactionCount = 0;

  const clean = (text: string) => {
    const r = redactSecrets(text);
    redactionCount += r.redactionCount;
    return r.text;
  };

  const visibleMessages = session.messages.filter(
    (m) => includeInterrupted || m.commitState === "committed",
  );

  const headerLines = [
    "---",
    `schema: porta.review.markdown.v1`,
    `session_id: ${session.id}`,
    `origin: ${session.origin}`,
    `model: ${clean(session.model)}`,
    `workspace: ${session.workspacePath ? clean(session.workspacePath) : "unbound"}`,
    `parent_session_id: ${session.parentSessionId ?? "root"}`,
    `forked_from_message_id: ${session.forkedFromMessageId ?? "none"}`,
    `exported_at: ${new Date().toISOString()}`,
    `message_count: ${visibleMessages.length}`,
    "---",
    "",
    `# ${clean(session.title)}`,
    "",
  ];

  if (options.lineageAncestors && options.lineageAncestors.length > 0) {
    const chain = [...options.lineageAncestors, session]
      .map((node) => `\`${clean(node.title)}\` (${node.origin})`)
      .join(" → ");
    headerLines.push(`> 分叉谱系路径：${chain}`, "");
  }

  const bodyLines: string[] = [];
  for (const msg of visibleMessages) {
    const statusLabel =
      msg.commitState === "interrupted_partial" ? "已中断 · 后续上下文已排除" : "已提交";
    bodyLines.push(`## #${msg.ordinal} ${ROLE_NAMES[msg.role]} [${statusLabel}]`);
    bodyLines.push(`*时间：${msg.createdAt}*`, "");

    for (const part of msg.parts) {
      if (part.type === "reasoning") {
        bodyLines.push(
          "<details>",
          "<summary>思考摘要</summary>",
          "",
          clean(part.text),
          "",
          "</details>",
          "",
        );
      } else if (part.type === "text") {
        bodyLines.push(clean(part.text), "");
      } else if (part.type === "tool_call") {
        if (includeToolPayloads) {
          bodyLines.push(
            "<details>",
            `<summary>工具调用：${clean(part.toolName)} (${part.toolCallId})</summary>`,
            "",
            "```json",
            clean(part.toolArgsJson),
            "```",
            "",
            "</details>",
            "",
          );
        } else {
          bodyLines.push(`- 工具调用：\`${clean(part.toolName)}\` (\`${part.toolCallId}\`)`, "");
        }
      } else if (part.type === "tool_result") {
        if (includeToolPayloads) {
          const safe = redactUnknown(part.toolResult);
          redactionCount += safe.redactionCount;
          const serialized = typeof safe.value === "string" ? safe.value : JSON.stringify(safe.value, null, 2);
          bodyLines.push(
            "<details>",
            `<summary>工具结果：${clean(part.toolName)} (${part.isError ? "失败" : "完成"})</summary>`,
            "",
            "```text",
            serialized,
            "```",
            "",
            "</details>",
            "",
          );
        }
      } else if (part.type === "media_ref") {
        bodyLines.push(`- 关联媒体资产：\`${part.mediaAssetId}\` ${part.caption ? clean(part.caption) : ""}`, "");
      }
    }
  }

  return {
    markdown: [...headerLines, ...bodyLines].join("\n").trimEnd() + "\n",
    redactionCount,
  };
}

export function exportSessionToArchiveJson(session: SessionDetail): {
  json: string;
  envelope: PortaArchiveEnvelope;
} {
  const sanitized = redactUnknown(session);
  const envelope: PortaArchiveEnvelope = {
    schema: "porta.session.archive.v1",
    exportedAt: new Date().toISOString(),
    redactionCount: sanitized.redactionCount,
    session: sanitized.value as SessionDetail,
  };
  return {
    json: JSON.stringify(envelope, null, 2),
    envelope,
  };
}
