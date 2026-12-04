export const schema = `
CREATE TABLE IF NOT EXISTS sessions(
 id TEXT PRIMARY KEY, title TEXT NOT NULL, origin TEXT NOT NULL DEFAULT 'native', workspace_path TEXT,
 model TEXT NOT NULL, run_status TEXT NOT NULL DEFAULT 'idle', active_run_id TEXT,
 parent_session_id TEXT REFERENCES sessions(id), forked_from_message_id TEXT,
 deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session_workspaces(
 session_id TEXT PRIMARY KEY REFERENCES sessions(id), workspace_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages(
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), ordinal INTEGER NOT NULL,
 role TEXT NOT NULL, commit_state TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(session_id,ordinal)
);
CREATE TABLE IF NOT EXISTS message_parts(
 n INTEGER PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id), payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS parts_by_message ON message_parts(message_id,n);
CREATE TABLE IF NOT EXISTS runs(
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), client_turn_id TEXT NOT NULL,
 request_hash TEXT NOT NULL, model TEXT NOT NULL, user_message_id TEXT NOT NULL REFERENCES messages(id),
 assistant_message_id TEXT NOT NULL REFERENCES messages(id), status TEXT NOT NULL, finish_reason TEXT,
 last_event_sequence INTEGER NOT NULL DEFAULT 0, error_code TEXT, error_message TEXT, started_at TEXT NOT NULL,
 finished_at TEXT, UNIQUE(session_id,client_turn_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs(session_id) WHERE status IN ('running','waiting_approval');
CREATE TABLE IF NOT EXISTS engine_next_turn(entry_id TEXT PRIMARY KEY,run_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS engine_queue(entry_id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,claimed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS engine_threads(session TEXT PRIMARY KEY,workspace TEXT NOT NULL,fingerprint TEXT NOT NULL,thread TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS engine_runs(run_id TEXT PRIMARY KEY REFERENCES runs(id),fingerprint TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS compactions(
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), boundary TEXT NOT NULL REFERENCES messages(id),
 summary TEXT NOT NULL, saved INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_logs(
 request_id TEXT NOT NULL, attempt INTEGER NOT NULL, run_id TEXT REFERENCES runs(id), channel_id TEXT NOT NULL,
 payload TEXT NOT NULL, PRIMARY KEY(request_id,attempt)
);
CREATE INDEX IF NOT EXISTS idx_sessions_list ON sessions(deleted_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_logs(json_extract(payload,'$.createdAt') DESC, channel_id);
`;
export const sessionFields = `id,title,origin,workspace_path AS workspacePath,
 (SELECT workspace_id FROM session_workspaces WHERE session_id=sessions.id) AS workspaceId,model,run_status AS runStatus,
 active_run_id AS activeRunId,parent_session_id AS parentSessionId,forked_from_message_id AS forkedFromMessageId,
 pinned_at AS pinnedAt,deleted_at AS deletedAt,updated_at AS updatedAt`;
export const runFields = `CASE WHEN EXISTS(SELECT 1 FROM engine_runs e WHERE e.run_id=runs.id) THEN 'codex-app-server' ELSE 'porta-native' END AS engine,id AS runId,session_id AS sessionId,client_turn_id AS clientTurnId,request_hash AS requestHash,
 model,user_message_id AS userMessageId,assistant_message_id AS assistantMessageId,status,finish_reason AS finishReason,
 last_event_sequence AS lastEventSequence,error_code AS errorCode,error_message AS errorMessage,started_at AS startedAt,
 finished_at AS finishedAt`;
