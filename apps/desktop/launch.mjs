import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const prep = fileURLToPath(new URL('../../scripts/prepare-electron.ps1', import.meta.url));
if (process.platform !== 'win32') throw new Error('本阶段桌面端支持 Windows x64。');
const ps = path.join(
  process.env.SystemRoot ?? 'C:/Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);
const binary = await new Promise((resolve, reject) => {
  const child = spawn(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', prep], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let result = '';
  child.stdout.on('data', (b) => (result += b));
  child.on('error', reject);
  child.on('close', (code) => (code ? reject(new Error('Electron 准备失败')) : resolve(result.trim())));
});
const entry = await realpath(new URL('./dist/main.js', import.meta.url));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(binary, [entry], { stdio: 'inherit', env });
child.on('exit', (code) => (process.exitCode = code ?? 1));
