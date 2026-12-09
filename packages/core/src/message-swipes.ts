import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  applyDepthInjections,
  type ChatMessage,
  type ChatMessagePart,
  type SessionDetail,
  type SwipeMessageRequest,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { ApiFault, type Store } from './store.js';
import { persist } from './tool-loop.js';

const MAX_SWIPES_PER_MESSAGE = 20;

function readCurrentTextParts(db: DatabaseSync, messageId: string): {
  text: string;
  nonTextParts: ChatMessagePart[];
} {
  const rows = db
    .prepare('SELECT payload FROM message_parts WHERE message_id = ? ORDER BY n')
    .all(messageId) as Array<{ payload: string }>;
  const texts: string[] = [];
  const nonTextParts: ChatMessagePart[] = [];
  for (const row of rows) {
    const part = JSON.parse(String(row.payload)) as ChatMessagePart;
    if (part.type === 'text') texts.push(part.text);
    else nonTextParts.push(part);
  }
  return { text: texts.join(''), nonTextParts };
}

function replaceMessageTextParts(
  db: DatabaseSync,
  messageId: string,
  nextText: string,
  nonTextParts: ChatMessagePart[],
): void {
  db.prepare('DELETE FROM message_parts WHERE message_id = ?').run(messageId);
  const insert = db.prepare('INSERT INTO message_parts(message_id, payload) VALUES(?, ?)');
  insert.run(messageId, JSON.stringify({ type: 'text', text: nextText }));
  for (const p of nonTextParts) {
    insert.run(messageId, JSON.stringify(p));
  }
  try {
    db.prepare('UPDATE arena_candidates SET text = ? WHERE assistant_message_id = ?').run(
      nextText,
      messageId,
    );
  } catch {
    // 非竞技场消息或表尚未初始化时忽略
  }
}

