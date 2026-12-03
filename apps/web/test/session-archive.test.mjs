import assert from "node:assert/strict";
import { createServer as httpServer } from "node:http";
import test from "node:test";
import { createServer } from "vite";

async function loadArchiveModules(t) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  return vite.ssrLoadModule("/src/session-archive/index.ts");
}

test("外部 Codex CLI / Claude Code JSONL 导入自动脱敏、丢弃残损工具 JSON 并支持无损归档与 Markdown 复盘导出", async (t) => {
  const {
    importExternalTranscript,
    exportSessionToMarkdown,
    exportSessionToArchiveJson,
  } = await loadArchiveModules(t);

  const fakeOpenAiToken = ["sk", "proj", "fixture0123456789abcdef"].join("-");
  const fakeAnthropicToken = ["sk", "ant", "fixture0123456789abcdef"].join("-");

  // 1. Codex CLI rollout + exec JSONL（含敏感 Bearer / Key 与半截残损工具 JSON）
  const codexSample = [
    JSON.stringify({
      timestamp: "2026-12-03T04:00:00Z",
      type: "session_meta",
      payload: { id: "thread-01", cwd: "D:\\AAA PROJECT\\hlhaya_porta", model: "gpt-5.4-codex" },
    }),
    JSON.stringify({
      timestamp: "2026-12-03T04:00:02Z",
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [
          {
            type: "input_text",
            text: `排查鉴权头 Authorization: Bearer ${fakeOpenAiToken}`,
          },
        ],
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-03T04:00:03Z",
      type: "response_item",
      payload: {
        type: "function_call",
        call_id: "call_bad",
        name: "write_file",
        arguments: '{"unclosed": ',
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-03T04:00:04Z",
      type: "item.completed",
      item: {
        id: "cmd_1",
        type: "command_execution",
        command: "pnpm test",
        aggregated_output: "X-Porta-Token: secret_boot_token_999\nPASS",
        exit_code: 0,
        status: "completed",
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-03T04:00:05Z",
      type: "item.completed",
      item: {
        id: "msg_2",
        type: "agent_message",
        text: "核查完成，未泄露密钥。",
      },
    }),
  ].join("\n");

  const importedCodex = importExternalTranscript(codexSample, "rollout-codex.jsonl");
  assert.equal(importedCodex.detectedFormat, "codex-jsonl");
  assert.equal(importedCodex.session.origin, "codex");
  assert.equal(importedCodex.droppedMalformedParts, 1);
  assert.ok(importedCodex.redactionCount >= 2);

  const dumped = JSON.stringify(importedCodex.session);
  assert.equal(dumped.includes(fakeOpenAiToken), false);
  assert.doesNotMatch(dumped, /secret_boot_token_999/);
  assert.match(dumped, /\[REDACTED:/);

  // 2. Claude Code JSONL 导入识别
  const claudeSample = [
    JSON.stringify({
      cwd: "F:\\hlhaya_porta-worktrees\\feat-phase1-web-ui",
      timestamp: "2026-12-03T04:10:00Z",
      parentUuid: null,
      message: {
        role: "user",
        content: `检查夜间终端主按钮对比度与 ${fakeAnthropicToken}`,
      },
    }),
    JSON.stringify({
      timestamp: "2026-12-03T04:10:05Z",
      parentUuid: "u1",
      message: {
        role: "assistant",
        model: "claude-opus-4-6",
        content: [
          { type: "thinking", thinking: "核对原版 emerald-950/0.58 色值" },
          { type: "text", text: "已收敛为深墨绿近黑底。" },
        ],
      },
    }),
  ].join("\n");

  const importedClaude = importExternalTranscript(claudeSample, "claude.jsonl");
  assert.equal(importedClaude.detectedFormat, "claude-code-jsonl");
  assert.equal(importedClaude.session.origin, "claude-code");
  assert.equal(importedClaude.session.messages.length, 2);
  assert.equal(JSON.stringify(importedClaude.session).includes(fakeAnthropicToken), false);

  // 3. Markdown 复盘稿导出与 Porta 归档往返
  const { markdown } = exportSessionToMarkdown(importedClaude.session);
  assert.match(markdown, /schema: porta\.review\.markdown\.v1/);
  assert.match(markdown, /origin: claude-code/);
  assert.match(markdown, /<summary>思考摘要<\/summary>/);
  assert.equal(markdown.includes(fakeAnthropicToken), false);

  const { json } = exportSessionToArchiveJson(importedCodex.session);
  const roundTrip = importExternalTranscript(json);
  assert.equal(roundTrip.detectedFormat, "porta-archive");
  assert.equal(roundTrip.session.messages.length, importedCodex.session.messages.length);
});

test("Markdown 与 JSON 归档同时隐去嵌套请求头、序列化工具参数及非 JSON 输出中的凭据", async (t) => {
  const { exportSessionToMarkdown, exportSessionToArchiveJson } = await loadArchiveModules(t);
  const args = { payload: [{ headers: { "x-api-key": "fixture-header-A", "x-normal": "trace-007" } }] };
  const nested = JSON.stringify({ headers: { Authorization: "Basic fixture-header-B" } });
  const result = { body: nested, headers: [{ "X-GoOg-Api-Key": "fixture-header-C" }], status: 200 };
  const raw = 'response headers:\nAuthorization: Digest realm="fixture-header-D", nonce="fixture-header-D2"\nx-porta-token: fixture-header-E\nresponse complete';
  const partial = '{"x-api-key": "fixture-header-F';
  const session = {
    id: "test", origin: "porta", title: "fixture", model: "test", messages: [{
      ordinal: 1, commitState: "committed", createdAt: "2026-12-03T04:00:00Z", role: "tool",
      parts: [
        { type: "tool_call", toolCallId: "1", toolName: "request", toolArgsJson: JSON.stringify(args) },
        ...[result, raw, partial].map(toolResult => ({type:"tool_result",toolName:"request",toolResult})),
      ],
    }],
  };
  const md = exportSessionToMarkdown(session);
  const archive = exportSessionToArchiveJson(session);
  for (const text of [md.markdown, archive.json]) {
    assert.doesNotMatch(text, /fixture-header-/);
    assert.match(text, /trace-007/);
    assert.match(text, /response complete/);
  }
  const round = JSON.parse(archive.json).session.messages[0].parts;
  assert.equal(JSON.parse(round[0].toolArgsJson).payload[0].headers["x-normal"], "trace-007");
  assert.equal(JSON.parse(round[1].toolResult.body).headers.Authorization, "[REDACTED:HEADER]");
  assert.equal(md.redactionCount, 6);
  assert.equal(archive.envelope.redactionCount, 6);
});
