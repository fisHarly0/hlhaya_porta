import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  sanitizeAnsiSgrOnly,
  startControlledCheckProcess,
  stripTerminalControlSequences,
} from '../dist/index.js';

async function tempDir(t) {
  const root =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : tmpdir());
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, '034-term-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }));
  return dir;
}

test('sanitizeAnsiSgrOnly 仅保留安全 SGR 色彩码，剥离 OSC/光标转义并脱敏密钥', () => {
  const secret = ['sk', 'proj', 'terminal9876543210abcdef'].join('-');
  const raw =
    '\x1b[32mGREEN_OK\x1b[0m\r\n' +
    '\x1b]0;EvilTitle\x07\x1b[2J\x1b[1;31mRED_ERR\x1b[0m ' +
    secret +
    '\x08\n';
  const sgr = sanitizeAnsiSgrOnly(raw);
  assert.equal(sgr.includes('\x1b[32mGREEN_OK\x1b[0m'), true);
  assert.equal(sgr.includes('\x1b[1;31mRED_ERR\x1b[0m'), true);
  assert.equal(sgr.includes('\x1b]0'), false, '应剥离 OSC 标题修改序列');
  assert.equal(sgr.includes('\x1b[2J'), false, '应剥离清屏非 SGR CSI 序列');
  assert.equal(sgr.includes(secret), false, '应脱敏敏感凭据');

  const plain = stripTerminalControlSequences(sgr);
  assert.equal(plain.includes('\x1b['), false);
  assert.match(plain, /GREEN_OK/);
  assert.match(plain, /RED_ERR/);

  // 回归：凭据紧邻 SGR 转义序列时不得因 'm' 破坏词边界而漏脱敏
  const adjKey = ['sk', 'proj', 'adjacent9876543210abcdef'].join('-');
  const ghPat = 'ghp_' + 'AbCdEf1234567890GhIjKlMnOpQr';
  const bearer = ['Authorization: Bearer secret', 'token', '999'].join('_');
  const sgrWrapped =
    `\x1b[31m${adjKey}\x1b[0m\n` +
    `api_key=\x1b[32mmy_super_secret_val\x1b[0m\n` +
    `\x1b[33m${bearer}\x1b[0m\n` +
    `\x1b[36m${ghPat}\x1b[0m\n` +
    `{"api_key":"\x1b[32m${adjKey}\x1b[0m"}`;
  const redactedSgr = sanitizeAnsiSgrOnly(sgrWrapped);
  for (const leaked of [adjKey, ghPat, 'my_super_secret_val', 'secret_token_999']) {
    assert.equal(redactedSgr.includes(leaked), false, `不得泄露紧邻 SGR 的凭据: ${leaked}`);
  }
  assert.equal(redactedSgr.includes('\x1b[31m[REDACTED:API_KEY]\x1b[0m'), true);
  assert.equal(redactedSgr.includes('\x1b[36m[REDACTED:GITHUB_TOKEN]\x1b[0m'), true);
});

test('interactive 模式支持 writeStdin、标准输入回显、closeStdin EOF 与 \\x03 取消', async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, 'echo.mjs'),
    [
      'console.log("\\x1b[36mREADY_FOR_INPUT\\x1b[0m");',
      'let buf = "";',
      'process.stdin.setEncoding("utf8");',
      'process.stdin.on("data", (chunk) => {',
      '  buf += chunk;',
      '  if (buf.includes("exit-now")) {',
      '    console.log("RECEIVED:" + buf.trim());',
      '    process.exit(0);',
      '  }',
      '});',
      'process.stdin.on("end", () => {',
      '  console.log("EOF_SEEN");',
      '  process.exit(0);',
      '});',
    ].join('\n'),
    'utf8',
  );

  const chunks = [];
  const handle = await startControlledCheckProcess({
    program: process.execPath,
    args: ['echo.mjs'],
    cwd: dir,
    interactive: true,
    preserveAnsiColors: true,
    onStreamChunk: (c) => chunks.push(c),
  });

  // 等待子进程就绪输出
  for (let i = 0; i < 60 && !chunks.some((c) => c.text.includes('READY_FOR_INPUT')); i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(handle.isStdinOpen(), true);

  const secret = ['sk', 'live', 'secretinput1234567890'].join('-');
  handle.writeStdin(`hello ${secret}\n`);
  handle.writeStdin('exit-now\n');

  const res = await handle.done;
  assert.equal(res.status, 'passed');
  assert.equal(res.exitCode, 0);
  assert.match(res.output, /RECEIVED:hello/);
  assert.equal(res.output.includes(secret), false, 'stdin 回显与输出均须脱敏');
  assert.equal(res.ansiOutput.includes('\x1b[36mREADY_FOR_INPUT\x1b[0m'), true);

  // 验证 \x03 立即终止长耗时交互子进程
  await writeFile(
    path.join(dir, 'hang.mjs'),
    'console.log("WAITING"); setInterval(() => {}, 1000);',
    'utf8',
  );
  const hang = await startControlledCheckProcess({
    program: process.execPath,
    args: ['hang.mjs'],
    cwd: dir,
    interactive: true,
  });
  await new Promise((r) => setTimeout(r, 120));
  hang.writeStdin('\x03');
  const cancelRes = await hang.done;
  assert.equal(cancelRes.status, 'cancelled');
});

test('滚动输出窗口在超出上限后持续追踪尾部新日志而不冻结局限内容', async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, 'flood.mjs'),
    [
      'console.log("HEAD_TOKEN_ALPHA");',
      'for (let i = 0; i < 1200; i++) console.log("ROW_" + i + "_" + "Z".repeat(40));',
      'console.log("TAIL_TOKEN_OMEGA");',
    ].join('\n'),
    'utf8',
  );
  const handle = await startControlledCheckProcess({
    program: process.execPath,
    args: ['flood.mjs'],
    cwd: dir,
    maxOutputBytes: 16 * 1024,
  });
  const res = await handle.done;
  assert.equal(res.status, 'passed');
  assert.equal(res.truncated, true);
  assert.match(res.output, /HEAD_TOKEN_ALPHA/);
  assert.match(res.output, /TAIL_TOKEN_OMEGA/);
  assert.match(res.output, /已滚动省略/);
});
