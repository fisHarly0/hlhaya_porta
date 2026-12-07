import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

test(
  '034 正式 Electron 窗口：CodeMirror 6 懒加载编辑保存与检索，以及验证台 ANSI 着色、stdin 交互终端流与高危命令确认',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, '034-editor-terminal');
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await mkdir(path.join(workspace, 'scripts'), { recursive: true });

    const tsFile = path.join(workspace, 'src/demo.ts');
    await writeFile(
      tsFile,
      ['export function greet(name: string): string {', '  return "hi " + name;', '}', ''].join('\n'),
      'utf8',
    );
    await writeFile(
      path.join(workspace, 'scripts/interactive.mjs'),
      [
        'console.log("\\x1b[32mBOOT_GREEN\\x1b[0m \\x1b[31msrc/demo.ts(2,1): warn line\\x1b[0m");',
        'process.stdin.setEncoding("utf8");',
        'process.stdin.on("data", (d) => {',
        '  console.log("GOT_STDIN:" + d.trim());',
        '  if (d.includes("done")) process.exit(0);',
        '});',
      ].join('\n'),
      'utf8',
    );

    const git = (...args) =>
      execFileSync('git', args, { cwd: workspace, stdio: 'pipe', windowsHide: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('add', '.');
    git('commit', '-m', 'init');

    await writeFile(
      path.join(dir, 'editor-terminal-meta.json'),
      JSON.stringify({ workspace, nodePath: process.execPath }),
      'utf8',
    );
    await config({ trustedRoots: [workspace], checkProfiles: [] });

    await runTestElectron(dir, 'phase4-034', 'STAGE_034_PASS');

    const editedText = [
      'export function greet(name: string): string {',
      '  return "hola " + name;',
      '}',
      '',
    ].join('\n');
    assert.equal(await readFile(tsFile, 'utf8'), editedText);
  },
);
