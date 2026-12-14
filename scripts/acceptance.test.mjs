import test from 'node:test';
import assert from 'node:assert/strict';
import { boundaries, missingSections, privateFile } from './acceptance.mjs';

test('empty, placeholder and comment-only sections do not satisfy review', () => {
  const titles = ['目标与验收','改动与风险','验证证据','审查与未验证项','回退与复验'];
  const valid = titles.map(s => '## '+s+'\n已记录实际操作').join('\n');
  assert.deepEqual(missingSections(valid),[]);
  for (const value of ['','<!-- example -->','- [ ]','TODO','不适用']) {
    assert.deepEqual(missingSections(valid.replace('已记录实际操作',value)),[titles[0]]);
  }
  assert.equal(missingSections(null).length,5);
});

test('private material stays out of Git, samples and source names are allowed',()=>{
  for (const p of ['.env','a/.env.local','k/debug.jks','test.ipa','profile.sqlite-wal','id_ed25519','x.P12']) {
    assert.equal(privateFile(p),true,p);
  }
  for (const p of ['.env.example','docs/keys.md','src/Key.java']) assert.equal(privateFile(p),false,p);
});

test('source layers accept public contracts and reject reversed or deep imports',()=>{
  const ui='apps/web/src/Shell.tsx';
  for (const name of ['electron','node:fs','@hlhaya-porta/core','@hlhaya-porta/contracts/src/id','../../../packages/core/src/id']) {
    assert.ok(boundaries(ui,"import type { X } from '"+name+"';").length,name);
  }
  assert.deepEqual(boundaries(ui,"import type { X } from '@hlhaya-porta/contracts';"),[]);
  assert.equal(boundaries('packages/contracts/src/a.ts',"await import('@hlhaya-porta/core')").length,1);
});
