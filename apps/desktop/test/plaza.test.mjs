import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {authorize, issuer, scope} from '../dist/plaza-login.js';
import {PlazaSession, plazaCommand} from '../dist/plaza.js';

test('preload publishes only the plaza command, with no raw IPC or bearer accessor',()=>{
  let exposed;
  const electron={
    contextBridge:{exposeInMainWorld(name,value){assert.equal(name,'porta');exposed=value;}},
    ipcRenderer:{on(){},invoke:(...args)=>args}
  };
  runInNewContext(readFileSync(new URL('../assets/preload.cjs',import.meta.url),'utf8'),{
    require:name=>{assert.equal(name,'electron');return electron;}
  });
  assert.ok(Object.isFrozen(exposed));
  const cmd={action:'login'};
  assert.deepEqual(exposed.plaza(cmd),['porta:plaza',cmd]);
  assert.deepEqual(Object.keys(exposed).filter(k=>/plaza|token|bearer|^invoke$/i.test(k)),['plaza','remoteBridgeSaveToken']);
});

const key='x'.repeat(64);
const group=(id,model)=>({id,name:'组 '+id,rate_multiplier:2,user_rate_multiplier:0,models:[{name:model,fixed_sale_rate:0.15}],extra:key});
const view=()=>({sub:'person',groups:[group(2,'shared'),group(3,'beta/text')],report:{mode:'unrestricted',unit:'CNY',balance:9}});
const auth={code:'a'.repeat(32),redirect_uri:'http://127.0.0.1:1234/porta/callback',code_verifier:'a'.repeat(43)};
function fixture(t) {
  const calls=[];
  const state={now:1, catalog:view(), chat:()=>Response.json({choices:[{message:{content:'OK'},finish_reason:'stop'}]})};
  const send=async(url,options)=>{
    calls.push([url,options]);
    assert.equal(options.redirect,'error'); assert.equal(options.credentials,'omit'); assert.equal(new URL(url).origin,issuer);
    if(url.endsWith('/oauth/token')) {
      assert.equal(options.body.get('code'),auth.code); assert.equal(options.body.get('client_id'),'porta-desktop');
      return Response.json({access_token:key,scope,expires_in:60,sub:'person',token_type:'Bearer'});
    }
    if(url.endsWith('/oauth/revoke')){assert.equal(options.body.get('token'),key);return new Response('');}
    assert.equal(options.headers.Authorization,'Bearer '+key);
    if(url.endsWith('/porta/model-plaza')) return Response.json(state.catalog);
    assert.ok(url.endsWith('/porta/chat/completions'));
    return state.chat();
  };
  const session=new PlazaSession(()=>{},send,async()=>auth,()=>state.now);
  t.after(()=>session.close());
  return {calls,state,run:cmd=>session.run(cmd)};
}
const ask=(session,groupId=2,model='shared')=>({action:'ask',session,groupId,model,text:'hi'});
test('system-browser flow only accepts exact callback, issuer, state and S256 proof',async()=>{
  let challenge;
  const grant=await authorize(async url=>{
    const req=new URL(url);
    assert.equal(req.origin,issuer);assert.equal(req.pathname,'/oauth/authorize');
    assert.equal(req.searchParams.get('code_challenge_method'),'S256');
    challenge=req.searchParams.get('code_challenge');
    const cb=new URL(req.searchParams.get('redirect_uri'));
    cb.searchParams.set('iss',issuer); cb.searchParams.set('code',auth.code); cb.searchParams.set('state','wrong');
    assert.equal((await fetch(cb)).status,400);
    cb.searchParams.set('state',req.searchParams.get('state'));
    assert.equal((await fetch(cb.href+'&iss=wrong')).status,400);
    assert.equal((await fetch(cb)).status,200);
  },AbortSignal.timeout(5000));
  assert.equal(grant.code,auth.code);
  assert.equal(createHash('sha256').update(grant.code_verifier).digest('base64url'),challenge);
});
test('renderer has no grant, URL, history or group override; changing groups drops earlier turns',async t=>{
  const {calls,run}=fixture(t);
  const ready=await run({action:'login'}),id=ready.session;
  assert.equal(ready.report.balance,9);assert.equal(ready.report.unit,'CNY');
  assert.equal(ready.groups[0].models[0].fixed_sale_rate,0.15);assert.equal(ready.groups[0].user_rate_multiplier,0);
  assert.ok(!JSON.stringify(ready).includes(key));
  for(const extra of [{url:issuer},{messages:[]},{group_id:3},{key},{groupId:1.1}])
    assert.equal(plazaCommand.safeParse({...ask(id),...extra}).success,false);
  assert.equal((await run(ask(id,3))).kind,'error');assert.equal(calls.length,2);
  for (const cmd of [ask(id),ask(id),ask(id,3,'beta/text')]) assert.equal((await run(cmd)).text,'OK');
  const bodies=calls.slice(2).map(x=>JSON.parse(x[1].body));
  assert.deepEqual(bodies.map(x=>[x.group_id,x.messages.length]),[[2,1],[2,3],[3,1]]);
  assert.deepEqual(await run({action:'logout'}),{kind:'closed',revoked:true});
  assert.equal((await run(ask(id))).kind,'closed');
});
test('expired, switched or duplicate catalog cannot be used',async t=>{
  for(const change of [s=>s.catalog.sub='another',s=>s.catalog.groups.push(group(2,'x')),s=>s.now+=60000]) {
    const {state,run,calls}=fixture(t);
    const {session}=await run({action:'login'});
    change(state);
    assert.notEqual((await run({action:'refresh',session})).kind,'ready');
    assert.equal((await run(ask(session))).kind,'closed');
    assert.ok(!calls.some(([u])=>u.includes('chat')));
  }
});
test('revoked group, incomplete response and logout during generation never retry or commit',async t=>{
  const {state,run,calls}=fixture(t);
  const {session}=await run({action:'login'});
  state.catalog.groups.pop();
  await run({action:'refresh',session});
  assert.equal((await run(ask(session,3,'beta/text'))).kind,'error');
  state.chat=()=>Response.json({choices:[{finish_reason:'length',message:{content:'truncated'}}]});
  assert.equal((await run(ask(session))).kind,'error');
  const deferred=Promise.withResolvers();
  state.chat=()=>deferred.promise;
  const pending=run(ask(session));
  await run({action:'logout'});
  deferred.resolve(Response.json({choices:[{finish_reason:'stop',message:{content:'late'}}]}));
  assert.equal((await pending).kind,'closed');
  assert.equal(calls.filter(([u])=>u.includes('chat')).length,2);
});
test('403 closes session without exposing upstream content or trying another group',async t=>{
  const {state,run}=fixture(t);
  const {session}=await run({action:'login'});
  state.chat=()=>new Response(key,{status:403});
  const result=await run(ask(session));
  assert.equal(result.denied,true);
  assert.ok(!JSON.stringify(result).includes(key));
  assert.equal((await run(ask(session))).kind,'closed');
});

