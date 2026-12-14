// 044 可执行协议样例。只操作内存，不打开浏览器、监听端口、访问站点或读真实配置。
// 首个参数可给任一平台的 JSON，额外参数用于核对另一个仓库。
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [source = new URL('../docs/specs/044-account.json', import.meta.url), ...copies] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const spec = read(source);
for (const path of copies) assert.deepEqual(read(path), spec, '平台约定不一致');
const auth = spec.authorization;
function verifyPolicy(p) {
  assert.equal(p.schema, 'porta-account/v1');
  assert.equal(p.status, 'proposal');
  assert.deepEqual(p.supportedModes, ['guest', 'custom', 'official']);
  assert.equal(p.defaultMode, 'guest');
  assert.deepEqual(p.authorization, {
    responseType:'code', pkce:'S256', agent:'system-browser', transactionLifetimeSeconds:300,
    clients:{desktop:'loopback', android:'app-link', ios:'universal-link'},
    scopes:['profile:read', 'models:read', 'balance:read', 'chat:invoke']
  });
  assert.deepEqual(p.data.accountKey, ['issuer','subject']);
  for (const name of ['historySyncDefault','importGuestHistory','writeCliOnLogin','issuePermanentKeyOnLogin','checkoutOnLogin'])
    assert.equal(p.data[name], false, name);
  assert.deepEqual(p.isolation, ['profile','modelList','balance','drafts','history','trash','search','bindings','credentials','pendingRequests']);
}
verifyPolicy(spec);
for (const patch of [{historySyncDefault:true}, {writeCliOnLogin:true}, {issuePermanentKeyOnLogin:true}])
  assert.throws(() => verifyPolicy({...spec,data:{...spec.data,...patch}}), assert.AssertionError);
assert.throws(() => verifyPolicy({...spec,authorization:{...auth,pkce:'plain'}}), assert.AssertionError);
console.log('PASS 可选账号、权限范围及默认关闭项，含四组反例');

const issuer = 'https://login.example.invalid';
const redirects = {
  desktop:'http://127.0.0.1:49152/callback',
  android:'https://link.example.invalid/porta/android',
  ios:'https://link.example.invalid/porta/ios'
};
const random = () => randomBytes(32).toString('base64url');
const s256 = (v) => createHash('sha256').update(v,'ascii').digest('base64url');
// RFC 7636 附录 B 的公开测试向量。
assert.equal(s256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
  'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');

function makeExample(platform) {
  const client = 'example-' + platform;
  const callback = redirects[platform];
  let epoch = 0;
  let pending;
  let current;
  const cancel = () => { epoch++; pending = undefined; current = undefined; };
  function begin(now) {
    cancel();
    pending = {state: random(), verifier: random(), expires: now + auth.transactionLifetimeSeconds};
    const url = new URL('/authorize',issuer);
    url.search = new URLSearchParams({
      client_id:client, redirect_uri:callback, response_type:auth.responseType, state:pending.state,
      code_challenge:s256(pending.verifier), code_challenge_method:auth.pkce, scope:auth.scopes.join(' ')
    });
    return url;
  }
  function receive(raw, now) {
    const url = new URL(raw);
    const query = url.searchParams;
    const one = (name) => query.getAll(name).length === 1 && query.get(name);
    if (!pending || now >= pending.expires || raw.split('?')[0] !== callback || raw.includes('#')
      || one('state') !== pending.state || one('iss') !== issuer) throw Error('callback rejected');
    const txn = pending;
    pending = undefined;
    const code = one('code');
    if (!code || query.has('error') || [...query.keys()].some(k => !['iss','code','state'].includes(k)))
      throw Error('grant refused');
    const generation = epoch;
    const form = new URLSearchParams({
      grant_type:'authorization_code', code, client_id:client, redirect_uri:callback, code_verifier:txn.verifier
    });
    let accepted = false;
    return {form, commit(verified) {
      if (generation !== epoch || accepted || verified.issuer !== issuer || !verified.subject)
        throw Error('stale or invalid account');
      accepted = true;
      current = JSON.stringify([verified.issuer,verified.subject]);
    }};
  }
  return {begin,receive,cancel,account:()=>current};
}

for (const platform of Object.keys(redirects)) {
  const client = makeExample(platform);
  const callback = (url, change={}) => redirects[platform] + '?' + new URLSearchParams({
    state:url.searchParams.get('state'), iss:issuer, code:random(), ...change
  });
  const request = client.begin(0);
  assert.equal(request.searchParams.has('client_secret'),false);
  assert.equal(request.searchParams.has('code_verifier'),false);
  const success = callback(request);
  for (const bad of [
    callback(request,{state:'unrelated'}), success+'&state=extra', success+'#fragment',
    callback(request,{iss:'https://other.example.invalid'}), success.replace('?','/wrong?')
  ]) assert.throws(()=>client.receive(bad,5), /rejected/);
  const result = client.receive(success,5);
  assert.equal(s256(result.form.get('code_verifier')),request.searchParams.get('code_challenge'));
  assert.equal(result.form.get('redirect_uri'),redirects[platform]);
  assert.equal(result.form.has('client_secret'),false);
  assert.throws(()=>client.receive(success,6), /rejected/);
  const account = {issuer,subject:'fixture-a'};
  result.commit(account);
  assert.equal(client.account(),JSON.stringify([issuer,'fixture-a']));
  assert.throws(()=>result.commit(account),/stale/);
  client.cancel();
  assert.equal(client.account(),undefined);
  const stale = client.receive(callback(client.begin(20)),25);
  client.cancel();
  assert.throws(()=>stale.commit(account),/stale/);
  const old = client.begin(30);
  const fresh = client.begin(31);
  assert.throws(()=>client.receive(callback(old),32),/rejected/);
  assert.throws(()=>client.receive(callback(fresh),331),/rejected/);
  for (const tail of ['&error=access_denied','&code=another','&access_token=unexpected']) {
    const raw = callback(client.begin(40));
    assert.throws(()=>client.receive(raw+tail,41),/refused/);
    assert.throws(()=>client.receive(raw,42),/rejected/);
  }
  assert.equal(client.account(),undefined);
  console.log('PASS',platform,'授权码绑定、取消、超时、重复回调、换号和退出后迟到响应');
}
console.log('仅通过离线协议样例。没有连接真实授权服务。');
