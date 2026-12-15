import test from 'node:test';
import assert from 'node:assert/strict';
import { WireStream } from '../dist/stream.js';

const stream = (protocol='openai-chat') => new WireStream({protocol}, () => {});
const send = (s, frame) => s.feed(JSON.stringify(frame));

test('chat ignores secondary choices even when interleaved and keeps the primary termination', () => {
  const s = stream();
  const other = {index:1, delta:{content:'wrong'}, finish_reason:'stop'};
  assert.deepEqual(send(s,{choices:[other]}), []);
  assert.equal(s.reason,'unknown');
  const result = send(s,{choices:[other,{index:0,delta:{content:'right'},finish_reason:'length'}]});
  assert.deepEqual(result.map(p=>p.delta),['right']);
  assert.equal(s.reason,'max_tokens');
});

test('Gemini ignores candidates with nonzero indices, including their stop signal', () => {
  const s = stream('gemini-native');
  assert.deepEqual(send(s,{candidates:[{index:2,content:{parts:[{text:'x'}]},finishReason:'STOP'}]}),[]);
  assert.equal(s.done,false);
  assert.equal(send(s,{candidates:[{content:{parts:[{text:'ok'}]},finishReason:'STOP'}]})[0].delta,'ok');
  assert.equal(s.done,true);
});

test('DeepSeek cache hits are counted once and explicit detailed usage wins', () => {
  const s = stream();
  send(s,{choices:[],usage:{prompt_tokens:20,prompt_cache_hit_tokens:9}});
  assert.equal(s.usage.cachedInputTokens,9);
  send(s,{choices:[],usage:{prompt_tokens_details:{cached_tokens:0},prompt_cache_hit_tokens:9}});
  assert.equal(s.usage.cachedInputTokens,0);
});

test('malformed counters cannot replace valid usage or manufacture usage', () => {
  const s = stream();
  send(s,{usage:{prompt_tokens:-1,completion_tokens:1.25,prompt_tokens_details:{cached_tokens:1e30}}});
  assert.deepEqual(s.usage,{usageKnown:false});
  send(s,{usage:{prompt_tokens:7}});
  send(s,{usage:{prompt_tokens:-2}});
  assert.equal(s.usage.inputTokens,7);
});

test('after a terminal event a late chunk must not append text or change usage', () => {
  const s = stream();
  s.feed('[DONE]');
  assert.deepEqual(send(s,{choices:[{delta:{content:'late'}}],usage:{prompt_tokens:9}}),[]);
  assert.equal(s.usage.usageKnown,false);
});