function sseResponse(chunks) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
  );
}

test('preload exposes desktopUpdate and dispatches porta:plaza-delta without extra plaza bridge keys', () => {
  let exposed;
  const ipcListeners = new Map();
  const dispatched = [];
  const electron = {
    contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'porta'); exposed = value; } },
    ipcRenderer: {
      on(channel, fn) { ipcListeners.set(channel, fn); },
      invoke: (...args) => args,
    },
  };
  runInNewContext(readFileSync(new URL('../assets/preload.cjs', import.meta.url), 'utf8'), {
    require: (name) => { assert.equal(name, 'electron'); return electron; },
    window: { dispatchEvent(ev) { dispatched.push(ev); } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  });
  assert.deepEqual(exposed.desktopUpdate({ action: 'check' }), ['porta:desktopUpdate', { action: 'check' }]);
  assert.deepEqual(
    Object.keys(exposed).filter((k) => /plaza|token|bearer|^invoke$/i.test(k)),
    ['plaza', 'remoteBridgeSaveToken'],
  );
  const onDelta = ipcListeners.get('porta:plaza-delta');
  assert.equal(typeof onDelta, 'function');
  onDelta({}, { session: 's1', requestId: 'r1', delta: '你好' });
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].type, 'porta:plaza-delta');
  assert.deepEqual(dispatched[0].detail, { session: 's1', requestId: 'r1', delta: '你好' });
});

