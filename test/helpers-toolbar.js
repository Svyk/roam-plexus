// A small fake DOM for the bottom icon bar. Nodes keep children in arrays (like the other fakes in this repo), know
// their attributes, handlers and `hidden`, and answer simple class selectors (".a.b") and "button".
export function makeToolbarWorld({ buttonWidth = 30, widthOf = null, canvasWidth = 1000, innerWidth = 1200, navigator = { platform: "MacIntel" } } = {}) {
  const docListeners = {};
  const nameWidths = widthOf ?? (() => buttonWidth);
  function mk(tag) {
    const n = {
      tag, type: "", style: {}, className: "", textContent: "", innerHTML: "", disabled: false, hidden: false, title: "",
      children: [], attrs: {}, handlers: {}, removed: false, parentNode: null,
      append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
      remove() { this.removed = true; if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
      addEventListener(t, f) { (this.handlers[t] ||= []).push(f); },
      removeEventListener(t, f) { this.handlers[t] = (this.handlers[t] || []).filter((g) => g !== f); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      removeAttribute(k) { delete this.attrs[k]; },
      classList: {
        add(c) { if (!n.classes().includes(c)) n.className = `${n.className} ${c}`.trim(); },
        remove(c) { n.className = n.classes().filter((x) => x !== c).join(" "); },
        toggle(c, on) { if (on) this.add(c); else this.remove(c); },
        contains(c) { return n.classes().includes(c); },
      },
      contains(x) { for (let c = x; c; c = c.parentNode) if (c === this) return true; return false; },
      focus() { world.doc.activeElement = this; },
      getBoundingClientRect() {
        if (this.tag === "button") return { left: 0, top: 600, width: nameWidths(this), height: 30, right: nameWidths(this), bottom: 630 };
        return { left: 100, top: 600, width: 80, height: 40, right: 180, bottom: 640 };
      },
      classes() { return String(this.className).split(/\s+/).filter(Boolean); },
      matches(sel) {
        if (sel === "button") return this.tag === "button";
        const wanted = sel.split(".").filter(Boolean);
        const have = this.classes();
        return wanted.length > 0 && wanted.every((c) => have.includes(c));
      },
      querySelectorAll(sel) { return all(this).filter((x) => x !== this && x.matches(sel)); },
      querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; },
      fire(t, e = {}) {
        const ev = { stopPropagation() {}, preventDefault() {}, target: this, ...e };
        for (const f of [...(this.handlers[t] || [])]) f(ev);
        return ev;
      },
    };
    return n;
  }
  const all = (n) => [n, ...n.children.flatMap(all)];
  const body = mk("body");
  body.classList = { toggle() {}, remove() {} };
  const world = {
    body,
    docListeners,
    doc: {
      activeElement: null,
      defaultView: { getComputedStyle: () => ({ zIndex: "50" }), addEventListener() {}, removeEventListener() {}, innerWidth, navigator },
      body,
      createElement: mk,
      querySelector: (sel) => body.querySelector(sel),
      addEventListener(t, f, cap) { (docListeners[t] ||= []).push([f, cap]); },
      removeEventListener(t, f) { docListeners[t] = (docListeners[t] || []).filter(([g]) => g !== f); },
    },
    outer: {
      parentElement: null,
      handlers: {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: world.canvasWidth, height: 700, right: world.canvasWidth, bottom: 700 }),
      addEventListener(t, f) { this.handlers[t] = f; },
      removeEventListener(t) { delete this.handlers[t]; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
    canvasWidth,
    mk,
    all: () => all(body),
    bar: () => all(body).find((n) => n.classes?.().includes("plexus-toolbar")) ?? null,
    button: (key) => all(body).find((n) => n.tag === "button" && n.attrs["data-key"] === key) ?? null,
    keys: () => all(body).filter((n) => n.tag === "button" && n.attrs["data-key"]).map((n) => n.attrs["data-key"]),
    groups: () => (world.bar()?.children ?? []).filter((n) => n.classes().includes("plexus-tb-group")),
    more: () => all(body).find((n) => n.classes?.().includes("plexus-tb-more")) ?? null,
    popover: () => all(body).find((n) => n.classes?.().includes("plexus-frames-popover")) ?? null,
    tip: () => all(body).find((n) => n.classes?.().includes("plexus-fast-tip")) ?? null,
    fireDoc(t, e = {}) { for (const [fn] of [...(docListeners[t] || [])]) fn({ stopPropagation() {}, preventDefault() {}, ...e }); },
  };
  return world;
}

export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
