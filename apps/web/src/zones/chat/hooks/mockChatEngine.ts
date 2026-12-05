import type { ChatMessage, SessionDetail } from "@hlhaya-porta/contracts";
import { stripTavernEnvelope } from "../tavern/tavernSessionBridge";
import { normalizeQueueItem, type RuntimeDaemonEvent } from "../../../shared/daemon-client";

export type SessionsMap = Record<string, SessionDetail>;
export type SessionsUpdater = (updater: (prev: SessionsMap) => SessionsMap) => void;

export function applyStreamDeltaToSession(
  sess: SessionDetail,
  ev: Extract<RuntimeDaemonEvent, { type: "text_delta" | "reasoning_delta" }>,
): SessionDetail {
  const targetExists = sess.messages.some((m) => m.id === ev.messageId);
  const baseMsgs: ChatMessage[] = targetExists
    ? sess.messages
    : [
        ...sess.messages,
        {
          id: ev.messageId,
          ordinal: (sess.messages.at(-1)?.ordinal ?? 0) + 1,
          role: "assistant",
          commitState: "interrupted_partial",
          createdAt: ev.at,
          parts: [],
        },
      ];
  const msgs: ChatMessage[] = baseMsgs.map((m) => {
    if (m.id !== ev.messageId) return m;
    const partType: "text" | "reasoning" =
      ev.type === "text_delta" ? "text" : "reasoning";
    const existingIdx = m.parts.findIndex((p) => p.type === partType);
    if (existingIdx >= 0) {
      const nextParts = [...m.parts];
      const prevPart = nextParts[existingIdx];
      if (prevPart.type === "text" || prevPart.type === "reasoning") {
        nextParts[existingIdx] = { ...prevPart, text: prevPart.text + ev.delta };
      }
      return { ...m, parts: nextParts };
    }
    return {
      ...m,
      parts: [...m.parts, { type: partType, text: ev.delta }],
    };
  });
  return { ...sess, messages: msgs };
}

export async function runSimulatedTurn(
  sid: string,
  promptText: string,
  getSession: (id: string) => SessionDetail | undefined,
  updateSessions: SessionsUpdater,
  assignAbort: (ctrl: AbortController) => void,
): Promise<void> {
  const targetSess = getSession(sid);
  if (!targetSess) return;
  const nextOrdinal = (targetSess.messages.at(-1)?.ordinal ?? 0) + 1;
  const isTavern = promptText.startsWith("[TAVERN_MODE]");
  const cleanUserText = isTavern ? stripTavernEnvelope(promptText) : promptText;
  const userMsg: ChatMessage = {
    id: `msg-${Date.now()}-u`,
    ordinal: nextOrdinal,
    role: "user",
    commitState: "committed",
    createdAt: new Date().toISOString(),
    parts: [{ type: "text", text: cleanUserText }],
  };
  const asstId = `msg-${Date.now()}-a`;
  const runId = `run-${Date.now().toString(36)}`;
  const asstMsg: ChatMessage = {
    id: asstId,
    ordinal: nextOrdinal + 1,
    role: "assistant",
    commitState: "interrupted_partial",
    createdAt: new Date().toISOString(),
    parts: isTavern
      ? [{ type: "text", text: "" }]
      : [
          { type: "reasoning", text: "连接 ch-hlhaya-main，校验系统静态前缀缓存断点…" },
          { type: "text", text: "" },
        ],
  };

  const ctrl = new AbortController();
  assignAbort(ctrl);

  updateSessions((prev) => ({
    ...prev,
    [sid]: {
      ...prev[sid],
      runStatus: "running",
      activeRunId: runId,
      messages: [...prev[sid].messages, userMsg, asstMsg],
    },
  }));

  const chunks = isTavern
    ? [
        "雨点顺着旧港低矮的檐角滑落，吧台深处的暖黄壁灯在琥珀色酒液里折出一线微光。\n\n",
        "她将擦干的酒杯轻轻推到你手边，指节在杯沿停顿半秒：「你要找的那份北城底片，半小时前有人留在第三格储物柜了。喝完这杯再拆，外头巡逻艇还没走远。」",
      ]
    : [
        "已通过 `ch-hlhaya-main` 发出流式响应。\n",
        "运行期间新输入将进入持久化队列；若中途停止或失败，未消费队列自动标记为 `held` 挂起。\n",
        "可点击 [packages/contracts/src/relay.ts:68](git-vault://c81c1c1) 直接跳转到对应存档补丁。",
      ];

  for (let i = 0; i < chunks.length; i++) {
    await new Promise((r) => setTimeout(r, 320));
    if (ctrl.signal.aborted) return;
    updateSessions((prev) => {
      const sess = prev[sid];
      const msgs = sess.messages.map((m) => {
        if (m.id !== asstId) return m;
        const prevText = m.parts.find((p) => p.type === "text")?.text ?? "";
        return {
          ...m,
          parts: isTavern
            ? [{ type: "text" as const, text: prevText + chunks[i] }]
            : [
                {
                  type: "reasoning" as const,
                  text: "已触发 output_started (TTFT 380ms)，当前渠道已锁定禁止静默切站。",
                },
                { type: "text" as const, text: prevText + chunks[i] },
              ],
        };
      });
      return { ...prev, [sid]: { ...sess, messages: msgs } };
    });
  }

  if (!ctrl.signal.aborted) {
    let nextAutoText: string | null = null;
    updateSessions((prev) => {
      const sess = prev[sid];
      const msgs = sess.messages.map((m) =>
        m.id === asstId ? { ...m, commitState: "committed" as const } : m,
      );
      const normalized = sess.queuedInputs.map(normalizeQueueItem);
      const readyIdx = normalized.findIndex((q) => q.state === "queued" && !q.held);
      if (readyIdx >= 0) {
        nextAutoText = normalized[readyIdx].text;
        normalized[readyIdx] = { ...normalized[readyIdx], state: "consumed" };
      }
      return {
        ...prev,
        [sid]: {
          ...sess,
          runStatus: "completed",
          activeRunId: undefined,
          messages: msgs,
          queuedInputs: normalized,
        },
      };
    });
    if (nextAutoText) {
      await runSimulatedTurn(sid, nextAutoText, getSession, updateSessions, assignAbort);
    }
  }
}
