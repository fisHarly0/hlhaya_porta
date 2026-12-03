import {strict as assert} from 'node:assert';
import test from 'node:test';
import {redactSecrets} from '../dist/index.js';

test('shareable text masks whole quoted values and counts truncated headers once',()=>{
  const text='password="local sample phrase", stage=ready';
  const plain=redactSecrets(text);
  assert.doesNotMatch(plain.text,/local|sample|phrase/);
  assert.match(plain.text,/stage=ready/);
  assert.equal(plain.redactionCount,1);
  const nested=redactSecrets(JSON.stringify({values:{apiKey:'private',secret:{nested:'second'}},phase:'review'}));
  assert.doesNotMatch(nested.text,/private|second/);
  assert.match(nested.text,/review/);
  assert.equal(nested.redactionCount,2);
  assert.equal(redactSecrets('{"x-api-key": "truncated').redactionCount,1);
});
