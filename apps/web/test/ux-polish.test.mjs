import assert from "node:assert/strict";
import test from "node:test";
import { createServer as httpServer } from "node:http";
import { createServer } from "vite";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { fixture, frame, end } from "../../../packages/core/test/util.mjs";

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
    showModal() { this.open = true; },
    close() { this.open = false; },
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

test("引擎设置保留取消前的程序，明确保存新模型，宿主配置不可覆盖", async (t) => {
  const { doc } = setupDom();
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { EngineSettings } = await vite.ssrLoadModule("/src/zones/chat/components/EngineSettings.tsx");
  const original = { source: "discovered", model: "old", executable: "fixture.exe", available: true };
  const calls = [];
  window.porta = {
    engineSettings: async () => original,
    engineSave: async (model, pick) => {
      calls.push([model, pick]);
      return pick ? null : { ...original, source: "manual", model };
    },
    engineRescan: async () => ({ ...original, source: "config", model: "locked" }),
  };
  const root = createRoot(doc.body.appendChild(makeElement("div", doc)));
  t.after(() => act(() => root.unmount()));
  let refreshed = 0;
  await act(async () => root.render(React.createElement(EngineSettings, {
    onClose() {}, onChanged: () => { refreshed++; },
  })));
  const find = (fn) => collect(doc.body, fn)[0];
  const btn = (name) => propsOf(find(n => n.tagName === "BUTTON" && n.textContent === name));
  const model = () => propsOf(find(n => n.attributes?.["aria-label"] === "默认模型"));
  const source = () => find(n => n.attributes?.["data-engine-source"])?.attributes["data-engine-source"];
  assert.equal(source(), "discovered");
  await act(async () => model().onChange({ target: { value: "new" } }));
  await act(async () => btn("选择可执行文件").onClick());
  assert.equal(source(), "discovered");
  assert.equal(model().value, "new");
  assert.equal(refreshed, 0);
  assert.match(doc.body.textContent, /已取消选择/);
  await act(async () => btn("保存模型").onClick());
  assert.deepEqual(calls, [["new", true], ["new", false]]);
  assert.equal(source(), "manual");
  assert.equal(refreshed, 1);
  await act(async () => btn("重新扫描").onClick());
  assert.equal(source(), "config");
  assert.equal(model().value, "locked");
  for (const control of [model(), btn("保存模型"), btn("选择可执行文件")]) assert.equal(control.disabled, true);
});

test("渠道操作先列组再解绑，宿主渠道只可自检，打开已采样详情不发请求", async (t) => {
  const { doc } = setupDom();
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { CustomChannelDetails } = await vite.ssrLoadModule("/src/zones/relay-hub/switchboard/CustomChannelDetails.tsx");
  const root = createRoot(doc.body.appendChild(makeElement("div", doc)));
  t.after(() => act(() => root.unmount()));
  const probe = { checkedAt: new Date().toISOString(), connectivity: "ok", ttftMs: 0, tools: "unsupported", reasoning: "unknown", diagnostic: "fixture" };
  const channel = { id: "fixture", name: "本地", managed: true, baseUrl: "http://127.0.0.1", enabled: true, models: ["fixture"], probe };
  const deletes = [];
  const groups = ["group/first", "group/second"];
  let sampled = 0, closed = 0;
  const props = { busy: false,
    api: {
      deleteCustom: async (id, detach) => { deletes.push([id, detach]); return { deleted: !!detach, groups }; },
      probeCustom: async () => { sampled++; return probe; },
    },
    perform: async (work, ack) => { ack?.(await work()); },
    onClose: () => { closed++; }, onEdit() {},
  };
  const render = async (c) => act(async () => root.render(React.createElement(CustomChannelDetails, { ...props, key: c.id, channel: c })));
  const btn = (text) => propsOf(collect(doc.body, n => n.tagName === "BUTTON" && n.textContent === text)[0]);
  const click = async (text) => act(async () => btn(text).onClick());
  await render(channel);
  assert.equal(sampled, 0);
  assert.equal(collect(doc.body, n => n.attributes?.["data-probe-dimension"] === "ttft")[0].textContent, "0 ms");
  await click("删除渠道");
  assert.deepEqual(deletes, []);
  await click("确认删除");
  assert.deepEqual(collect(doc.body, n => n.attributes?.["data-delete-group"]).map(n => n.textContent), groups);
  await click("取消删除");
  assert.deepEqual(deletes, [["fixture", undefined]]);
  assert.equal(closed, 0);
  await click("删除渠道"); await click("确认删除"); await click("解绑并删除");
  assert.deepEqual(deletes.at(-1), ["fixture", groups]);
  assert.equal(closed, 1);
  await render({ ...channel, id: "host", managed: false });
  for (const label of ["启用渠道", "停用渠道", "删除渠道", "编辑渠道"]) assert.equal(btn(label), null);
  assert.equal(sampled, 0);
  await click("运行四项自检");
  assert.equal(sampled, 1);
});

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
  const picker = collect(host, (n) => n.attributes?.["aria-label"] === "品牌与托盘图标挑选工作台")[0];
  const pickerButton = (label) => collect(picker, (n) => n.tagName === "BUTTON" && n.textContent.includes(label))[0];
  assert.match(picker.textContent, /当前配色 P07/);
  await act(() => propsOf(pickerButton("深底环境")).onClick());
  assert.match(picker.textContent, /当前配色 P01/);
  await act(() => propsOf(pickerButton("P12")).onClick());
  await act(() => propsOf(pickerButton("浅底环境")).onClick());
  assert.match(picker.textContent, /当前配色 P12/);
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

