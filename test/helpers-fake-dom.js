// A small fake DOM for the side panel and resource browser tests: a node tree with capture and bubble
// listeners, class lists, attributes, focus and a few selectors. Not a test file (no .test.js suffix).
export class FakeNode {
  constructor(tag, doc) {
    this.tag = tag;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc ?? null;
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.className = "";
    this.textContent = "";
    this.innerHTML = "";
    this.value = "";
    this.hidden = false;
    this.title = "";
    this.style = {
      setProperty(k, v) { this[k] = v; },
      removeProperty(k) { delete this[k]; },
    };
    this.listeners = [];
    this.focused = false;
  }

  get classList() {
    const node = this;
    const list = () => node.className.split(/\s+/).filter(Boolean);
    return {
      add(c) { if (!list().includes(c)) node.className = [...list(), c].join(" "); },
      remove(c) { node.className = list().filter((x) => x !== c).join(" "); },
      contains: (c) => list().includes(c),
    };
  }

  get firstChild() { return this.children[0] ?? null; }

  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "hidden") this.hidden = true; if (k === "class") this.className = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; if (k === "hidden") this.hidden = false; }

  append(...nodes) {
    for (const n of nodes) {
      if (n.tag === "#fragment") { this.append(...n.children.splice(0)); continue; }
      if (n.parentNode) n.parentNode.children = n.parentNode.children.filter((c) => c !== n);
      n.parentNode = this;
      this.children.push(n);
    }
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }

  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }

  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }

  focus() { this.focused = true; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { this.focused = false; if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = null; }

  addEventListener(type, fn, opts) {
    const capture = opts === true || !!opts?.capture;
    this.listeners.push({ type, fn, capture });
  }

  removeEventListener(type, fn, opts) {
    const capture = opts === true || !!opts?.capture;
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
  }

  walk(fn) {
    fn(this);
    for (const c of this.children) c.walk(fn);
  }

  findAll(cls) {
    const out = [];
    this.walk((n) => { if (n.className.split(/\s+/).includes(cls)) out.push(n); });
    return out;
  }

  querySelector(sel) {
    const cls = sel.startsWith(".") ? sel.slice(1).split(".")[0] : null;
    return cls ? this.findAll(cls)[0] ?? null : null;
  }

  getBoundingClientRect() { return { width: this.dockWidth ?? 0 }; }
}

export class FakeDoc extends FakeNode {
  constructor() {
    super("#document", null);
    this.ownerDocument = this;
    this.body = new FakeNode("body", this);
    this.append(this.body);
    this.activeElement = null;
    this.defaultView = { innerWidth: 1200 };
  }

  createElement(tag) { return new FakeNode(tag, this); }
  createElementNS(_ns, tag) { return new FakeNode(tag, this); }
  createDocumentFragment() { return new FakeNode("#fragment", this); }
}

// Dispatches with capture then target then bubble phases over the fake tree. stopPropagation works.
export function fire(target, type, props = {}) {
  let stopped = false;
  const e = {
    type, target, defaultPrevented: false, ...props,
    preventDefault() { e.defaultPrevented = true; },
    stopPropagation() { stopped = true; },
  };
  const path = [];
  for (let n = target; n; n = n.parentNode) path.push(n);
  const call = (node, capture) => {
    for (const l of [...node.listeners]) {
      if (l.type !== type) continue;
      if (node === target ? false : l.capture !== capture) continue;
      if (node === target && capture) continue;
      l.fn(e);
    }
  };
  for (let i = path.length - 1; i > 0 && !stopped; i--) call(path[i], true);
  if (!stopped) call(path[0], false);
  for (let i = 1; i < path.length && !stopped; i++) call(path[i], false);
  return e;
}

export const countListeners = (node) => {
  let n = 0;
  node.walk((x) => { n += x.listeners.length; });
  return n;
};
