// A stand-in for the Excalidraw 0.18 App as far as drop chutes touch it: the scene, app state, the store that turns
// changes into undo steps, and a native drag. The store follows packages/excalidraw/store.ts of 0.18.0: a capture is
// scheduled and happens at the next render; updateScene records at once only for IMMEDIATELY and then keeps the last
// recorded version of anything with unrecorded changes.
import { baseElement } from "../src/model/embeds.js";
import { createEditorEvents, createPackEnv } from "../src/packs/env.js";
import { directGuard } from "../src/host/guard.js";

export const frame = (id, x, y, w = 600, h = 400, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: null, ...extra });
export const rect = (id, x, y, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 80), ...extra });
export const arrow = (id, x, y, dx, dy, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.abs(dx), Math.abs(dy)),
  points: [[0, 0], [dx, dy]], startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", ...extra,
});

const clone = (v) => structuredClone(v);
const mapOf = (els) => new Map(els.map((e) => [e.id, clone(e)]));

export function fakeApp(elements, state = {}) {
  let scene = elements.map(clone);
  let snapshot = { elements: mapOf(scene), selected: {} };
  const undo = [];
  const changes = new Set();
  let scheduled = false;

  const record = (next, selected) => {
    const prev = snapshot;
    const differs = next.size !== prev.elements.size || [...next].some(([id, e]) => prev.elements.get(id)?.versionNonce !== e.versionNonce)
      || JSON.stringify(prev.selected) !== JSON.stringify(selected);
    snapshot = { elements: new Map([...next].map(([id, e]) => [id, clone(e)])), selected: { ...selected } };
    if (differs) undo.push(prev);
  };
  const render = () => {
    if (scheduled) {
      scheduled = false;
      record(mapOf(scene), app.state.selectedElementIds);
    }
    for (const cb of [...changes]) cb(scene, app.state);
  };
  const app = {
    state: {
      width: 1600, height: 900, offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0, zoom: { value: 1 }, activeTool: { type: "selection" },
      selectedElementIds: {}, selectedGroupIds: {}, selectedElementsAreBeingDragged: false, ...state,
    },
    store: { shouldCaptureIncrement: () => { scheduled = true; } },
    onChangeEmitter: { on: (cb) => { changes.add(cb); return () => changes.delete(cb); } },
    getSceneElementsIncludingDeleted: () => scene,
    updateScene({ elements: next, appState, captureUpdate } = {}) {
      if (captureUpdate === "IMMEDIATELY" || captureUpdate === "NEVER") {
        const committed = next ? mapOf(next) : new Map(snapshot.elements);
        if (next) {
          for (const now of scene) {
            if (!committed.has(now.id)) continue;
            const was = snapshot.elements.get(now.id);
            if (!was) committed.delete(now.id);
            else if (was.version < now.version) committed.set(now.id, was);
          }
        }
        const selected = appState?.selectedElementIds ?? snapshot.selected;
        if (captureUpdate === "IMMEDIATELY") record(committed, selected);
        else snapshot = { elements: committed, selected };
      }
      if (appState) app.state = { ...app.state, ...appState };
      if (next) scene = next;
      render();
    },
  };
  return {
    app,
    get scene() { return scene; },
    byId: (id) => scene.find((e) => e.id === id),
    live: () => scene.filter((e) => !e.isDeleted),
    changeListeners: () => changes.size,
    undoDepth: () => undo.length,
    undo() {
      const back = undo.pop();
      if (!back) return false;
      scene = [...back.elements.values()].map(clone);
      snapshot = back;
      app.state = { ...app.state, selectedElementIds: { ...back.selected } };
      render();
      return true;
    },
    // Moves elements the way Excalidraw does while dragging: in place, versions bumped, nothing recorded yet.
    drag(ids, dx, dy) {
      app.state = { ...app.state, selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])), selectedElementsAreBeingDragged: true };
      scene = scene.map((e) => (ids.includes(e.id) || ids.includes(e.containerId) ? { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1, versionNonce: Math.random() } : e));
      render();
    },
    // Excalidraw's own pointer up after a drag: the record is asked for, then it renders.
    nativeUp() {
      app.state = { ...app.state, selectedElementsAreBeingDragged: false };
      app.store.shouldCaptureIncrement();
      render();
    },
  };
}

// The real pack env over a fake app, with document listeners and timers driven by hand.
export function chuteHarness(elements, { state, selection, editor = true } = {}) {
  const excali = fakeApp(elements, state);
  const toasts = [];
  const handlers = new Map();
  const timers = new Map();
  const added = [];
  let timerId = 0;
  const win = {
    setTimeout: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id) => { timers.delete(id); },
  };
  const node = (tag) => {
    const n = {
      tag, className: "", textContent: "", style: {}, attrs: {}, children: [], parent: null,
      setAttribute(k, v) { n.attrs[k] = v; },
      append(...kids) { for (const k of kids) { k.parent = n; n.children.push(k); } },
      remove() { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
      closest: () => n,
    };
    return n;
  };
  const doc = { defaultView: win, body: node("body"), createElement: (tag) => { const n = node(tag); added.push(n); return n; } };
  const canvas = { matches: () => true };
  const el = node("div");
  if (selection) excali.app.state.selectedElementIds = Object.fromEntries(selection.map((id) => [id, true]));
  const events = createEditorEvents();
  let open = editor;
  const native = {
    activeEditor: () => (open ? { app: excali.app, el, drawingUid: "uid000001" } : null),
    selectedElementIds: (app) => Object.keys(app.state.selectedElementIds).filter((id) => app.state.selectedElementIds[id]),
  };
  const env = createPackEnv({
    doc, native, guard: directGuard, editorEvents: events, getSettings: () => ({ animation: "off" }),
    toaster: { show: (message, opts) => toasts.push({ message, opts }) }, measure: (s, f) => s.length * f * 0.5,
  });
  const listen = (_target, type, handler) => {
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(handler);
    return () => handlers.get(type).delete(handler);
  };
  const fire = (type, event) => { for (const h of [...(handlers.get(type) ?? [])]) h(event); };
  const tick = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } };
  const pointer = (x, y, extra = {}) => ({ button: 0, clientX: x, clientY: y, target: canvas, ...extra });
  // A whole drag as Roam would see it: our capture listeners run before Excalidraw's own, timers after both.
  const dragTo = (ids, from, to, extra = {}) => {
    fire("pointerdown", pointer(from.x, from.y, extra));
    excali.drag(ids, to.x - from.x, to.y - from.y);
    fire("pointerup", pointer(to.x, to.y, extra));
    excali.nativeUp();
    tick();
  };
  const click = (x, y, extra = {}) => {
    fire("pointerdown", pointer(x, y, extra));
    fire("pointerup", pointer(x, y, extra));
    tick();
  };
  return {
    excali, env: { ...env, listen }, toasts, handlers, timers, added, doc, win, el, canvas, events, fire, tick, pointer, dragTo, click,
    messages: () => toasts.map((t) => t.message), close: () => { open = false; },
  };
}
