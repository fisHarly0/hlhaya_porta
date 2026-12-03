import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { createServer as httpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fixture, folder, remove, end, waitRun } from "../../../packages/core/test/util.mjs";

async function modules(t) {
  const cache = await folder();
  t.after(() => remove(cache));
  const vite = await createServer({
    configFile: false,
    cacheDir: cache,
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  return (src) => vite.ssrLoadModule("/src/" + src + ".ts");
}

test("真实 Web 文件客户端保存、撤回并发送引用，服务端仅收到选中行", async (t) => {
  const load = await modules(t);
  const { workspaceClient } = await load("shared/workspace-client");
  const { portaClient } = await load("shared/daemon-client");
  const root = await folder();
  t.after(() => remove(root));
  const f = await fixture(
    t,
    (res) => {
      res.writeHead(200);
      end(res);
    },
    { trustedRoots: [root] },
  );
  const config = { mode: "live", baseUrl: f.daemon.url, bootToken: f.token };
  const client = workspaceClient(config);
  const [{ workspaceId }] = await client.listWorkspaces();
  const relativePath = "test.ts",
    file = path.join(root, relativePath);
  const original = "\uFEFFskip_before\r\nshare_me\r\nskip_after";
  await writeFile(file, original);
  assert.ok(
    (await client.listDirectory(workspaceId, { relativePath: "" })).entries.some(
      (node) => node.name === relativePath,
    ),
  );
  const doc = await client.readText(workspaceId, { relativePath });
  const input = {
    relativePath,
    expectedSha256: doc.sha256,
    text: doc.text.replace("share_me", "edit"),
    operationId: randomUUID(),
  };
  const saved = await client.saveText(workspaceId, input);
  assert.equal((await client.saveText(workspaceId, input)).id, saved.id);
  assert.equal((await client.fileChanges(workspaceId, { relativePath })).length, 1);
  await client.undoFile(workspaceId, { relativePath, changeId: saved.id, operationId: randomUUID() });
  assert.equal(await readFile(file, "utf8"), original);
  const session = await portaClient.createSession(config, { title: "选区", workspacePath: root });
  const selection = { workspaceId, relativePath, startLine: 2, endLine: 2, sha256: doc.sha256 };
  const receipt = await portaClient.createTurn(config, session.id, {
    text: "解释",
    clientTurnId: randomUUID(),
    selections: [selection],
  });
  await waitRun(f.api, receipt.run.runId, "completed");
  const body = JSON.stringify(f.up.requests[0]);
  assert.match(body, /share_me/);
  assert.doesNotMatch(body, /skip_before|skip_after/);
});

test("已加载节点去重、脱离草稿按工作区隔离、链接识别真实编译器行列", async (t) => {
  const load = await modules(t);
  const { WorkspaceTreeModel } = await load("workspace-dock/tree-model");
  const { DetachedDraftPool, makeWorkspaceFileKey } = await load("workspace-dock/tab-draft-store");
  const { fileLocationRanges, findFileLocations, toolResultText } = await load("shared/file-locations");
  const model = new WorkspaceTreeModel();
  const node = (name) => ({ id: name, name, relativePath: name, kind: "file" });
  assert.equal(model.beginLoad(""), true);
  assert.equal(model.beginLoad(""), false);
  model.commitLoad("", { entries: [node("one")], nextCursor: "p2" });
  model.beginLoad("", true);
  model.commitLoad("", { entries: [node("one"), node("two")] }, true);
  assert.deepEqual(
    model.flatten().map((r) => r.path),
    ["one", "two"],
  );
  const pool = new DetachedDraftPool(),
    key = makeWorkspaceFileKey("one", "src/file.ts");
  const draft = { baseText: "original", baseSha: "sha", text: "edited" };
  pool.preserve({ key, draft });
  assert.equal(pool.take(makeWorkspaceFileKey("two", "src/file.ts")), undefined);
  assert.deepEqual(pool.take(key), draft);
  assert.equal(pool.take(key), undefined);
  const result = toolResultText({ content: "src/auth.ts(6,3): error TS2322", summary: "\nline" });
  const [ref] = fileLocationRanges(result);
  assert.equal(result.slice(ref.start, ref.end), "src/auth.ts(6,3)");
  assert.equal(ref.line, 6);
  assert.deepEqual(findFileLocations("../outside.ts:4 /abs.ts:8 D:\\wrong.ts:8"), []);
});
