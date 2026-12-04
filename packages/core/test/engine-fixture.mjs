import { createInterface } from 'node:readline';
import { appendFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
const root = process.cwd(),
  file = path.join(root, '.engine-test-log');
const note = (s) => appendFileSync(file, s + '\n');
if (Object.keys(process.env).some((k) => k.startsWith('HLHAYA_PORTA_'))) process.exit(3);
note('pid ' + process.pid);
const line = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const result = (id, r) => line({ id, result: r });
const notify = (method, p = {}) =>
  line({ method, params: { threadId: 'thread-one', turnId: 'turn-one', ...p } });
let waiting = '';
const done = () => {
  notify('item/agentMessage/delta', { delta: 'engine answer' });
  notify('item/reasoning/summaryTextDelta', { delta: 'reasoning summary' });
  notify('thread/tokenUsage/updated', {
    tokenUsage: { last: { inputTokens: 9, outputTokens: 3, cachedInputTokens: 2 } },
  });
  notify('turn/completed', { turn: { id: 'turn-one', status: 'completed' } });
};
for await (const raw of createInterface({ input: process.stdin })) {
  const q = JSON.parse(raw),
    p = q.params ?? {};
  if (q.method === 'initialize') result(q.id, { userAgent: 'hlhaya_porta/0.153.4 (Windows)' });
  else if (q.method === 'account/read')
    result(q.id, { account: { type: 'chatgpt', email: 'fixture@example.invalid' } });
  else if (q.method === 'config/read') {
    const external = existsSync(path.join(root, '.fixture-external-mcp'));
    result(q.id, {config: {model_provider: 'openai', mcp_servers: external ? {unregistered: {enabled: true}} : {}}});
  }
  else if (q.method === 'thread/start' || q.method === 'thread/resume') {
    note(q.method);
    result(q.id, { thread: { id: 'thread-one' } });
  } else if (q.method === 'turn/start') {
    note('start');
    const text = p.input[0].text;
    if (existsSync(path.join(root, '.record-engine-input')))
      writeFileSync(path.join(root, '.last-engine-input'), text);
    // The local run already exists when a user can click Send Now; the engine's receipt may arrive later.
    if (text === 'wait') await new Promise(resolve => setTimeout(resolve, 180));
    result(q.id, { turn: { id: 'turn-one' } });
    if (p.sandboxPolicy.type !== 'readOnly') process.exit(4);
    if (text === 'file' || text === 'command') {
      waiting = text;
      const item =
        text === 'file'
          ? {
              id: 'a',
              type: 'fileChange',
              changes: [{ path: 'approved.txt', kind: { type: 'add' }, diff: '+hello' }],
            }
          : { id: 'a', type: 'commandExecution' };
      notify('item/started', { item });
      const method =
        text === 'file' ? 'item/fileChange/requestApproval' : 'item/commandExecution/requestApproval';
      line({
        method,
        id: 701,
        params: {
          threadId: 'thread-one',
          turnId: 'turn-one',
          itemId: 'a',
          kind: 'command',
          cwd: root,
          command: process.execPath + ' --version',
        },
      });
    } else if (text === 'wait') {
    } else done();
  } else if (q.id === 701) {
    note('decision ' + q.result.decision);
    if (q.result.decision === 'accept') {
      if (waiting === 'file') writeFileSync(path.join(root, 'approved.txt'), 'hello');
      notify('item/completed', {
        item: { id: 'a', type: waiting === 'file' ? 'fileChange' : 'commandExecution', status: 'completed' },
      });
    }
    done();
  } else if (q.method === 'turn/steer') {
    note('steer ' + p.expectedTurnId);
    if (p.input[0].text === 'closed boundary') {
      line({ id: q.id, error: { code: -32600, message: 'no active turn' } });
      setTimeout(done, 120);
    } else if (p.input[0].text === 'mismatch')
      line({ id: q.id, error: { code: -32000, message: 'stale turn' } });
    else result(q.id, { turnId: 'turn-one' });
  } else if (q.method === 'turn/interrupt') result(q.id, {});
}
