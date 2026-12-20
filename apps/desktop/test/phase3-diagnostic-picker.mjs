import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export function isolateDiagnosticPicker(app, dialog, fixture) {
  const full = path.resolve(fixture);
  assert.ok(path.isAbsolute(full), 'fixture must be an absolute isolated directory');
  assert.notEqual(full.toLowerCase(), path.resolve(homedir()).toLowerCase(), 'fixture must not be host home');
  assert.equal(app.isReady(), false, '必须在 Electron 就绪前隔离系统 Documents');
  const documents = path.join(fixture, 'documents');
  mkdirSync(documents, { recursive: true });
  app.setPath('documents', documents);
  const actual = dialog.showSaveDialog.bind(dialog);
  let opened = 0;
  dialog.showSaveDialog = (owner, options) => {
    assert.ok(owner && !owner.isDestroyed());
    assert.equal(path.dirname(options.defaultPath), documents);
    assert.ok(options.properties.includes('dontAddToRecent'));
    opened++;
    return actual(owner, options);
  };
  return () => assert.equal(opened, 2, '取消和保存均使用夹具 Documents 中的原生保存框');
}