test('SSE streaming emits ordered deltas, falls back to JSON, and rejects truncated streams', async (t) => {
  const deltas = [];
  const calls = [];
  const state = {
    now: 1,
    catalog: view(),
    chat: () =>
      sseResponse([
        'data: {"choices":[{"index":0,"delta":{"content":"你好，"}}]}\n\n',
        'data: {"choices":[{"index":0,"delta":{"content":"世界！"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ]),
  };
  const send = async (url, options) => {
    calls.push([url, options]);
    if (url.endsWith('/oauth/token')) {
      return Response.json({ access_token: key, scope, expires_in: 60, sub: 'person', token_type: 'Bearer' });
    }
    if (url.endsWith('/oauth/revoke')) return new Response('');
    if (url.endsWith('/porta/model-plaza')) return Response.json(state.catalog);
    return state.chat();
  };
  const session = new PlazaSession(() => {}, send, async () => auth, () => state.now, (ev) => deltas.push(ev));
  t.after(() => session.close());

  const ready = await session.run({ action: 'login' });
  assert.equal(ready.kind, 'ready');

  // 1. Multi-chunk SSE stream
  const ans1 = await session.run({
    action: 'ask',
    session: ready.session,
    groupId: 2,
    model: 'shared',
    text: 'hello',
    stream: true,
    requestId: 'req-sse-1',
  });
  assert.deepEqual(ans1, { kind: 'answer', text: '你好，世界！' });
  assert.deepEqual(deltas, [
    { session: ready.session, requestId: 'req-sse-1', delta: '你好，' },
    { session: ready.session, requestId: 'req-sse-1', delta: '世界！' },
  ]);
  const chatBody = JSON.parse(calls.at(-1)[1].body);
  assert.equal(chatBody.stream, true);

  // 2. JSON fallback when upstream ignores stream:true
  deltas.length = 0;
  state.chat = () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'fallback json' } }] });
  const ans2 = await session.run({
    action: 'ask',
    session: ready.session,
    groupId: 2,
    model: 'shared',
    text: 'second',
    stream: true,
    requestId: 'req-json-2',
  });
  assert.deepEqual(ans2, { kind: 'answer', text: 'fallback json' });
  assert.deepEqual(deltas, [{ session: ready.session, requestId: 'req-json-2', delta: 'fallback json' }]);
  assert.equal(JSON.parse(calls.at(-1)[1].body).messages.length, 3);

  // 3. Truncated SSE stream (finish_reason: length) must not commit turn
  state.chat = () =>
    sseResponse([
      'data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":"length"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  const trunc = await session.run({
    action: 'ask',
    session: ready.session,
    groupId: 2,
    model: 'shared',
    text: 'cut off',
    stream: true,
    requestId: 'req-trunc',
  });
  assert.equal(trunc.kind, 'error');
  assert.equal(trunc.denied, false);

  // Next request should still have 5 messages (2 prior completed turns + current user), NOT 7
  state.chat = () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] });
  assert.equal((await session.run(ask(ready.session))).kind, 'answer');
  assert.equal(JSON.parse(calls.at(-1)[1].body).messages.length, 5);
});

test('cancel aborts in-flight SSE stream without closing session, committing turns, or emitting late deltas', async (t) => {
  const deltas = [];
  const calls = [];
  let streamCtrl;
  const firstChunkSent = Promise.withResolvers();
  const enc = new TextEncoder();

  const send = async (url, options) => {
    calls.push([url, options]);
    if (url.endsWith('/oauth/token')) {
      return Response.json({ access_token: key, scope, expires_in: 60, sub: 'person', token_type: 'Bearer' });
    }
    if (url.endsWith('/oauth/revoke')) return new Response('');
    if (url.endsWith('/porta/model-plaza')) return Response.json(view());
    if (calls.filter(([u]) => u.includes('chat')).length === 1) {
      return new Response(
        new ReadableStream({
          start(controller) {
            streamCtrl = controller;
            controller.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"前半段"}}]}\n\n'));
            firstChunkSent.resolve();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'after-cancel-ok' } }] });
  };

  const session = new PlazaSession(() => {}, send, async () => auth, () => 1, (ev) => deltas.push(ev));
  t.after(() => session.close());

  const ready = await session.run({ action: 'login' });
  const inFlight = session.run({
    action: 'ask',
    session: ready.session,
    groupId: 2,
    model: 'shared',
    text: 'long prompt',
    stream: true,
    requestId: 'req-cancel-1',
  });

  await firstChunkSent.promise;
  // Wait briefly until first delta is observed
  for (let i = 0; i < 20 && deltas.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(deltas.length, 1);

  const cancelRes = await session.run({ action: 'cancel', session: ready.session });
  assert.deepEqual(cancelRes, { kind: 'answer', text: '' });

  // Attempt to push a late chunk after cancel — must never leak to onDelta
  try {
    streamCtrl?.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"late"}}]}\n\n'));
  } catch {
    // stream already cancelled
  }

  const askRes = await inFlight;
  assert.deepEqual(askRes, { kind: 'error', denied: false, message: '已停止生成。' });
  assert.equal(deltas.length, 1);

  // Session stays alive and prior cancelled turn was NOT committed
  const followUp = await session.run(ask(ready.session));
  assert.deepEqual(followUp, { kind: 'answer', text: 'after-cancel-ok' });
  assert.equal(JSON.parse(calls.at(-1)[1].body).messages.length, 1);
});