export function editSessionMessage(
  db: DatabaseSync,
  store: Store,
  sessionId: string,
  messageId: string,
  text: string,
): SessionDetail {
  const clean = text.trim();
  if (!clean) throw new ApiFault(400, 'EMPTY_MESSAGE_TEXT');
  return store.write(() => {
    store.workbench.assertNotDeleted(sessionId);
    if (store.workbench.isBusy(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');

    const msg = db
      .prepare('SELECT id, commit_state FROM messages WHERE id = ? AND session_id = ?')
      .get(messageId, sessionId) as
      | { id: string; commit_state: string }
      | undefined;
    if (!msg) throw new ApiFault(404, 'MESSAGE_NOT_FOUND');
    if (msg.commit_state !== 'committed') throw new ApiFault(409, 'MESSAGE_NOT_EDITABLE');

    const { nonTextParts } = readCurrentTextParts(db, messageId);
    replaceMessageTextParts(db, messageId, clean, nonTextParts);

    db.prepare('UPDATE message_swipes SET text = ? WHERE message_id = ? AND is_active = 1').run(
      clean,
      messageId,
    );

    store.workbench.fts.indexMessage(sessionId, messageId);
    db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      sessionId,
    );
    return store.detail(sessionId);
  });
}

export async function swipeSessionMessage(opts: {
  db: DatabaseSync;
  store: Store;
  gateway: RelayGateway;
  sessionId: string;
  messageId: string;
  req: SwipeMessageRequest;
  systemPrefix?: (sessionId: string) => Promise<string | undefined>;
  hydrateMessages?: (messages: ChatMessage[]) => Promise<ChatMessage[]>;
}): Promise<SessionDetail> {
  const { db, store, gateway, sessionId, messageId, req, systemPrefix, hydrateMessages } = opts;

  if (req.action !== 'regenerate') {
    return store.write(() => {
      store.workbench.assertNotDeleted(sessionId);
      if (store.workbench.isBusy(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');

      const msg = db
        .prepare('SELECT id, commit_state FROM messages WHERE id = ? AND session_id = ?')
        .get(messageId, sessionId) as
        | { id: string; commit_state: string }
        | undefined;
      if (!msg) throw new ApiFault(404, 'MESSAGE_NOT_FOUND');
      if (msg.commit_state !== 'committed') throw new ApiFault(409, 'MESSAGE_NOT_EDITABLE');

      const swipes = db
        .prepare('SELECT swipe_index, text, is_active FROM message_swipes WHERE message_id = ? ORDER BY swipe_index ASC')
        .all(messageId) as Array<{ swipe_index: number; text: string; is_active: number }>;
      if (swipes.length === 0) throw new ApiFault(404, 'SWIPE_NOT_FOUND');

      const activeRow = swipes.find((s) => s.is_active === 1);
      const curIdx = activeRow ? activeRow.swipe_index : 0;
      let targetIdx: number;
      if (req.action === 'prev') targetIdx = Math.max(0, curIdx - 1);
      else if (req.action === 'next') targetIdx = Math.min(swipes.length - 1, curIdx + 1);
      else {
        if (typeof req.index !== 'number' || !Number.isInteger(req.index) || req.index < 0 || req.index >= swipes.length) {
          throw new ApiFault(400, 'INVALID_SWIPE_INDEX');
        }
        targetIdx = req.index;
      }

      const chosen = swipes[targetIdx]!;
      const { nonTextParts } = readCurrentTextParts(db, messageId);
      replaceMessageTextParts(db, messageId, chosen.text, nonTextParts);
      db.prepare('UPDATE message_swipes SET is_active = CASE WHEN swipe_index = ? THEN 1 ELSE 0 END WHERE message_id = ?').run(
        targetIdx,
        messageId,
      );
      store.workbench.fts.indexMessage(sessionId, messageId);
      db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        sessionId,
      );
      return store.detail(sessionId);
    });
  }

  const sess = store.workbench.assertNotDeleted(sessionId);
  if (store.workbench.isBusy(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');

  const target = db
    .prepare('SELECT id, ordinal, role, commit_state FROM messages WHERE id = ? AND session_id = ?')
    .get(messageId, sessionId) as
    | { id: string; ordinal: number; role: string; commit_state: string }
    | undefined;
  if (!target) throw new ApiFault(404, 'MESSAGE_NOT_FOUND');
  if (target.role !== 'assistant' || target.commit_state !== 'committed') {
    throw new ApiFault(409, 'SWIPE_REQUIRES_COMMITTED_ASSISTANT');
  }

  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM message_swipes WHERE message_id = ?')
    .get(messageId) as { cnt: number };
  if (Number(countRow.cnt) >= MAX_SWIPES_PER_MESSAGE) {
    throw new ApiFault(409, 'SWIPE_LIMIT_REACHED');
  }

  const baseModelMessages = store.workbench
    .modelMessages(sessionId)
    .filter((m) => m.ordinal === 0 || m.ordinal < target.ordinal);
  const hydrated = hydrateMessages ? await hydrateMessages(baseModelMessages) : baseModelMessages;
  const preparedMessages = applyDepthInjections(
    hydrated,
    req.promptContext?.depthInjections,
    req.promptContext?.assistantPrefill,
  );
  const staticSystemPrefix =
    [await systemPrefix?.(sessionId), req.promptContext?.systemPrefix].filter(Boolean).join('\n\n') || undefined;
  const targetModel = req.model?.trim() || sess.model;
  const requestId = randomUUID();

  let textAcc = '';
  let streamErr: string | undefined;
  await gateway.invoke(
    {
      requestId,
      sessionId,
      model: targetModel,
      messages: preparedMessages,
      staticSystemPrefix,
      temperature: req.promptContext?.temperature,
    },
    {
      onDispatch: (l) => persist(() => store.log({ ...l, runId: undefined })),
      onAttempt: (l) => persist(() => store.log({ ...l, runId: undefined })),
      onEvent: async (e) => {
        if (e.type === 'output_started') {
          await persist(() => store.markOutput(requestId, e.attempt, e.ttftMs));
        } else if (e.type === 'stream_reset') {
          textAcc = '';
        } else if (e.type === 'text_delta') {
          textAcc += e.delta;
        } else if (e.type === 'error') {
          streamErr = e.message || e.code;
        }
      },
    },
  );
  if (streamErr) throw new ApiFault(502, streamErr);

  const finalText = textAcc.trim() ? textAcc : '';
  if (!finalText) throw new ApiFault(502, 'SWIPE_EMPTY_RESPONSE');

  return store.write(() => {
    store.workbench.assertNotDeleted(sessionId);
    if (store.workbench.isBusy(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');

    const freshTarget = db
      .prepare('SELECT id, commit_state FROM messages WHERE id = ? AND session_id = ?')
      .get(messageId, sessionId) as { id: string; commit_state: string } | undefined;
    if (!freshTarget || freshTarget.commit_state !== 'committed') {
      throw new ApiFault(409, 'MESSAGE_NOT_EDITABLE');
    }

    const existing = db
      .prepare('SELECT swipe_index FROM message_swipes WHERE message_id = ? ORDER BY swipe_index ASC')
      .all(messageId) as Array<{ swipe_index: number }>;
    const { text: currentText, nonTextParts } = readCurrentTextParts(db, messageId);
    const now = new Date().toISOString();

    if (existing.length === 0) {
      db.prepare(
        'INSERT INTO message_swipes(id, session_id, message_id, swipe_index, text, model, is_active, created_at) VALUES(?, ?, ?, 0, ?, ?, 0, ?)',
      ).run(randomUUID(), sessionId, messageId, currentText, sess.model, now);
    } else {
      db.prepare('UPDATE message_swipes SET is_active = 0 WHERE message_id = ?').run(messageId);
    }

    const nextIdx = existing.length === 0 ? 1 : existing[existing.length - 1]!.swipe_index + 1;
    if (nextIdx >= MAX_SWIPES_PER_MESSAGE) throw new ApiFault(409, 'SWIPE_LIMIT_REACHED');

    db.prepare(
      'INSERT INTO message_swipes(id, session_id, message_id, swipe_index, text, model, is_active, created_at) VALUES(?, ?, ?, ?, ?, ?, 1, ?)',
    ).run(randomUUID(), sessionId, messageId, nextIdx, finalText, targetModel, now);
    replaceMessageTextParts(db, messageId, finalText, nonTextParts);
    store.workbench.fts.indexMessage(sessionId, messageId);
    db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);
    return store.detail(sessionId);
  });
}
