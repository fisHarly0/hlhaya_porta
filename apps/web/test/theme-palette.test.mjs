import assert from "node:assert/strict";
import test from "node:test";
import { createServer as httpServer } from "node:http";
import { createServer } from "vite";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

function makeElement(tag, doc) {
  return {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    namespaceURI:
      tag === "svg" || tag === "path" || tag === "circle"
        ? "http://www.w3.org/2000/svg"
        : "http://www.w3.org/1999/xhtml",
    ownerDocument: doc,
    parentNode: null,
    childNodes: [],
    attributes: {},
    dataset: {},
    style: {
      setProperty(k, v) {
        this[k] = v;
      },
      removeProperty(k) {
        delete this[k];
      },
    },
    listeners: {},
    value: "",
    checked: false,
    disabled: false,
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const idx = this.childNodes.indexOf(ref);
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    },
    removeAttribute(k) {
      delete this.attributes[k];
    },
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((x) => x !== fn);
    },
    focus() {},
    scrollIntoView() {},
    get options() {
      return this.childNodes.filter((c) => c.tagName === "OPTION");
    },
    get textContent() {
      return this.childNodes
        .map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent))
        .join("");
    },
    set textContent(v) {
      this.childNodes = v
        ? [{ nodeType: 3, nodeValue: String(v), parentNode: this, ownerDocument: doc }]
        : [];
    },
  };
}

function installMinimalDom() {
  const winListeners = {};
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const doc = {
    nodeType: 9,
    documentElement: null,
    body: null,
    activeElement: null,
    defaultView: null,
    createElement: (tag) => makeElement(tag, doc),
    createElementNS: (ns, tag) => {
      const el = makeElement(tag, doc);
      el.namespaceURI = ns;
      return el;
    },
    createTextNode: (v) => ({
      nodeType: 3,
      nodeValue: String(v),
      parentNode: null,
      ownerDocument: doc,
    }),
    createComment: (v) => ({
      nodeType: 8,
      nodeValue: String(v),
      parentNode: null,
      ownerDocument: doc,
    }),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = makeElement("html", doc);
  doc.body = makeElement("body", doc);
  doc.ownerDocument = doc;

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.window = {
    document: doc,
    navigator: globalThis.navigator,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    localStorage: storage,
    sessionStorage: storage,
    addEventListener(type, fn) {
      (winListeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      winListeners[type] = (winListeners[type] ?? []).filter((x) => x !== fn);
    },
    HTMLElement: Object,
    HTMLInputElement: Object,
    HTMLIFrameElement: class {},
    Node: Object,
  };
  doc.defaultView = globalThis.window;
  globalThis.localStorage = storage;
  globalThis.sessionStorage = storage;
  return { doc, winListeners };
}

function collectByTag(node, tag, out = []) {
  if (!node) return out;
  if (node.tagName === tag) out.push(node);
  for (const child of node.childNodes ?? []) collectByTag(child, tag, out);
  return out;
}

function reactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

test("夜间暗度对齐令牌、日夜模式切换与 Ctrl+K 终端命令面板键盘流转", async (t) => {
  const { doc, winListeners } = installMinimalDom();
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { App } = await vite.ssrLoadModule("/src/App.tsx");
  const container = makeElement("div", doc);
  doc.body.appendChild(container);
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));

  await act(async () => {
    root.render(React.createElement(React.StrictMode, null, React.createElement(App)));
  });

  assert.equal(doc.documentElement.dataset.termMode, "system");
  assert.equal(doc.documentElement.dataset.styleFamily, "paper");
  assert.equal(doc.documentElement.style["--term-bg"], "#f8f6f0");

  // 左轨日常切换按钮仅在 system -> day -> night -> system 间轮转，绝不自动进入 terminal-night
  const cycleBtn = () =>
    collectByTag(container, "BUTTON").find((b) =>
      String(b.attributes["aria-label"] ?? "").startsWith("主题模式："),
    );
  assert.ok(cycleBtn());
  await act(async () => {
    reactProps(cycleBtn()).onClick({ stopPropagation() {}, preventDefault() {} });
  });
  assert.equal(doc.documentElement.dataset.termMode, "day");
  assert.equal(doc.documentElement.style["--term-bg"], "#f8f6f0");

  await act(async () => {
    reactProps(cycleBtn()).onClick({ stopPropagation() {}, preventDefault() {} });
  });
  assert.equal(doc.documentElement.dataset.termMode, "night");
  assert.equal(doc.documentElement.dataset.styleFamily, "modern");
  assert.equal(doc.documentElement.style["--term-bg"], "#131417");

  await act(async () => {
    reactProps(cycleBtn()).onClick({ stopPropagation() {}, preventDefault() {} });
  });
  assert.equal(doc.documentElement.dataset.termMode, "system");

  // 手动在「外观与主题」抽屉开启「终端黑夜模式」
  const drawerBtn = collectByTag(container, "BUTTON").find(
    (b) => b.attributes["aria-label"] === "外观与主题",
  );
  assert.ok(drawerBtn);
  await act(async () => {
    reactProps(drawerBtn).onClick({ stopPropagation() {}, preventDefault() {} });
  });
  const termNightBtn = collectByTag(container, "BUTTON").find((b) =>
    b.textContent.includes("终端黑夜模式"),
  );
  assert.ok(termNightBtn);
  await act(async () => {
    reactProps(termNightBtn).onClick({ stopPropagation() {}, preventDefault() {} });
  });
  assert.equal(doc.documentElement.dataset.termMode, "terminal-night");
  assert.equal(doc.documentElement.dataset.siteTheme, "terminal");
  assert.equal(doc.documentElement.style["--term-bg"], "#0a0e0c");

  await act(async () => {
    for (const fn of winListeners.keydown ?? []) {
      fn({ key: "Escape", preventDefault() {} });
    }
  });

  await act(async () => {
    for (const fn of winListeners.keydown ?? []) {
      fn({ key: "k", ctrlKey: true, metaKey: false, preventDefault() {} });
    }
  });

  const input = collectByTag(container, "INPUT").find(
    (el) => el.attributes["aria-label"] === "输入命令名称筛选",
  );
  assert.ok(input);
  await act(async () => {
    reactProps(input).onChange({ target: { value: "中转" } });
  });
  await act(async () => {
    reactProps(input).onKeyDown({ key: "Enter", preventDefault() {} });
  });
  for (let i = 0; i < 100; i++) {
    const loading = collectByTag(container, "DIV").some((el) =>
      String(reactProps(el)?.className ?? "").includes("porta-zone-loading"),
    );
    if (!loading) break;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }

  const activeNav = collectByTag(container, "BUTTON").find((b) =>
    String(reactProps(b)?.className ?? "").includes("rail-item is-active"),
  );
  assert.ok(activeNav);
  assert.match(activeNav.textContent, /中转路由/);
  assert.equal(
    collectByTag(container, "INPUT").some(
      (el) => el.attributes["aria-label"] === "输入命令名称筛选",
    ),
    false,
  );
});
