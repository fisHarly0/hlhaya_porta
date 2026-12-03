import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { verifyExited } from './process-check.mjs';
export async function runTestElectron(dir, scenario, marker, stageLayout) {
  let binary = execFileSync(
    path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      fileURLToPath(new URL('../../../scripts/prepare-electron.ps1', import.meta.url)),
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  let entry = await realpath(fileURLToPath(new URL('../dist/main.js', import.meta.url)));
  if (stageLayout) ({ binary, entry } = await stageLayout(binary, entry));
  const env = {
    ...process.env,
    PORTA_FIXTURE_DIR: dir,
    PORTA_INTEGRATION: scenario,
    PORTA_SHELL_ENTRY: entry,
  };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(binary, [fileURLToPath(new URL('./electron-runner.mjs', import.meta.url))], {
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '',
    errors = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    errors += chunk;
  });
  const timer = setTimeout(() => child.kill(), 300000);
  try {
    const [code] = await once(child, 'close');
    assert.ok(
      code === 0 && output.includes(marker),
      'Electron ' + code + ' ' + (output + errors).slice(-5500),
    );
    return { output, pids: await verifyExited(output) };
  } finally {
    clearTimeout(timer);
  }
}
