// A small fake DOM, editor and pack env for the selection bar and tools dock tests. Not a test file.
import { createSelectionActions } from "../src/model/selection-actions.js";

export class FakeEl extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.parent = null;
    this.style = {};
    this.attrs = {};
    this.classes = new Set();
    this.textContent = "";
    this.removed = false;
    this.offsetWidth = 120;
    this.offsetHeight = 36;
    this.captured = null;
  }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(" "); }
  get classList() {
    return {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) => { if (on) this.classes.add(c); else this.classes.delete(c); },
      contains: (c) => this.classes.has(c),
    };
  }
  append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  contains(n) { return n === this || this.children.some((c) => c.contains(n)); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setPointerCapture(id) { this.captured = id; }
  releasePointerCapture() { this.captured = null; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
}

// mousedown bubbles through the fake tree, like the real one, so a listener on the bar root sees a click on a button.
const fire = (el, type, init) => {
  const e = new Event(type, { cancelable: true });
  for (const [k, v] of Object.entries(init)) Object.defineProperty(e, k, { value: v });
  el.dispatchEvent(e);
  if (type === "mousedown") for (let n = el.parent; n; n = n.parent) n.dispatchEvent(e);
  return e;
};
export const click = (el, init = {}) => fire(el, "click", init);
export const pointer = (el, type, init = {}) => fire(el, type, init);

export const el = (id, extra = {}) => ({ id, type: "rectangle", x: 100, y: 100, width: 50, height: 40, angle: 0, isDeleted: false, groupIds: [], version: 1, ...extra });

// A world with one open editor. `elements` is the scene, `selected` the selected ids.
export function makeWorld({ elements = [], selected = [], state = {}, commands = [], settings = {}, withPick = true } = {}) {
  const body = new FakeEl("body");
  const listeners = new Map();
  const doc = new EventTarget();
  const realAdd = doc.addEventListener.bind(doc);
  const realRemove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, opts) => { listeners.set(`${type}`, (listeners.get(`${type}`) ?? 0) + 1); realAdd(type, fn, opts); };
  doc.removeEventListener = (type, fn, opts) => { listeners.set(`${type}`, (listeners.get(`${type}`) ?? 0) - 1); realRemove(type, fn, opts); };
  doc.createElement = (tag) => new FakeEl(tag);
  doc.body = body;
  doc.dialog = null;
  doc.activeElement = null;
  doc.querySelector = () => doc.dialog;
  const docPanels = {};
  const editorPanels = {};
  const panelsOf = (table) => (sel) => (table[sel] ?? []).map((r) => ({ getBoundingClientRect: () => ({ ...r, width: r.right - r.left, height: r.bottom - r.top }) }));
  doc.querySelectorAll = panelsOf(docPanels);

  const timers = [];
  let timerId = 0;
  const winListeners = new Map();
  const win = new EventTarget();
  const realWinAdd = win.addEventListener.bind(win);
  const realWinRemove = win.removeEventListener.bind(win);
  win.addEventListener = (type, fn, opts) => { winListeners.set(type, (winListeners.get(type) ?? 0) + 1); realWinAdd(type, fn, opts); };
  win.removeEventListener = (type, fn, opts) => { winListeners.set(type, (winListeners.get(type) ?? 0) - 1); realWinRemove(type, fn, opts); };
  win.setTimeout = (fn, ms) => { timerId += 1; timers.push({ id: timerId, fn, ms }); return timerId; };
  win.clearTimeout = (id) => { const at = timers.findIndex((t) => t.id === id); if (at >= 0) timers.splice(at, 1); };
  win.innerWidth = 1400;
  win.innerHeight = 900;
  const store = new Map();
  win.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  doc.defaultView = win;

  const changeHandlers = [];
  const scrollHandlers = [];
  const app = {
    state: {
      zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800,
      activeTool: { type: "selection" }, cursorButton: "up",
      selectedElementIds: Object.fromEntries(selected.map((i) => [i, true])),
      ...state,
    },
    onChangeEmitter: { on: (fn) => { changeHandlers.push(fn); return () => { changeHandlers.splice(changeHandlers.indexOf(fn), 1); }; } },
    onScrollChangeEmitter: { on: (fn) => { scrollHandlers.push(fn); return () => { scrollHandlers.splice(scrollHandlers.indexOf(fn), 1); }; } },
    tools: [],
    setActiveTool: (t) => { app.tools.push(t); app.state = { ...app.state, activeTool: { type: t.type } }; },
  };
  const container = new FakeEl("div");
  container.focused = [];
  container.matches = (sel) => sel === ".excalidraw-container";
  container.focus = (opts) => { container.focused.push(opts); doc.activeElement = container; };
  container.querySelectorAll = panelsOf(editorPanels);
  const ed = { app, drawingUid: "uid000001", el: container };

  let openHandlers = [];
  let closeHandlers = [];
  const toasts = [];
  const states = [];
  const written = [];
  const picks = [];
  const forms = [];
  const ran = [];
  const settingsNow = { ...settings };
  const settingListeners = new Set();
  const live = new Map();
  const queue = [];

  const rows = commands.map((c) => ({ ...c, run: c.run ?? ((ctx) => { ran.push([c.id, ctx]); }) }));
  const env = {
    doc, win,
    onEditorOpen: (fn) => { openHandlers.push(fn); return () => { openHandlers = openHandlers.filter((h) => h !== fn); }; },
    onEditorClose: (fn) => { closeHandlers.push(fn); return () => { closeHandlers = closeHandlers.filter((h) => h !== fn); }; },
    listen: (target, type, handler, options) => { target.addEventListener(type, handler, options); return () => target.removeEventListener(type, handler, options); },
    editor: () => ed,
    need: () => ed,
    live: () => (live.has("scene") ? live.get("scene") : elements).filter((e) => !e.isDeleted),
    all: () => elements,
    selected: () => (live.has("scene") ? live.get("scene") : elements).filter((e) => !e.isDeleted && app.state.selectedElementIds[e.id]),
    scripted: () => false,
    settings: () => ({ selectionBar: true, toolbarPins: "[]", toolsDock: "auto", ...settingsNow }),
    setSetting: async (id, value) => { written.push([id, value]); settingsNow[id] = value; for (const cb of [...settingListeners]) cb(id, value); return true; },
    onSettingChange: (cb) => { settingListeners.add(cb); return () => settingListeners.delete(cb); },
    commands: () => rows,
    selectionActions: createSelectionActions({ warn() {} }),
    toast: (m, o) => toasts.push([m, o]),
    setAppState: (_ed, patch) => { states.push(patch); app.state = { ...app.state, ...patch }; return true; },
    pick: withPick ? async ({ items, title }) => { picks.push({ items, title }); const a = queue.shift(); return typeof a === "string" ? items.find((i) => i.id === a) ?? null : null; } : undefined,
    form: async (spec) => { forms.push(spec); const a = queue.shift(); return a === undefined ? null : a; },
  };

  const world = {
    env, doc, win, body, app, ed, container, docPanels, editorPanels, toasts, states, written, picks, forms, ran, timers, listeners, winListeners, rows, settingsNow, store,
    answers: queue,
    setElements: (list) => { live.set("scene", list); },
    open() { for (const h of [...openHandlers]) h(ed); },
    close() { for (const h of [...closeHandlers]) h({ drawingUid: "uid000001" }); },
    change() { for (const h of [...changeHandlers]) h(); },
    scroll() { for (const h of [...scrollHandlers]) h(); },
    select(ids) { app.state = { ...app.state, selectedElementIds: Object.fromEntries(ids.map((i) => [i, true])) }; world.change(); },
    patch(p) { app.state = { ...app.state, ...p }; world.change(); },
    runTimers() { const due = timers.splice(0); for (const t of due) t.fn(); },
    bars: () => body.children.filter((c) => c.classes.has("plexus-sbar")),
    docks: () => body.children.filter((c) => c.classes.has("plexus-dock-island")),
    handlerCount: () => changeHandlers.length + scrollHandlers.length + openHandlers.length + closeHandlers.length,
  };
  return world;
}
