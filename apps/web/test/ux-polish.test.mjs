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
      ["svg", "path", "circle", "rect", "polygon"].includes(tag)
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

function setupDom() {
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
    createTextNode: (v) => ({ nodeType: 3, nodeValue: String(v), parentNode: null, ownerDocument: doc }),
    createComment: (v) => ({ nodeType: 8, nodeValue: String(v), parentNode: null, ownerDocument: doc }),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = makeElement("html", doc);
  doc.body = makeElement("body", doc);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.document = doc;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.window = {
    document: doc,
    navigator: globalThis.navigator,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    setTimeout: globalThis.setTimeout,
    localStorage: storage,
    sessionStorage: storage,
    addEventListener(type, fn) {
      (winListeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      winListeners[type] = (winListeners[type] ?? []).filter((x) => x !== fn);
    },
    dispatchEvent(ev) {
      for (const fn of winListeners[ev.type] ?? []) fn(ev);
    },
    HTMLElement: Object,
    HTMLInputElement: Object,
    HTMLIFrameElement: class {},
    Node: Object,
  };
  doc.defaultView = globalThis.window;
  globalThis.localStorage = storage;
  globalThis.sessionStorage = storage;
  return { doc, winListeners, store };
}

function collect(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const c of node.childNodes ?? []) collect(c, pred, out);
  return out;
}

function propsOf(el) {
  if (!el) return null;
  const k = Object.keys(el).find((x) => x.startsWith("__reactProps$"));
  return k ? el[k] : null;
}

test("8 套品牌徽标实时切换、Alt+数字跨区跳转与 TaskEditor 模板状态隔离", async (t) => {
  const { doc, winListeners, store } = setupDom();
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { App } = await vite.ssrLoadModule("/src/App.tsx");
  const { BRAND_MARK_OPTIONS, BrandMark } = await vite.ssrLoadModule("/src/ui/BrandMark.tsx");
  const { TaskEditor } = await vite.ssrLoadModule("/src/zones/chat/collaboration/TaskEditor.tsx");

  assert.equal(BRAND_MARK_OPTIONS.length, 16);
  const host = makeElement("div", doc);
  doc.body.appendChild(host);
  const root = createRoot(host);
  t.after(() => act(() => root.unmount()));

  // 1. 验证全部 16 款品牌徽标均可无错渲染
  for (const opt of BRAND_MARK_OPTIONS) {
    await act(async () => {
      root.render(React.createElement(BrandMark, { variant: opt.code, size: 20 }));
    });
    assert.ok(collect(host, (n) => n.tagName === "SVG").length === 1);
  }

  // 2. 验证调色台内打开「图标配色台」弹窗选中 P03 / #14 持久化 + 侧栏折叠 + Alt+3 快捷键切区
  await act(async () => {
    root.render(React.createElement(App));
  });
  const drawerBtn = collect(host, (n) => n.tagName === "BUTTON" && n.textContent.includes("调色台"))[0];
  assert.ok(drawerBtn);
  await act(async () => {
    propsOf(drawerBtn).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  const pickerBtn = collect(
    host,
    (n) => n.tagName === "BUTTON" && n.textContent.includes("打开图标配色台"),
  )[0];
  assert.ok(pickerBtn);
  await act(async () => {
    propsOf(pickerBtn).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  const optP03 = collect(host, (n) => n.tagName === "BUTTON" && n.textContent.includes("P03"))[0];
  assert.ok(optP03);
  await act(async () => {
    propsOf(optP03).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  assert.match(store.get("porta:hex-gate-palette"), /"id":"P03"/);
  const shapesTab = collect(
    host,
    (n) => n.tagName === "BUTTON" && n.textContent.includes("切换其他造型"),
  )[0];
  assert.ok(shapesTab);
  await act(async () => {
    propsOf(shapesTab).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  const opt14 = collect(host, (n) => n.tagName === "BUTTON" && n.textContent.includes("#14"))[0];
  assert.ok(opt14);
  await act(async () => {
    propsOf(opt14).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(store.get("porta:brand-mark-variant"), "14");

  const railToggle = collect(
    host,
    (n) => n.tagName === "BUTTON" && n.attributes?.["aria-label"] === "收起功能导航",
  )[0];
  assert.ok(railToggle);
  await act(async () => {
    propsOf(railToggle).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(store.get("porta:rail-collapsed"), "1");

  await act(async () => {
    for (const fn of winListeners.keydown ?? []) {
      fn({ key: "3", altKey: true, ctrlKey: false, metaKey: false, preventDefault() {} });
    }
  });
  assert.match(host.textContent, /当前区域: 中转路由/);

  // 3. 验证 TaskEditor 非法日期容错与模板切换重置 dirs/paths
  let submitted = null;
  const catalog = {
    checks: ["types"],
    targets: [
      { capability: "code", channelId: "c1", model: "m1", label: "c1/m1" },
      { capability: "review", channelId: "c1", model: "m2", label: "c1/m2" },
      { capability: "image", channelId: "img", model: "im1", label: "img/im1" },
      { capability: "video", channelId: "vid", model: "vm1", label: "vid/vm1" },
    ],
    assets: [],
  };
  await act(async () => {
    root.render(
      React.createElement(TaskEditor, {
        catalog,
        sessionId: "s1",
        busy: false,
        existing: undefined,
        cancel() {},
        onSubmit(spec) {
          submitted = spec;
        },
      }),
    );
  });
  const dirsArea = collect(host, (n) => n.attributes?.["aria-label"] === "协作可写目录")[0];
  await act(async () => {
    propsOf(dirsArea).onChange({ target: { value: "packages/custom" } });
  });
  const kindSelect = collect(host, (n) => n.attributes?.["aria-label"] === "协作任务类型")[0];
  await act(async () => {
    propsOf(kindSelect).onChange({ target: { value: "media" } });
  });
  await act(async () => {
    propsOf(kindSelect).onChange({ target: { value: "code" } });
  });
  const dirsAfter = collect(host, (n) => n.attributes?.["aria-label"] === "协作可写目录")[0];
  assert.equal(dirsAfter.props?.value ?? propsOf(dirsAfter).value, "");

  const dtInput = collect(
    host,
    (n) => n.tagName === "INPUT" && (n.type === "datetime-local" || propsOf(n)?.type === "datetime-local"),
  )[0];
  await act(async () => {
    propsOf(dtInput).onChange({ target: { value: "invalid-date-string" } });
  });
  const instr = collect(host, (n) => n.attributes?.["aria-label"] === "协作任务说明")[0];
  await act(async () => {
    propsOf(instr).onChange({ target: { value: "测试指令" } });
  });
  const form = collect(host, (n) => n.tagName === "FORM")[0];
  await act(async () => {
    propsOf(form).onSubmit({ preventDefault() {} });
  });
  assert.ok(submitted);
  assert.deepEqual(submitted.writableDirs, []);
});
