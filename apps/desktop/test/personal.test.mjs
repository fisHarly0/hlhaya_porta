import assert from 'node:assert/strict';
import test from 'node:test';
import { PersonalSession, dateAt, parseReport, personalCommand } from '../dist/personal.js';

const end='2026-12-14';
const report={mode:'unrestricted',isValid:true,balance:0,remaining:4,
  daily_usage:[{date:end,requests:9,total_tokens:94,cost:24,actual_cost:0.003}],
  model_stats:[{model:'fixture-model',requests:2,cost:42}]};
const catalog={data:[{id:'fixture-model'},{id:'fixture-model'}]};
const authorize=(client,key='fixture-A')=>client.run({action:'authorize',key});

test('Taipei day boundaries, key limits, subscription, negative wallet, omitted charges and duplicate dates',()=>{
  assert.equal(dateAt(0,Date.parse('2026-12-13T16:01:00Z')),end);
  assert.equal(parseReport(report,end).balance,0);
  assert.equal(parseReport(report,end,'CNY'),null);
  assert.equal(parseReport({...report,unit:'USD'},end,'CNY'),null);
  assert.equal(parseReport({...report,unit:'CNY'},end,'CNY').unit,'CNY');
  assert.equal(parseReport(report,end).days[0].cost,0.003);
  assert.equal(parseReport(report,end).models[0].cost,null);
  assert.equal(parseReport({...report,balance:-1},end).unlimited,false);
  assert.equal(parseReport({mode:'unrestricted',remaining:-1},end).unlimited,true);
  assert.equal(parseReport({...report,mode:'quota_limited',quota:{remaining:2}},end).balance,2);
  assert.equal(parseReport({mode:'quota_limited'},end).balance,null);
  assert.equal(parseReport({mode:'quota_limited'},end).days,null);
  assert.equal(parseReport({...report,daily_usage:[...report.daily_usage,...report.daily_usage]},end).days,null);
  assert.throws(()=>parseReport({...report,status:'expired'},end));
  assert.throws(()=>parseReport({...report,isValid:false},end));
  assert.equal(parseReport({},end),null);
});

test('strict inputs and authorization are restricted to the official service',async()=>{
  const calls=[];
  const client=new PersonalSession(async(url,init)=>{
    assert.equal(new URL(url).origin,'https://api.hlhaya.cn');
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    calls.push({url,...init});
    if(url.endsWith('/models')) return Response.json(catalog);
    if(url.includes('/usage?')) return Response.json(report);
    return Response.json({choices:[{message:{content:'ok'}}]});
  });
  for(const args of [
    {action:'authorize',key:'space key'}, {action:'authorize',key:'a',url:'https://other.invalid'},
    {action:'ask',model:'fixture-model',session:'',messages:[]},
  ]) assert.equal(personalCommand.safeParse(args).success,false);
  const a=await authorize(client);
  assert.equal(a.kind,'ready');
  assert.deepEqual(a.models,['fixture-model']);
  assert.equal(calls.length,2);
  assert.ok(calls.some(c=>c.url.includes('days=90&timezone=Asia%2FTaipei&start_date=')));
  assert.ok(!JSON.stringify(a).includes('fixture-A'));
  const ask=(session,text)=>client.run({action:'ask',session,text,model:'fixture-model'});
  assert.equal((await ask(a.session,'private')).text,'ok');
  const b=await authorize(client,'fixture-B');
  assert.notEqual(a.session,b.session);
  assert.equal((await ask(a.session,'late')).kind,'closed');
  await ask(b.session,'next');
  assert.equal(calls.at(-1).headers.Authorization,'Bearer fixture-B');
  assert.deepEqual(JSON.parse(calls.at(-1).body).messages,[{role:'user',content:'next'}]);
  assert.equal((await client.run({action:'logout'})).kind,'closed');
  assert.equal((await ask(b.session,'stale')).kind,'closed');
  assert.equal(calls.length,6);
});

test('delayed response after a switch or logout cannot revive a session, even if transport ignores abort',async()=>{
  let resolve,signal;
  const client=new PersonalSession(async(url,options)=>{
    if(options.headers.Authorization==='Bearer fixture-A' && url.endsWith('/models')){
      signal=options.signal;
      return new Promise(done=>{resolve=done;});
    }
    return Response.json(url.endsWith('/models')?catalog:report);
  });
  for(const stop of [false,true]){
    const stale=authorize(client);
    const b=stop?await client.run({action:'logout'}):await authorize(client,'fixture-B');
    assert.equal(signal.aborted,true);
    resolve(Response.json(catalog));
    assert.equal((await stale).kind,'closed');
    if(!stop) assert.equal((await client.run({action:'refresh',session:b.session})).kind,'ready');
  }
});

test('a missing report leaves the models usable, a denial clears state, upstream errors stay private',async()=>{
  let code=503;
  const client=new PersonalSession(async url=>url.endsWith('/models')?Response.json(catalog):
    new Response('fixture-secret',{status:code}));
  const a=await authorize(client);
  assert.equal(a.report,null);
  code=401;
  const cmd={action:'refresh',session:a.session};
  const result=await client.run(cmd);
  assert.equal(result.denied,true);
  assert.ok(!JSON.stringify(result).includes('fixture-secret'));
  assert.equal((await client.run(cmd)).kind,'closed');
});

test('unlisted models never dispatch and late chat responses do not enter the next transcript',async()=>{
  let release;
  const payloads=[];
  const client=new PersonalSession(async(url,options)=>{
    if(url.endsWith('/models')) return Response.json(catalog);
    if(url.includes('/usage?')) return Response.json(report);
    payloads.push(JSON.parse(options.body).messages);
    const answer=Response.json({choices:[{message:{content:'complete'}}]});
    if(options.headers.Authorization==='Bearer fixture-A') {
      return new Promise(done=>{release=()=>done(answer);});
    }
    return answer;
  });
  const ask=(session,text,model='fixture-model')=>client.run({action:'ask',session,model,text});
  const first=await authorize(client);
  assert.equal((await ask(first.session,'no','not-in-catalog')).denied,true);
  assert.equal(payloads.length,0);
  const a=await authorize(client);
  const late=ask(a.session,'private A');
  const b=await authorize(client,'fixture-B');
  release();
  assert.equal((await late).kind,'closed');
  assert.equal((await ask(b.session,'new B')).kind,'answer');
  assert.deepEqual(payloads[1],[{role:'user',content:'new B'}]);
});
