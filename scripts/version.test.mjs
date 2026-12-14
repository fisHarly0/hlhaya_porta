import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validate,plan,order} from './version.mjs';

const current=JSON.parse(readFileSync(new URL('../versions.json',import.meta.url),'utf8'));
test('canonical prereleases and numeric fields',()=>{
  for(const v of ['1.0.0-dev.1','0.5.0-alpha.1','1.0.0-beta.2','1.0.0-rc.12','1.0.0']) order(v);
  for(const v of ['1.0.0-rc1','v1.0.0','1.1.0.2','01.0.0','1.0.0-rc.0']) assert.throws(()=>order(v));
});
test('append only, rebuilds and platform sync',()=>{
  assert.equal(plan(current).size,0);
  for(const platform of Object.keys(current)) {
    const data=structuredClone(current);
    const rows=data[platform], old=rows.at(-1);
    const row={...old,task:'test'};
    rows.push(row);
    assert.throws(()=>validate(data,current));
    row.build++;
    row.version='0.0.0';
    assert.throws(()=>validate(data,current));
    row.version=old.version==='3.2.0-rc1'?'3.2.0-rc.2':old.version;
    validate(data,current);
    row.version=(Number(old.version.split('.')[0])+1)+'.0.0-beta.1';
    const edits=plan(data);
    assert.ok(edits.size);
    assert.equal(plan(data,file=>edits.get(file)??readFileSync(new URL('../'+file,import.meta.url),'utf8')).size,0);
    old.task='rewritten';
    assert.throws(()=>validate(data,current));
  }
});
