import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {createServer as viteServer} from 'vite';
import { fixture, frame, end, until } from '../../../packages/core/test/util.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

async function modules(t) {
  const base = resolveTestRoot("tests");
  await mkdir(base, {recursive:true});
  const dir = await mkdtemp(path.join(base,'web-retry-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const vite = await viteServer({configFile:false,cacheDir:dir, server:{middlewareMode:true,hmr:{server:httpServer()},watch:null},
    optimizeDeps:{noDiscovery:true,include:[]}});
  t.after(()=>vite.close());
  return vite;
}

test('HTTP 已受理但回执断开：重建客户端后重试 turn 和队列均复用原 POST', async t => {
  const vite = await modules(t);
  const {submissionStore} = await vite.ssrLoadModule('/src/zones/chat/hooks/pending-submissions.ts');
  const {portaClient: api} = await vite.ssrLoadModule('/src/shared/daemon-client.ts');
  let running;
  const {daemon,token,up} = await fixture(t,(res,_,n)=>{
    res.writeHead(200);res.write(frame({content:'started'}));
    if(n===1) running=res;else end(res);
  }, {useDefaultRelayTimeouts:true});
  const posts = {turns:[],queue:[]};
  let dropGet=false;
  const proxy=httpServer(async(req,res)=>{
    try {
      const chunks=[];
      for await(const chunk of req) chunks.push(chunk);
      const body=Buffer.concat(chunks);
      const upstream=await fetch(daemon.url+req.url,{method:req.method,
        headers:{'X-Porta-Token':req.headers['x-porta-token'],'Content-Type':'application/json'},
        body:req.method==='GET'?undefined:body});
      const bytes=await upstream.text();
      const route=req.url.split('/').at(-1);
      if(req.method==='POST' && Object.hasOwn(posts,route)){
        posts[route].push(JSON.parse(body.toString('utf8')));
        if(posts[route].length===1 && upstream.ok){res.destroy();return;}
      }
      if(req.method==='GET' && dropGet){dropGet=false;res.destroy();return;}
      res.writeHead(upstream.status,{'Content-Type':'application/json'});res.end(bytes);
    }catch{res.destroy();}
  });
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  t.after(async()=>{proxy.closeAllConnections();await new Promise(r=>proxy.close(r));});
  const cfg={mode:'live',baseUrl:'http://127.0.0.1:'+proxy.address().port,bootToken:token};
  const session=await api.createSession(cfg,{title:'recover'});
  const values=new Map();
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let client=submissionStore(storage);
  const turn={kind:'turn',payload:{text:'one',model:'original',enableReasoning:true}};
  await assert.rejects(client.submit(cfg,session.id,turn));
  const id=client.get(cfg,session.id).request.payload.clientTurnId;
  assert.equal(client.get(cfg,session.id).sending,false);
  client=submissionStore(storage);
  assert.equal(await client.submit(cfg,session.id,{kind:'turn',payload:{text:'accidental new run'}}),undefined);
  const accepted=await client.submit(cfg,session.id);
  assert.equal(accepted.run.clientTurnId,id);
  assert.equal(client.get(cfg,session.id),undefined);
  assert.deepEqual(posts.turns,[{...turn.payload,clientTurnId:id},{...turn.payload,clientTurnId:id}]);
  dropGet=true;
  await assert.rejects(api.fetchSession(cfg,session.id));
  assert.equal(await client.submit(cfg,session.id),undefined);
  assert.equal((await api.fetchSession(cfg,session.id)).runs.length,1);
  await t.waitFor(() => assert.ok(running, 'Awaiting the first upstream stream'), {timeout:45_000});
  const firstRun=await api.getRun(cfg,accepted.run.runId);
  assert.equal(firstRun.status,'running',firstRun.errorCode);
  const queue={kind:'queue',payload:{text:'queued',sendNow:false}};
  await assert.rejects(client.submit(cfg,session.id,queue));
  client=submissionStore(storage);
  const queued=await client.submit(cfg,session.id);
  assert.equal(queued.item.clientTurnId,posts.queue[0].clientTurnId);
  assert.deepEqual(posts.queue[0],posts.queue[1]);
  assert.equal(queued.item.state,'queued');
  assert.equal((await api.listQueue(cfg,session.id)).length,1);
  end(running);
  const final=await t.waitFor(async()=>{
    const state=await api.fetchSession(cfg,session.id);
    assert.equal(state.runs.length,2);
    assert.equal(state.activeRunId,undefined);
    return state;
  }, {timeout:45_000});
  assert.deepEqual(final.runs.map(r=>r.status),['completed','completed']);
  assert.deepEqual(final.runs.map(r=>r.clientTurnId),[id,queued.item.clientTurnId]);
  assert.equal(up.requests.length,2);
});

test('密集 SSE 文本帧合并读取会话，终态快照含全部文本', async t => {
  const vite = await modules(t);
  const {watchRun} = await vite.ssrLoadModule('/src/zones/chat/hooks/watch-run.ts');
  const {portaClient: api} = await vite.ssrLoadModule('/src/shared/daemon-client.ts');
  let upstream;
  const {daemon,token} = await fixture(t,res=>{
    res.writeHead(200);
    res.write(frame({content:'begin'}));
    upstream=res;
  });
  const cfg={mode:'live',baseUrl:daemon.url,bootToken:token};
  const session=await api.createSession(cfg,{title:'rate'});
  const {run}=await api.createTurn(cfg,session.id,{text:'stream',clientTurnId:crypto.randomUUID()});
  await until(()=>upstream);
  const abort=new AbortController();
  t.after(()=>abort.abort());
  const snapshots=[];
  const watching=watchRun(cfg,run.runId,abort.signal,async()=>{
    const snap=await api.fetchSession(cfg,session.id);
    snapshots.push(snap);
    return snap;
  },()=>{});
  await until(()=>snapshots.length);
  const start=performance.now(), initial=snapshots.length;
  for(let i=0;i<80;i++){
    upstream.write(frame({content:'x'}));
    await new Promise(r=>setTimeout(r,5));
  }
  end(upstream);
  await watching;
  assert.ok(snapshots.length-initial <= Math.ceil((performance.now()-start)/100)+3);
  const final=snapshots.at(-1);
  assert.equal(final.runs.at(-1).status,'completed');
  assert.equal(final.messages.at(-1).parts.filter(p=>p.type==='text').map(p=>p.text).join(''),'begin'+'x'.repeat(80));
});
