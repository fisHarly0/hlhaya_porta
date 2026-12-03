import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { reviewEngineItem } from '../dist/engine-approvals.js';
import { folder, remove } from './util.mjs';

test('官方命令审批仅接受同工作区的准确登记项，临时批准绝不采纳持久规则', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const program = process.execPath;
  const bus = await CapabilityBus.open(root, path.join(root, 'blobs'), [
    {id: 'version', label: '运行时版本', program, args: ['--version']},
  ]);
  const plain = (program.includes(' ') ? '& "' + program + '"' : program) + ' --version';
  const shell = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const command = process.platform === 'win32' ? JSON.stringify(shell) + ' -Command ' + JSON.stringify(plain) : plain;
  const item = {type: 'commandExecution', command};
  const event = {
    method: 'item/commandExecution/requestApproval',
    params: {command, kind: 'command', cwd: bus.workspace.root, proposedExecpolicyAmendment: [program]},
  };
  const approval = await reviewEngineItem(bus, event, item);
  assert.equal(approval.info.kind, 'shell-exec');
  assert.deepEqual(approval.info.payload, {engine: 'codex-app-server', program, args: ['--version'], cwd: bus.workspace.root});
  assert.equal(await approval.verify(), true);
  for (const changes of [
    {command: command + ' extra'}, {cwd: path.dirname(bus.workspace.root)}, {kind: 'stdin'},
    {networkApprovalContext: {host:'localhost'}}, {proposedNetworkPolicyAmendments:[{}]},
  ]) {
    const params = {...event.params, ...changes};
    assert.equal(await reviewEngineItem(bus, {...event, params}, {...item, command: params.command}), undefined);
  }
  assert.equal(await reviewEngineItem(bus, event, {...item, command: 'unregistered'}), undefined);
});
