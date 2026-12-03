import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { clients, files, original, frontModels, fixtureText } from './phase3-cli-switch-fixture.mjs';

const q = JSON.stringify;
const safeError = (s) =>
  s
    .replace(/porta-gw-[0-9a-f]+/gi, '[redacted]')
    .replace(/fixture-native-(?:private|gemini)/g, '[fixture-secret]');
async function until(job, label, timeout = 24000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await job()) return;
    } catch (e) {
      if (e.code !== 'ENOENT' && e.name !== 'TypeError') throw e;
    }
    await delay(100);
  }
  throw Error('CLI switch did not reach: ' + label);
}
const labels = {
  codex: 'Codex CLI',
  claude: 'Claude Code',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  continue: 'Continue',
  aider: 'Aider',
};
async function verifyDisk(home, client, expectedModel) {
  const raw = await fixtureText(home, client);
  if (client === 'codex')
    return (
      raw.includes('wire_api = "responses"') &&
      raw.includes('model = "' + expectedModel + '"') &&
      JSON.parse(await fixtureText(home, 'catalog')).models.some((m) => m.slug === expectedModel)
    );
  if (client === 'claude')
    return JSON.parse(raw).model === expectedModel && JSON.parse(raw).env.ANTHROPIC_MODEL === expectedModel;
  if (client === 'gemini')
    return (
      /GEMINI_API_KEY\s*=\s*porta-gw-/.test(raw) &&
      JSON.parse(await fixtureText(home, 'geminiJson')).model.name === expectedModel
    );
  if (client === 'continue') {
    const data = JSON.parse(raw.replace('// keep my native model', ''));
    const porta = data.models.filter((m) => m.title === 'Porta Gateway');
    return (
      porta.length === 1 &&
      porta[0].model === expectedModel &&
      porta[0].provider === 'openai' &&
      porta[0].apiBase.endsWith('/v1') &&
      data.models.some((m) => m.title === 'Other' && m.model === 'native' && m.provider === 'ollama') &&
      raw.includes('// keep my native model')
    );
  }
  if (client === 'aider')
    return (
      raw.includes('openai/' + expectedModel) &&
      raw.includes('openai-api-key:') &&
      raw.includes('openai-api-base:') &&
      raw.includes('# leave this comment') &&
      raw.includes('pretty: true')
    );
  return raw.includes('porta/' + expectedModel) && raw.includes('// preserve local formatting');
}
async function credentials(home) {
  return Promise.all(
    clients.map(async (c) => (await fixtureText(home, c)).match(/porta-gw-[a-f0-9]{64}/)?.[0]),
  );
}
export async function exerciseCliSwitch(page, _window, dir) {
  const home = process.env.HLHAYA_PORTA_CLI_HOME;
  assert.equal(path.resolve(home).toLowerCase(), path.resolve(dir, 'client-home').toLowerCase());
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CODEX_HOME', 'XDG_CONFIG_HOME']) {
    assert.ok(
      path
        .resolve(process.env[key])
        .toLowerCase()
        .startsWith(path.resolve(dir).toLowerCase() + path.sep),
    );
  }
  await page.ready();
  async function hasPreview() {
    return page.js('Boolean(document.querySelector("[data-config-preview]"))');
  }
  async function previews(client, mode) {
    const label = mode === 'native' ? '预览还原原生配置' : '预览接管配置';
    await until(
      () =>
        page.js(
          '(()=>{const r=document.querySelector(' +
            q('[data-cli-client="' + client + '"]') +
            ');const b=r&&[...r.querySelectorAll("button")].find(x=>!x.disabled && x.textContent.trim()===' +
            q(label) +
            ');if(!b)return false;b.click();return true})()',
        ),
      client + ' ' + label,
    );
    await until(hasPreview, 'confirm card for ' + client);
    const text = await page.js('document.querySelector("[data-config-preview]").innerText');
    assert.ok(
      !/porta-gw-[0-9a-f]+|fixture-native-(private|gemini)/i.test(text),
      'Preview exposed a protected value',
    );
    assert.ok(text.includes(path.basename(files[client])), 'Missing diff for ' + client);
  }
  async function confirm() {
    await page.click('确认写入上述配置');
    await until(async () => !(await hasPreview()), 'apply result');
    await until(
      () => page.js('[...document.querySelectorAll("button")].some(b=>b.innerText.trim()==="刷新管理状态"&&!b.disabled)'),
      'post-apply state refresh',
    );
  }
  async function choose(client, model) {
    const sel = 'select[aria-label="' + labels[client] + ' 模型"]';
    await until(
      () =>
        page.js(
          '!document.querySelector(' + q(sel) + ')?.disabled && Boolean([...document.querySelectorAll(' +
            q(sel + ' option') +
            ')].find(o=>o.value===' +
            q(model) +
            '))',
        ),
      'model option ' + client,
    );
    await page.input(sel, model);
    await until(() => page.js('document.querySelector('+q(sel)+')?.value==='+q(model)), 'chosen '+client+' model');
  }
  await page.click('中转路由');
  await page.click('本机 CLI 总控台');
  assert.equal(await page.js('document.querySelectorAll("[data-cli-client]").length'), 4);
  await page.click('展开更多客户端');
  await page.wait('document.querySelectorAll("[data-cli-client]").length===6');
  await choose('codex', frontModels[0]);
  await previews('codex', 'gateway');
  assert.ok((await fixtureText(home, 'codex')) === original.codex, 'Cancel changed Codex configuration');
  await page.click('取消配置变更');
  await until(async () => !(await hasPreview()), 'cancelled');
  await choose('claude', frontModels[0]);
  await previews('claude', 'gateway');
  const modified = original.claude + '\n';
  await fs.writeFile(path.join(home, files.claude), modified);
  await page.click('确认写入上述配置');
  await until(
    () => page.js('Boolean(document.body.innerText.match(/CLI_PREIMAGE_CHANGED|前像|发生变化|已变更|已过期/))'),
    'preimage mismatch',
  );
  assert.ok((await fixtureText(home, 'claude')) === modified, 'Stale confirmation overwrote a manual edit');
  if (await hasPreview()) await page.click('取消配置变更');
  for (const id of clients) {
    await choose(id, frontModels[0]);
    await previews(id, 'gateway');
    await confirm();
    await until(() => verifyDisk(home, id, frontModels[0]), 'disk ' + id);
  }
  const first = await credentials(home);
  assert.ok(
    first.every((v) => v && v === first[0]),
    'Six CLI files did not share the scoped inference token',
  );
  await page.input('input[aria-label="快照名称"]', 'release-009-ui');
  await page.click('保存当前 Profile');
  const profile = 'select[aria-label="已保存快照"]';
  await until(
    () =>
      page.js(
        '[...document.querySelectorAll(' + q(profile + ' option') + ')].some(o=>o.value==="release-009-ui")',
      ),
    'saved profile',
  );
  await choose('claude', frontModels[1]);
  await previews('claude', 'gateway');
  await confirm();
  await until(() => verifyDisk(home, 'claude', frontModels[1]), 'new model on disk');
  await choose('aider', frontModels[1]);
  await previews('aider', 'gateway');
  await confirm();
  await until(() => verifyDisk(home, 'aider', frontModels[1]), 'second model on Aider disk');
  await page.input(profile, 'release-009-ui');
  await page.click('预览应用 Profile');
  await until(hasPreview, 'saved profile diff');
  await confirm();
  await until(() => verifyDisk(home, 'claude', frontModels[0]), 'restored named selection');
  await until(() => verifyDisk(home, 'aider', frontModels[0]), 'restored Aider named selection');
  await page.click('渠道、预设与凭据');
  await page.click('轮换推理令牌');
  await page.click('保留现有令牌');
  assert.ok(
    (await credentials(home)).every((v) => v === first[0]),
    'Cancel rotation changed credentials',
  );
  await page.click('轮换推理令牌');
  const started = Date.now();
  await page.click('确认轮换');
  await until(
    async () => {
      const state = await page.js(
        '({error:document.querySelector(".switchboard > [role=alert]")?.textContent,' +
          'ack:[...document.querySelectorAll(".switchboard [role=status]")].some(x=>x.textContent.includes("推理令牌已轮换"))})',
      );
      if (state.error) throw Error(safeError(state.error));
      return state.ack;
    },
    'signed rotation receipt',
    125000,
  );
  const values = await credentials(home);
  assert.ok(
    values.every((v) => v && v !== first[0] && v === values[0]),
    'Rotation receipt preceded complete publication',
  );
  console.log('CLI_ROTATE_MS ' + (Date.now() - started));
  await page.click('本机 CLI 总控台');
  if (!(await page.js('!!document.querySelector(\'[data-cli-client="aider"]\')')))
    await page.click('展开更多客户端');
  for (const id of clients) {
    await previews(id, 'native');
    await confirm();
    await until(async () => !(await fixtureText(home, id)).match(/porta-gw-[a-f0-9]{32,}/i), 'native ' + id);
  }
  for (const [kind, baseline] of Object.entries(original)) {
    const text = await fixtureText(home, kind);
    if (kind === 'codex') {
      assert.ok(text.startsWith(baseline));
      assert.ok(text.includes('[model_providers.porta]'));
    } else
      assert.ok(
        text === (kind === 'claude' ? modified : baseline),
        'Original bytes did not survive for ' + kind,
      );
    assert.ok(!/porta-gw-[0-9a-f]+/i.test(text), 'Gateway key retained in ' + kind);
  }
  await assert.rejects(fixtureText(home, 'catalog'), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(home, '.codex', 'auth.json'), 'utf8'), 'fixture-only-do-not-touch');
  console.log(
    safeError(
      'CLI_SWITCH_WINDOW_PASS clients=6 cancel=preserved preimage=stale profile=restored rotation=6/6 native=verified',
    ),
  );
}
