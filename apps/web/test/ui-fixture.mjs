export function makeElement(tag, doc) {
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

export function setupDom() {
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

export function collect(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const c of node.childNodes ?? []) collect(c, pred, out);
  return out;
}

export function propsOf(el) {
  if (!el) return null;
  const k = Object.keys(el).find((x) => x.startsWith("__reactProps$"));
  return k ? el[k] : null;
}
