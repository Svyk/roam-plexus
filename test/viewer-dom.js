// A small fake DOM for the viewer tests: elements with class sets, several listeners per type, dispatch, closest and querySelector.
export function makeDom({ width = 800, height = 600 } = {}) {
  const win = {
    innerWidth: width, innerHeight: height, listeners: {},
    Image: class { set src(v) { this._src = v; queueMicrotask(() => this.onload?.()); } get src() { return this._src; } },
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); },
    removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] ?? []).filter((f) => f !== fn); },
    getComputedStyle: () => ({ fontSize: "12px" }),
  };
  const doc = { defaultView: win, activeElement: null, listeners: {}, body: null, documentElement: null };

  const matchesOne = (el, sel) => {
    const s = sel.trim();
    const [tag, ...classes] = s.split(".");
    if (tag && el.tag !== tag.toLowerCase()) return false;
    return classes.every((c) => el.classes.has(c));
  };

  function makeEl(tag) {
    const el = {
      tag, tagName: tag.toUpperCase(), attrs: {}, classes: new Set(), children: [], style: {}, listeners: {},
      parentNode: null, nextSibling: null, isConnected: true, textContent: "", rect: null, ownerDocument: doc,
      set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); },
      get className() { return [...this.classes].join(" "); },
      classList: {
        add: (c) => el.classes.add(c),
        remove: (c) => el.classes.delete(c),
        contains: (c) => el.classes.has(c),
      },
      getAttribute: (k) => el.attrs[k] ?? null,
      setAttribute: (k, v) => { el.attrs[k] = String(v); },
      removeAttribute: (k) => { delete el.attrs[k]; },
      addEventListener: (t, fn) => { (el.listeners[t] ??= []).push(fn); },
      removeEventListener: (t, fn) => { el.listeners[t] = (el.listeners[t] ?? []).filter((f) => f !== fn); },
      dispatchEvent: (ev) => { for (const fn of [...(el.listeners[ev.type] ?? [])]) fn(ev); return true; },
      matches: (sel) => sel.split(",").some((x) => matchesOne(el, x)),
      closest: (sel) => {
        for (let n = el; n; n = n.parentNode) if (n.matches?.(sel)) return n;
        return null;
      },
      contains: (node) => {
        for (let n = node; n; n = n.parentNode) if (n === el) return true;
        return false;
      },
      append: (...nodes) => { for (const c of nodes) { el.children.push(c); c.parentNode = el; c.isConnected = true; } },
      remove: () => {
        el.isConnected = false;
        if (el.parentNode) el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
        el.parentNode = null;
      },
      insertBefore: (n, ref) => { el.children.splice(ref ? el.children.indexOf(ref) : el.children.length, 0, n); n.parentNode = el; },
      querySelector: (sel) => {
        const walk = (node) => {
          for (const c of node.children) {
            if (c.matches?.(sel)) return c;
            const hit = walk(c);
            if (hit) return hit;
          }
          return null;
        };
        return walk(el);
      },
      getBoundingClientRect: () => el.rect ?? { left: 0, top: 0, right: width, bottom: height, width, height },
      focus: () => { doc.activeElement = el; },
      setPointerCapture() {},
    };
    return el;
  }

  doc.createElement = (tag) => makeEl(tag);
  doc.body = makeEl("body");
  doc.addEventListener = (t, fn) => { (doc.listeners[t] ??= []).push(fn); };
  doc.removeEventListener = (t, fn) => { doc.listeners[t] = (doc.listeners[t] ?? []).filter((f) => f !== fn); };
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  const fire = (target, type, extra = {}) => {
    const ev = { type, target, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
    for (const fn of [...(target.listeners?.[type] ?? [])]) fn(ev);
    return ev;
  };
  return { doc, win, makeEl, fire };
}
