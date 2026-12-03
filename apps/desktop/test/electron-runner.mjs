import { app } from 'electron';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const dir = process.env.PORTA_FIXTURE_DIR;
app.setPath('userData', path.join(dir, 'electron-user'));
app.setPath('sessionData', path.join(dir, 'electron-user'));
app.commandLine.appendSwitch('disable-gpu');
async function run() {
  let shell;
  try {
    await app.whenReady();
    const { startShell } = await import(pathToFileURL(process.env.PORTA_SHELL_ENTRY).href);
    shell = await startShell(dir, path.join(dir, 'config.json'), false);
    shell.window.close();
    assert.equal(shell.window.isDestroyed(), false);
    assert.equal(shell.window.isVisible(), false);
    const js = (script) => shell.window.webContents.executeJavaScript(script);
    const status = await js('window.porta.status()');
    assert.deepEqual(status.refs, ['test-ref']);
    assert.equal(status.health.status, 'ok');
    assert.equal(await js('typeof window.require'), 'undefined');
    assert.deepEqual(
      (await js('Object.keys(window.porta)')).sort(),
      ['status', 'saveCredential', 'createSession', 'turn', 'run', 'cancel'].sort(),
    );
    await assert.rejects(js("window.porta.saveCredential('unlisted','fixture')"));
    async function waitFor(expression) {
      for (let i = 0; i < 100; i++) {
        const result = await js(expression);
        if (result) return result;
        await delay(40);
      }
      throw new Error('宿主页面状态未按时更新');
    }
    await waitFor('document.querySelector("#ref").value === "test-ref"');
    if (process.env.PORTA_FIXTURE_SECRET) {
      await js(
        'document.querySelector("#key").value = ' +
          JSON.stringify(process.env.PORTA_FIXTURE_SECRET) +
          '; document.querySelector("#vault button").click()',
      );
      await waitFor('document.querySelector("#notice").textContent === "凭据已加密保存。"');
      assert.equal(await js('document.querySelector("#key").value'), '');
    }
    await js(
      'document.querySelector("#name").value = "desktop smoke"; document.querySelector("#session button").click()',
    );
    const id = await waitFor(
      'document.querySelector("#notice").textContent.match(/^已创建会话 desktop smoke · ([0-9a-f-]{36})$/)?.[1]',
    );
    const turn = await js('window.porta.turn(' + JSON.stringify(id) + ',"hello",crypto.randomUUID())');
    let r;
    for (let i = 0; i < 100; i++) {
      r = await js('window.porta.run(' + JSON.stringify(turn.run.runId) + ')');
      if (r.status !== 'running') break;
      await delay(40);
    }
    assert.equal(r.status, 'completed');
    console.log(
      JSON.stringify({
        electron: process.versions.electron,
        sessionCreated: true,
        turn: r.status,
        isolated: true,
      }),
    );
    await shell.close();
    app.exit(0);
  } catch (e) {
    console.error('DESKTOP_TEST_ERROR', e.name, e.message);
    if (shell) await shell.close().catch(() => {});
    app.exit(1);
  }
}
void run();
