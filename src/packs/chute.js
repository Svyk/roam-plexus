// Drop chutes: a parked pill that sends elements dropped on it into a far-away frame. Pure logic in src/model/chute.js.
// Scene only: nothing here writes the graph.
import { buildChute, chuteAt, chuteClicked, chuteFrameName, chuteOf, countSpot, labelOf, planSend, syncChutes } from "../model/chute.js";
import { isFrameLike, replaceById } from "../model/elements.js";
import { liveFrames } from "../model/frame-tools.js";
import { elementBounds, viewportToScene } from "../model/scene.js";
import { animateTo, createViewHistory } from "../host/camera.js";
import { motionOk } from "../host/theme.js";
import { createChuteCounts } from "../view/chute-counts.js";
import { pulseRing } from "../view/pulse-ring.js";

export const id = "chute";
export const group = "Frames";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const SLOP_PX = 4;
const REFUSALS = {
  broken: () => "That chute's frame was deleted",
  frame: () => "A frame cannot go inside a frame",
  locked: () => "Locked elements stay where they are",
  chute: () => "A chute cannot be sent",
  inside: (name) => `Already in ${name}`,
  full: (name) => `${name} is full and locked`,
};

// Gestures and edits during which the pack leaves the scene alone.
const BUSY = ["newElement", "resizingElement", "isResizing", "isRotating", "editingTextElement", "editingFrame", "selectedElementsAreBeingDragged"];

const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };
const stateOf = (app) => { try { return app?.getAppState?.() ?? app?.state ?? {}; } catch { return {}; } };
const geometry = (el) => [el.x, el.y, el.width, el.height, el.angle || 0];

function sceneAt(ed, event) {
  const rect = ed.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
  return viewportToScene({ x: event.clientX, y: event.clientY, appState: { ...stateOf(ed.app), offsetLeft: rect.left, offsetTop: rect.top } });
}

// Excalidraw records a drag as its own undo step right after pointer up. While held, that record is not asked for, so
// the send that follows records the drag and the move together: one undo puts everything back where it started.
// Null when this Excalidraw has no store to hold (the send is then a second undo step).
function holdCapture(app) {
  const store = app?.store;
  const real = store?.shouldCaptureIncrement;
  if (typeof real !== "function") return null;
  store.shouldCaptureIncrement = () => {};
  return { release: () => { store.shouldCaptureIncrement = real; } };
}

// Records the held drag as Excalidraw would have: ask for the record, then render once.
function commitHeld(app) {
  try {
    app.store.shouldCaptureIncrement();
    app.updateScene({ appState: {} });
  } catch (error) { console.warn("[plexus] chute could not record the drag", error); }
}

// The dragged elements moved (and were not resized or rotated) since the pointer went down.
function dragged(before, elements) {
  let moved = false;
  for (const el of elements) {
    const was = before.get(el.id);
    if (!was) return false;
    const now = geometry(el);
    if (el.type !== "arrow" && el.type !== "line" && el.type !== "text" && (now[2] !== was[2] || now[3] !== was[3] || now[4] !== was[4])) return false;
    if (now[0] !== was[0] || now[1] !== was[1]) moved = true;
  }
  return moved;
}

// The last pointer position in scene coordinates, or null when it was never over the canvas.
function pointerOnCanvas(app) {
  const p = app?.lastViewportPosition;
  const s = app?.state ?? {};
  if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return null;
  const left = s.offsetLeft || 0;
  const top = s.offsetTop || 0;
  if (p.x <= left || p.y <= top || p.x >= left + (s.width || 0) || p.y >= top + (s.height || 0)) return null;
  return viewportToScene({ x: p.x, y: p.y, appState: s });
}

