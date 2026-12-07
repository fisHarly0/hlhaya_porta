import path from 'node:path';
import * as fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const rel = 'src/relay.ts';
export const baseLines = [
  '// DO_NOT_SEND_BEFORE_739',
  'export function forward(auth: string): Record<string, string> {',
  '  const headers: Record<string, string> = {};',
  '  return headers;',
  '}',
  '// DO_NOT_SEND_AFTER_241',
];
export const original = baseLines.join('\n') + '\n';
export const manual = original.replace('= {};', '= { Authorization: auth };');
export const approved = manual.replace('return headers;', 'return { ...headers, "X-Forward": "on" };');
export const invalid = manual.replace('return headers;', 'return 42;');
export const fileBytes = (text) => Buffer.from('\ufeff' + text.replace(/\r?\n/g, '\r\n'));
export const sha = (value) => createHash('sha256').update(value).digest('hex');
export const git = (root, ...args) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: root, windowsHide: true, encoding: 'utf8' },
  ).trim();
export async function makeFileRepo(dir) {
  const a = path.join(dir, 'repo'),
    b = path.join(dir, 'second-worktree');
  await fs.mkdir(path.join(a, 'src'), { recursive: true });
  git(a, 'init', '-b', 'main');
  await fs.writeFile(path.join(a, '.gitattributes'), '* -text\n');
  await fs.writeFile(
    path.join(a, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { noEmit: true, strict: true, types: [], skipLibCheck: true },
      include: ['src/**/*.ts'],
    }),
  );
  await fs.writeFile(path.join(a, rel), fileBytes(original));
  await fs.writeFile(path.join(a, 'neighbor.txt'), 'head\n');
  git(a, 'add', '.');
  git(a, 'commit', '-m', 'fixture auth header baseline');
  git(a, 'worktree', 'add', '-b', 'second', b, 'HEAD');
  await fs.writeFile(
    path.join(b, rel),
    fileBytes(original.replace('DO_NOT_SEND_AFTER_241', 'SECOND_WORKTREE')),
  );
  await fs.writeFile(path.join(a, 'neighbor.txt'), 'staged\n');
  git(a, 'add', 'neighbor.txt');
  await fs.writeFile(path.join(a, 'neighbor.txt'), 'neighbor dirty\n');
  await fs.mkdir(path.join(a, 'many'));
  await Promise.all(
    Array.from({ length: 135 }, (_, i) =>
      fs.writeFile(path.join(a, 'many', String(i).padStart(3, '0') + '.txt'), 'x'),
    ),
  );
  for (const [name, bytes] of [
    ['mixed.txt', 'first\nsecond\r\nthird'],
    ['unsupported.txt', Buffer.from([255, 254, 65, 0])],
    ['binary.bin', Buffer.from([0, 52, 80])],
    ['large.txt', Buffer.alloc(1024 * 1024 + 1, 65)],
  ])
    await fs.writeFile(path.join(a, name), bytes);
  return {
    a,
    b,
    head: git(a, 'rev-parse', 'HEAD'),
    tsc: await fs.realpath(
      fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url)),
    ),
  };
}

export function fixtureUpstream(root, evidence) {
  const route = async (req) => {
    const last = req.messages.at(-1);
    const content = last.content;
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    if (last.role === 'tool') {
      evidence.tools.push({ call: last.tool_call_id, content });
      const location = last.tool_call_id === 'CREATE_PROPOSAL' ? ' new-note.txt:1' : '';
      return { answer: 'RESULT_' + last.tool_call_id + location };
    }
    if (text.includes('QUOTE_SELECTION_PASS')) {
      evidence.selections.push(text);
      return { answer: 'SELECTION_RECEIVED' };
    }
    const routes = [
      'FIND_HEADER',
      'OLD_PROPOSAL',
      'NEW_PROPOSAL',
      'CREATE_PROPOSAL',
      'CHECK_VALID',
      'CHECK_INVALID',
      'STALE_SELECTION',
      'CROSS_ROOT_SELECTION',
    ];
    const op = routes.find((route) => text.includes(route));
    evidence.actions.push(op ?? 'UNKNOWN');
    if (op === 'FIND_HEADER') return { answer: '请核对 src/relay.ts:4 的鉴权头传递。' };
    if (op === 'OLD_PROPOSAL' || op === 'NEW_PROPOSAL') {
      return {
        id: op,
        tool: 'propose_file',
        args: {
          file: rel,
          replacement: op === 'OLD_PROPOSAL' ? manual : approved,
          expectedHash: sha(await fs.readFile(path.join(root, rel))),
        },
      };
    }
    if (op === 'CREATE_PROPOSAL')
      return {
        id: op,
        tool: 'propose_file',
        args: { file: 'new-note.txt', replacement: 'new from model\n', expectedHash: null },
      };
    if (op === 'CHECK_VALID' || op === 'CHECK_INVALID')
      return { id: op, tool: 'propose_check', args: { profileId: 'typecheck' } };
    throw new Error('不应收到的额外模型调用 ' + op);
  };
  return async (req, res) => {
    try {
      let body = '';
      for await (const part of req) body += part;
      if (req.headers.authorization !== 'Bearer files-fixture') throw new Error('Fixture auth');
      const result = await route(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const frame = (delta, finish_reason) =>
        'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n';
      res.end(
        (result.tool
          ? frame(
              {
                tool_calls: [
                  {
                    index: 0,
                    id: result.id,
                    function: { name: result.tool, arguments: JSON.stringify(result.args) },
                  },
                ],
              },
              'tool_calls',
            )
          : frame({ content: result.answer }, 'stop')) + 'data: [DONE]\n\n',
      );
    } catch (e) {
      evidence.failures.push(e.message);
      res.destroy();
    }
  };
}
