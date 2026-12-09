import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { end, fixture, folder, frame, post, remove, waitRun } from './util.mjs';

test('039 Core：findReferences/diagnostics 工作区端点与 Agent 只读 IDE 工具闭环', async (t) => {
  const wsDir = await folder();
  t.after(() => remove(wsDir));
  await mkdir(path.join(wsDir, 'src'), { recursive: true });
  await writeFile(
    path.join(wsDir, 'src', 'greeter.ts'),
    'export function greetUser(name: string) {\n  return `hi ${name}`;\n}\n',
    'utf8',
  );
  await writeFile(
    path.join(wsDir, 'src', 'index.ts'),
    'import { greetUser } from "./greeter.js";\nconsole.log(greetUser("porta"));\n',
    'utf8',
  );
  await writeFile(path.join(wsDir, 'broken.json'), '{"ok": \n', 'utf8');

  let step = 0;
  const f = await fixture(
    t,
    async (res, body) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const toolMsgs = body.messages.filter((m) => m.role === 'tool');
      if (toolMsgs.length === 0) {
        step = 1;
        res.write(
          'data: ' +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_ref_1',
                        type: 'function',
                        function: {
                          name: 'find_references',
                          arguments: JSON.stringify({ symbol: 'greetUser' }),
                        },
                      },
                    ],
                  },
                },
              ],
            }) +
            '\n\n',
        );
        res.end(
          'data: ' +
            JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
            '\n\ndata: [DONE]\n\n',
        );
        return;
      }
      if (toolMsgs.length === 1) {
        step = 2;
        res.write(
          'data: ' +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_diag_2',
                        type: 'function',
                        function: {
                          name: 'workspace_diagnostics',
                          arguments: JSON.stringify({ maxItems: 50, includeTsc: false }),
                        },
                      },
                    ],
                  },
                },
              ],
            }) +
            '\n\n',
        );
        res.end(
          'data: ' +
            JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
            '\n\ndata: [DONE]\n\n',
        );
        return;
      }
      res.write(frame({ content: `TOOLS_VERIFIED_${step}` }));
      end(res);
    },
    { trustedRoots: [wsDir] },
  );

  // 1. Direct workspace HTTP endpoints
  const wsRes = await f.api('/api/workspaces');
  assert.equal(wsRes.status, 200);
  assert.equal(wsRes.data.length, 1);
  const wsId = wsRes.data[0].workspaceId;

  const refRes = await f.api(
    `/api/workspaces/${wsId}/findReferences`,
    post({ symbol: 'greetUser', limit: 20 }),
  );
  assert.equal(refRes.status, 200);
  assert.equal(refRes.data.matches.length, 3);
  assert.equal(refRes.data.matches[0].path, 'src/greeter.ts');
  assert.equal(refRes.data.matches[0].isDeclaration, true);

  const diagRes = await f.api(
    `/api/workspaces/${wsId}/diagnostics`,
    post({ maxItems: 50, includeTsc: false }),
  );
  assert.equal(diagRes.status, 200);
  assert.equal(diagRes.data.workspaceId, wsId);
  assert.ok(diagRes.data.items.some((item) => item.path === 'broken.json' && item.severity === 'error'));

  // 2. Agent loop calling eager read-only find_references & workspace_diagnostics tools
  const sessRes = await f.api('/api/sessions', post({ title: '039 IDE tools', workspacePath: wsDir }));
  assert.equal(sessRes.status, 201);
  const turnRes = await f.api(
    `/api/sessions/${sessRes.data.id}/turns`,
    post({ clientTurnId: randomUUID(), text: 'check refs and diagnostics' }),
  );
  assert.equal(turnRes.status, 201);
  const completed = await waitRun(f.api, turnRes.data.run.runId, 'completed');
  assert.equal(completed.status, 'completed');
  assert.equal(step, 2);
});
