import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
export function driver(window) {
  const js = (expression) => window.webContents.executeJavaScript(expression);
  const q = JSON.stringify;
  async function wait(expression, label = expression) {
    for (let i = 0; i < 280; i++) {
      try {
        const result = await js(expression);
        if (result) return result;
      } catch {}
      await delay(50);
    }
    throw new Error('页面等待超时 ' + label + ' · ' + (await js('document.body.innerText')).slice(-680));
  }
  async function click(label, last = false) {
    const expr =
      '[...document.querySelectorAll("button")].filter(b=>!b.disabled && b.innerText.trim()===' +
      q(label) +
      ').at(' +
      (last ? -1 : 0) +
      ')';
    await wait('(()=>{const b=' + expr + ';if(!b)return false;b.click();return true})()',label);
  }
  async function input(selector, value) {
    const expr = 'document.querySelector(' + q(selector) + ')';
    await wait('Boolean(' + expr + ')', selector);
    await js(
      '(()=>{const el=' +
        expr +
        '; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' +
        q(value) +
        ');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));})()',
    );
  }
  const text = (value) => wait('document.body.innerText.includes(' + q(value) + ')', value);
  async function send(value, label = '发送回合') {
    await input('#porta-chat-input', value);
    await click(label);
  }
  async function ready() {
    await text('桌面窄桥 v');
    assert.equal(await js('document.querySelectorAll(".porta-rail-nav button").length'), 6);
    assert.match(window.webContents.getURL(), /\/(?:packages|node_modules\/@hlhaya-porta)\/web\/dist\/index\.html$/);
  }
  return { js, wait, click, input, text, send, ready };
}
