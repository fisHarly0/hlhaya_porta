import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {McpService} from '../dist/mcp-service.js';
import {folder,remove} from './util.mjs';

test('Closing a live MCP binding interrupts Git and prevents a queued repo memory write',async(t)=>{
  const root=await folder();
  t.after(()=>remove(root));
  let entered, writes=0;
  const started=new Promise(resolve=>{entered=resolve;});
  const bus={workspace:{root,identity:'owned',verify:async()=>{}},git:{
    history(_limit,_cursor,signal){
      entered();
      return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    },
  }};
  const gateway={routing:()=>({channels:[]}),groups:{cooldowns:()=>[]}};
  const service=new McpService({authorized:()=>bus,token:'test-management-token',gateway,
    memory:{boundContext:async()=>({ctx:{}})},store:{memories:{create:()=>{writes++;}}}});
  t.after(()=>service.close());
  const signal=new AbortController().signal;
  const {bindingId}=await service.open({workspace:root},signal);
  const task=service.call({bindingId,tool:'porta_memory_write',args:{
    scope:'repo',category:'decision',operationId:randomUUID(),content:'save once',
  }},signal);
  await started;
  service.release(bindingId);
  await assert.rejects(task,{code:'MCP_BINDING_EXPIRED'});
  assert.equal(writes,0);
});

test('MCP sanitizes metadata and paths in the returned projection',async(t)=>{
  const root=await folder();
  t.after(()=>remove(root));
  const marker='porta-gw-local-private-proof';
  const bus={workspace:{root,identity:'owned',verify:async()=>{}}};
  const service=new McpService({authorized:()=>bus,token:'test-management-token',
    store:{files:{recent:()=>[{id:'row',actor:'manual-save',relativePath:'notes/'+marker+'.txt',secret:'no output'}]},
      budgets:{view:()=>({limits:[{id:marker}],totals:{}}),cooldowns:()=>[]}},
    switchboard:()=>undefined,gateway:{routing:()=>({channels:[{id:marker}]}),groups:{cooldowns:()=>[]}}});
  t.after(()=>service.close());
  const signal=new AbortController().signal;
  const {bindingId}=await service.open({workspace:root},signal);
  for(const tool of ['porta_overview','porta_file_ledger']){
    const value=await service.call({bindingId,tool,args:{}},signal);
    assert.ok(!JSON.stringify(value).includes(marker));
    assert.ok(!JSON.stringify(value).includes('no output'));
    assert.match(JSON.stringify(value),/REDACTED/);
  }
});
