import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const execute = promisify(execFile);
export function pickFolder(page, window, folder) {
  return pick(page, window, folder, folder ? 'select' : 'cancel', '选择并授权文件夹');
}
export function saveDiagnosticFile(page, window, file) {
  return pick(page, window, file, file ? 'save' : 'cancel-save', '导出脱敏诊断');
}
export function pickEngine(page, window, file) {
  return pick(page, window, file, file ? 'open-exe' : 'cancel-exe', '选择可执行文件');
}
async function pick(page, window, target, action, button) {
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const handle = window.getNativeWindowHandle();
  const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    fileURLToPath(new URL('./native-picker.ps1', import.meta.url)),
    '-OwnerPid',
    String(process.pid),
    '-OwnerWindow',
    String(hwnd),
    '-Action',
    action,
  ];
  if (target) args.push('-Folder', target);
  const select = execute(powershell, args, { windowsHide: true, timeout: 65000, encoding: 'utf8' });
  await Promise.all([select, page.click(button)]);
}