test("空会话的按钮和 Enter 共用首发锁；建会话失败后原文可以重试", async (t) => {
  const { doc } = setupDom();
  const f = await fixture(t, (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(frame({ content: "local receipt" }));
    end(res);
  });
  const vite = await createServer({ server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] } });
  t.after(() => vite.close());
  const { ChatZone } = await vite.ssrLoadModule("/src/zones/chat/ChatZone.tsx");
  const { FilePanelContext } = await vite.ssrLoadModule("/src/shared/file-panel.ts");
  const { portaClient } = await vite.ssrLoadModule("/src/shared/daemon-client.ts");
  const original = portaClient.createSession;
  let calls = 0, barrier = Promise.withResolvers();
  portaClient.createSession = async (...args) => {
    calls++;
    const accepted = await barrier.promise;
    if (!accepted) throw Error("fixture creation refused");
    return original(...args);
  };
  t.after(() => { portaClient.createSession = original; });
  const host = makeElement("div", doc);
  doc.body.appendChild(host);
  const root = createRoot(host);
  const cfg = { mode: "live", baseUrl: f.daemon.url, bootToken: f.token };
  const panel = { quotes: {}, setBinding() {}, setQuotes() {}, workspaces: [], tabs: [] };
  try {
    await act(async () => root.render(React.createElement(FilePanelContext.Provider, { value: panel },
      React.createElement(ChatZone, { conn: cfg, roots: [], onRootsChange() {} }))));
    const input = () => collect(host, (n) => n.attributes?.id === "porta-chat-input")[0];
    const send = () => collect(host, (n) => n.tagName === "BUTTON" && n.textContent.trim() === "发送回合")[0];
    const text = "只发送一次";
    await act(() => propsOf(input()).onChange({ target: { value: text } }));
    for (const accepted of [false, true]) {
      barrier = Promise.withResolvers();
      let sent;
      await act(() => {
        sent = propsOf(send()).onClick();
        propsOf(input()).onKeyDown({ nativeEvent: {}, key: "Enter", preventDefault() {} });
      });
      assert.equal(calls, accepted ? 2 : 1);
      assert.equal(propsOf(send()).disabled, true);
      await act(async () => { barrier.resolve(accepted); await sent; });
      if (!accepted) {
        assert.match(host.textContent, /fixture creation refused/);
        assert.equal(propsOf(input()).value, text);
        assert.equal(propsOf(send()).disabled, false);
        assert.equal(f.up.requests.length, 0);
      }
    }
    await act(async () => {
      const sessions = (await f.api("/api/sessions")).data;
      assert.equal(sessions.length, 1);
      let detail;
      for (let i = 0; i < 100; i++) {
        detail = (await f.api("/api/sessions/" + sessions[0].id)).data;
        if (detail.runStatus === "completed") break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(detail.runStatus, "completed");
      assert.equal(detail.runs.length, 1);
      assert.equal(f.up.requests.length, 1);
    });
  } finally {
    await act(() => root.unmount());
  }
});