export function commands(env) {
  return [
    {
      id: "make",
      label: "Make a drop chute for this frame",
      short: "Drop chute",
      keywords: ["send", "favorites", "collect", "pill", "portal", "inbox"],
      when: { min: 1, max: 1, types: ["frame"] },
      hint: "Adds a pill that sends what you drop on it into the frame",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const ids = new Set(env.selectedIds(ed.app));
        const picked = liveFrames(env.live(ed.app)).filter((f) => ids.has(f.id));
        if (picked.length !== 1) return env.toast("Select one frame first");
        const elements = buildChute({ elements: env.live(ed.app), frame: picked[0], pointer: pointerOnCanvas(ed.app), measure: env.measure, newId: env.newId });
        env.insert(ed, "Make drop chute", elements);
      },
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  const win = env.win ?? globalThis;
  let down = null;
  let pending = null;
  let live = null; // the open drawing: { app, ed, off, counts }
  const taken = new Map(); // drawing uid -> Map(chute id -> Set of element ids sent this time)

  const takenBy = (drawingUid, chuteId) => {
    if (!taken.has(drawingUid)) taken.set(drawingUid, new Map());
    const drawing = taken.get(drawingUid);
    if (!drawing.has(chuteId)) drawing.set(chuteId, new Set());
    return drawing.get(chuteId);
  };
  // What a chute took is what is still in its frame, so an undo takes it off the count and a redo puts it back.
  const paint = (ed, elements) => {
    if (!live?.counts) return;
    const drawing = taken.get(ed.drawingUid);
    const state = stateOf(ed.app);
    const zoom = state.zoom?.value || 1;
    const byId = drawing?.size ? new Map(elements.map((el) => [el.id, el])) : null;
    const rows = !byId ? [] : elements.filter((el) => chuteOf(el) && drawing.has(el.id) && byId.has(chuteOf(el).frame) && !el.customData.plexus.hidden).map((pill) => {
      const spot = countSpot(pill, labelOf(elements, pill));
      return {
        id: pill.id,
        count: [...drawing.get(pill.id)].filter((id) => byId.get(id)?.frameId === chuteOf(pill).frame).length,
        x: (spot.x + (state.scrollX || 0)) * zoom + (state.offsetLeft || 0),
        y: (spot.y + (state.scrollY || 0)) * zoom + (state.offsetTop || 0),
        size: 13 * spot.scale * zoom,
      };
    });
    live.counts.paint(rows, { dark: state.theme === "dark" });
  };
  let syncing = false;
  // Whether the scene has a chute pill, looked at once per scene array: Excalidraw keeps the same array until elements change,
  // so a pointer move or a scroll costs nothing on a drawing without a chute.
  let seen = { all: null, pills: false };
  const hasPills = (app) => {
    const all = env.all(app);
    if (seen.all !== all) seen = { all, pills: all.some((el) => !el.isDeleted && !!chuteOf(el)) };
    return seen.pills;
  };
  const refresh = () => {
    if (syncing || !live) return;
    const ed = env.editor();
    if (!ed || ed.app !== live.app) return;
    if (!hasPills(ed.app)) {
      // The last pill just went: its count goes with it, once.
      if (live.painted) { live.painted = false; live.counts?.paint([]); }
      return;
    }
    live.painted = true;
    let elements = env.live(ed.app);
    const state = stateOf(ed.app);
    if (!pending && !state.viewModeEnabled && !BUSY.some((key) => state[key])) {
      const changed = syncChutes(elements, env.measure);
      if (changed.size) {
        syncing = true;
        try { env.apply(ed, "Chute name", (current) => replaceById(current, changed), { undo: false }); } finally { syncing = false; }
        elements = env.live(ed.app);
      }
    }
    paint(ed, elements);
  };
  let unring = null;
  const jump = async (ed, chuteId) => {
    const elements = env.live(ed.app);
    const chute = elements.find((el) => el.id === chuteId);
    if (!chute) return;
    const frame = elements.find((el) => el.id === chuteOf(chute).frame && isFrameLike(el));
    if (!frame) return env.toast(REFUSALS.broken());
    const history = createViewHistory();
    history.push(ed.app);
    env.select(ed, []); // the chute would otherwise stay selected off screen
    const animate = motionOk(doc, env.settings().animation);
    const result = await animateTo(ed.app, elementBounds(frame), { maxZoom: 1, animate, doc });
    if (env.editor()?.app !== ed.app) return;
    unring?.();
    unring = result.rect ? pulseRing({ doc, rect: result.rect, setTimeout: (fn, ms) => win.setTimeout(fn, ms), clearTimeout: (t) => win.clearTimeout(t) }) : null;
    if (!result.moved) return;
    env.toast(`Jumped to ${chuteFrameName(elements, frame.id)}`, {
      action: { label: "Back", run: () => { if (env.editor()?.app === ed.app) void history.back(ed.app, { animate, doc }); } },
    });
  };

  const detach = () => {
    unring?.();
    unring = null;
    live?.off?.();
    live?.counts?.dispose();
    live = null;
  };
  const attach = (ed) => {
    if (live?.app === ed.app) return refresh(); // already open: setup on an open drawing reports it a second time
    if (live) detach();
    const container = ed.el?.closest?.(".excalidraw") ?? ed.el;
    live = { app: ed.app, drawingUid: ed.drawingUid, off: null, counts: container?.append ? createChuteCounts({ doc, container }) : null };
    try { live.off = ed.app.onChangeEmitter?.on?.(() => { try { refresh(); } catch (error) { console.warn("[plexus] chute refresh failed", error); } }) ?? null; }
    catch (error) { console.warn("[plexus] chute subscribe failed", error); }
    refresh();
  };

  const refuse = (ed, chute, reason) => {
    const say = REFUSALS[reason];
    if (say) env.toast(say(chuteFrameName(env.live(ed.app), chuteOf(chute).frame) || "that frame"));
  };
  const plan = (ed, chute, selected, was) => planSend(env.all(ed.app), { selected: selected.map((el) => el.id), frameId: chuteOf(chute).frame, was });
  const selection = (ed) => env.selected(ed.app, { groups: true, boundText: true });

  // Runs after Excalidraw finished the drag. `held`: the drag is not recorded yet.
  const send = (job) => {
    const { ed, held } = job;
    held?.release();
    let done = false;
    try {
      if (env.editor()?.app !== ed.app) return;
      const chute = env.live(ed.app).find((el) => el.id === job.chuteId);
      if (!chute || !dragged(job.before, selection(ed))) return;
      const made = plan(ed, chute, selection(ed), job.was);
      if (made.reason) return refuse(ed, chute, made.reason);
      if (held) ed.app.store.shouldCaptureIncrement();
      done = env.apply(ed, "Send to chute", made.next, {
        appState: { selectedElementIds: {}, selectedGroupIds: {}, selectedLinearElement: null },
        ...(held ? { captureUpdate: "EVENTUALLY" } : {}),
      });
      if (done) {
        const ids = takenBy(ed.drawingUid, chute.id);
        for (const id of made.sent) ids.add(id);
        paint(ed, env.live(ed.app));
        env.toast(`Sent ${made.sent.length} to ${chuteFrameName(env.live(ed.app), chuteOf(chute).frame)}`);
      }
    } finally {
      if (held && !done) commitHeld(ed.app);
    }
  };
  const flush = () => {
    const job = pending;
    if (!job) return;
    pending = null;
    win.clearTimeout?.(job.timer);
    send(job);
  };

  const onDown = (e) => {
    flush();
    down = null;
    if (e.button !== 0 || !onCanvas(e.target)) return;
    const ed = env.editor();
    if (!ed) return;
    const state = stateOf(ed.app);
    if (state.activeTool?.type !== "selection") return;
    const all = env.live(ed.app);
    if (!all.some(chuteOf)) return;
    const at = sceneAt(ed, e);
    const modified = e.shiftKey || e.altKey || e.ctrlKey || e.metaKey;
    down = {
      app: ed.app, x: e.clientX, y: e.clientY, onChute: !!chuteAt(all, at), clicked: modified ? null : chuteClicked(all, at)?.id ?? null,
      before: new Map(all.map((el) => [el.id, geometry(el)])), was: new Map(all.map((el) => [el.id, el.frameId ?? null])),
    };
  };

  // Capture phase: runs before Excalidraw's own pointer up, while the gesture is still in the app state.
  const onUp = (e) => {
    const start = down;
    down = null;
    if (!start || e.button !== 0) return;
    const ed = env.editor();
    if (!ed || ed.app !== start.app) return;
    const state = stateOf(ed.app);
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < SLOP_PX) {
      // A click: jump once Excalidraw has finished selecting what was clicked.
      if (!start.clicked || state.editingTextElement) return;
      win.setTimeout(() => {
        if (env.editor()?.app !== ed.app) return;
        void jump(ed, start.clicked).catch((error) => console.warn("[plexus] chute jump failed", error));
      }, 0);
      return;
    }
    // Only a plain move: not a chute being moved, a duplicate, a resize, a rotation, a box selection or a point edit.
    if (start.onChute || e.altKey || state.viewModeEnabled || state.editingGroupId || state.newElement || state.selectionElement
      || state.resizingElement || state.isResizing || state.isRotating || state.selectedLinearElement?.isDragging
      || state.selectedElementsAreBeingDragged === false) return;
    const selected = selection(ed);
    if (!selected.length) return;
    const chute = chuteAt(env.live(ed.app), sceneAt(ed, e), new Set(selected.map((el) => el.id)));
    if (!chute) return;
    const made = plan(ed, chute, selected, start.was);
    if (made.reason) return refuse(ed, chute, made.reason);
    const job = { ed, chuteId: chute.id, before: start.before, was: start.was, held: holdCapture(ed.app) };
    pending = job;
    job.timer = win.setTimeout(() => { if (pending === job) flush(); }, 0);
  };

  const offs = [
    env.listen(doc, "pointerdown", onDown, { capture: true }),
    env.listen(doc, "pointerup", onUp, { capture: true }),
    env.onEditorOpen?.(attach),
    env.onEditorClose?.(({ drawingUid } = {}) => {
      taken.delete(drawingUid);
      if (live?.drawingUid === drawingUid) detach();
    }),
  ];
  return () => {
    for (const off of offs) off?.();
    flush();
    detach();
    taken.clear();
    down = null;
  };
}
