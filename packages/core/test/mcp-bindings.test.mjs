import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir, rename} from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {fixture, folder, post, remove} from './util.mjs';

test('MCP bindings constrain every call to the granted directory and isolate session visibility',async(t)=>{
  const parent=await folder();
  t.after(()=>remove(parent));
  const personal=path.join(parent,'personal'), client=path.join(parent,'customer');
  await Promise.all([mkdir(personal),mkdir(client)]);
  const {api,up,token,databaseFile}=await fixture(t,()=>assert.fail('unexpected upstream request'),{
    trustedRoots:[personal,client],workspacePolicies:[{root:client,clientProjectIsolated:true}],
  });
  const open=workspace=>api('/api/mcp/open',post({workspace}));
  const invoke=(bindingId,tool,args={})=>api('/api/mcp/call',post({bindingId,tool,args}));
  assert.equal((await open(parent)).status,403);
  assert.equal((await open('relative')).status,400);
  assert.equal((await api('/api/mcp/open',post({workspace:personal,token}))).status,400);
  const a=(await open(personal)).data.bindingId, b=(await open(client)).data.bindingId;
  const unbound=(await open()).data.bindingId;
  assert.equal((await invoke(unbound,'porta_file_ledger')).status,403);
  assert.equal((await invoke(a,'porta_file_ledger',{relativePath:'../other'})).status,400);
  assert.equal((await invoke(b,'porta_session_summaries',{workspace:personal})).status,400);
  const create=async(workspacePath,title)=>(await api('/api/sessions',post({workspacePath,title}))).data.id;
  const sid=await create(personal,'Private'), customer=await create(client,'Customer '+token);
  const args={scope:'global-user',category:'decision',content:'private global fact',operationId:randomUUID()};
  assert.equal((await invoke(a,'porta_memory_write',args)).status,200);
  assert.equal((await invoke(a,'porta_memory_write',args)).status,200);
  const own=(await invoke(a,'porta_memory_search')).data;
  assert.deepEqual(own.items.map(m=>m.content),['private global fact']);
  assert.equal((await invoke(b,'porta_memory_write',{...args,operationId:randomUUID()})).status,403);
  assert.deepEqual((await invoke(b,'porta_memory_search',{includeGlobalUser:true})).data.items,[]);
  const denied=[sid,randomUUID()];
  for(const sessionId of denied) assert.equal((await invoke(b,'porta_memory_search',{sessionId})).error.code,'SESSION_OUTSIDE_WORKSPACE');
  assert.equal((await invoke(b,'porta_memory_write',{...args,scope:'session',operationId:randomUUID()})).status,400);
  assert.equal((await invoke(b,'porta_memory_write',{...args,scope:'session',sessionId:customer,
    content:'customer fact',operationId:randomUUID()})).status,200);
  assert.deepEqual((await invoke(b,'porta_memory_search',{sessionId:customer})).data.items.map(m=>m.content),['customer fact']);
  // Persisted native reviews from an earlier process carry their original workspace identity.
  const db=new DatabaseSync(databaseFile);
  try {
    const workspace=(await api('/api/sessions/'+customer)).data.workspaceId;
    const save=db.prepare('INSERT INTO native_tasks VALUES(?,?,?,?)');
    const task=randomUUID();
    save.run(task,task,customer,JSON.stringify({workspaceKey:workspace,
      deliveries:[{verdict:'pass',reason:'accepted; password="local review marker"'}]}));
    const other=randomUUID();
    save.run(other,other,customer,JSON.stringify({workspaceKey:'old-worktree-id',
      deliveries:[{verdict:'rework',reason:'different-root'}]}));
  } finally {db.close();}
  const summaries=(await invoke(b,'porta_session_summaries')).data.sessions;
  assert.deepEqual(summaries.map(s=>s.id),[customer]);
  assert.deepEqual((await invoke(b,'porta_session_summaries',{query:'local review marker'})).data.sessions,[]);
  assert.match(summaries[0].review,/pass/);
  assert.doesNotMatch(summaries[0].review,/local review marker|different-root/);
  assert.doesNotMatch(summaries[0].title,new RegExp(token));
  const overview=await invoke(unbound,'porta_overview');
  assert.equal(overview.data.sqlite,'ready');
  assert.ok(!JSON.stringify(overview).includes(token));
  assert.ok(!JSON.stringify(overview).includes(personal));
  await rename(client,path.join(parent,'moved'));
  await mkdir(client);
  assert.notEqual((await invoke(b,'porta_schedules_pending')).status,200);
  assert.equal((await api('/api/mcp/close',post({bindingId:a}))).status,200);
  assert.equal((await invoke(a,'porta_overview')).status,403);
  assert.equal(up.requests.length,0);
});
