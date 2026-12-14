import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(resolve(root,name),'utf8');
const stages = ['dev','alpha','beta','rc','stable'];
const format = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(dev|alpha|beta|rc)\.([1-9]\d*))?$/;

export function order(version) {
  assert.equal(typeof version,'string');
  const match = format.exec(version);
  assert.ok(match && match[0] === version,'版本格式错误 '+version);
  const [,major,minor,patch,stage='stable',n='0'] = match;
  const key = [+major,+minor,+patch,stages.indexOf(stage),+n];
  assert.ok(key.every(Number.isSafeInteger),'版本数字超限');
  return key;
}

const initial = {"desktop":[{"version":"3.2.0-rc1","build":1,"task":"045"}]};

export function validate(data, base=initial) {
  assert.deepEqual(Object.keys(data).sort(),Object.keys(initial).sort(),'平台不匹配');
  for (const platform of Object.keys(initial)) {
    const rows=data[platform];
    assert.ok(Array.isArray(rows));
    for (const history of [initial[platform],base[platform]]) {
      assert.deepEqual(rows.slice(0,history.length),history,'禁止改写已有记录 '+platform);
    }
    let previous, last=0;
    for (const [index,row] of rows.entries()) {
      const {version,build,task}=row;
      const key=order(index===0?'3.2.0-rc.1':version);
      const limit={desktop:65535,android:2100000000,ios:999999999}[platform];
      assert.ok(Number.isSafeInteger(build) && build>last && build<=limit,'构建号须递增且在范围内');
      assert.ok(typeof task==='string' && task.trim(),'缺任务编号或引用');
      if (platform==='desktop') assert.ok(key.slice(0,3).every(n=>n<=65535),'Windows 版本超限');
      const diff=previous && key.findIndex((n,i)=>n!==previous[i]);
      if (previous && diff!==-1) assert.ok(key[diff]>previous[diff],'产品版本倒退');
      previous=key;
      last=build;
    }
  }
}

export function plan(data,readText=read) {
  validate(data);
  const edits=new Map();
  function replace(file,pattern,value,count=1) {
    const text=edits.get(file)??readText(file);
    let hits=0;
    const output=text.replace(pattern,()=>{ hits++; return value; });
    assert.equal(hits,count,'声明数量异常 '+file);
    if(output!==text) edits.set(file,output);
  }
  const {version}=data.desktop.at(-1);
  replace('VERSION',/^[^\r\n]+/,version);
  const packages=execFileSync('git',['ls-files','-z','--','package.json','apps/*/package.json','packages/*/package.json'],
    {cwd:root,encoding:'utf8'}).split('\0').filter(p=>/^(?:(?:apps|packages)\/[^/]+\/)?package\.json$/.test(p));
  assert.ok(packages.includes('package.json'));
  for(const file of packages) {
    replace(file,/"version":\s*"[^"]+"/,'"version": "'+version+'"');
    assert.equal(JSON.parse(edits.get(file)??readText(file)).version,version,file);
  }
  return edits;
}

function baseline() {
  const event=process.env.GITHUB_EVENT_NAME;
  let ref=process.argv[2]==='--base' ? process.argv[3] : 'HEAD';
  if (['pull_request','push'].includes(event)) {
    const payload=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
    ref=event==='pull_request'?payload.pull_request.base.sha:payload.before;
    assert.match(ref,/^[a-f0-9]{40}$/);
    if (/^0+$/.test(ref)) return initial;
  }
  assert.match(ref,/^(HEAD|[0-9a-f]{7,40})$/);
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'});
  if(!git('ls-tree','--name-only',ref,'--','versions.json').trim()) return initial;
  return JSON.parse(git('show',ref+':versions.json'));
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const data=JSON.parse(read('versions.json'));
  validate(data,baseline());
  const edits=plan(data);
  if(process.argv[2]==='--sync') {
    for(const [name,text] of edits) writeFileSync(resolve(root,name),text);
  } else {
    assert.equal(edits.size,0,'版本未同步 '+[...edits.keys()].join(', '));
  }
  console.log('PASS 版本及构建记录',Object.keys(data).join(', '));
}
