import { CAUSE_LAYOUTS, EXTRA_LAYOUTS, FLOW_LAYOUT, LAYOUTS, allUids, drawnTree, editableText, flowEditable, flowParts, isExcludedString, plainText, hasMarkup, taskParts, treeFromPull, visibleNodes, countHidden, budgetFolds, foldUids, nearestInDirection, levelFoldChanges, boundaryLabelId, boundaryLabelOf, boundaryLabelPatches, boundaryLabelPlace, boundaryStylePatch, sanitizeBoundaryStyle, BOUNDARY_LABEL_FONT } from "../model/mindmap.js";
import { newElement } from "../model/elements.js";
import { flowStructure } from "../model/flow.js";
import { rawText } from "../model/raw-text.js";
import { resolveDrop } from "../model/mmdrop.js";
import { ROOT_H, ROOT_W, elementBoxes, freeRootSpot } from "../model/mm-place.js";
import { fitZoomInsets, viewportToScene } from "../model/scene.js";
import { linkTarget, parseIndent } from "../model/mmextra.js";
import { applyOps, boundaryId, bump, edgeId, hullId, idPrefix, isEmptyOps, makeSizer, mmOf, nodeId, patchMarker, planMap, projectionIds, reconcile, textId } from "../model/mmsync.js";
import { TWEEN_MAX_ELEMENTS, TWEEN_MS, branchColours, paletteIdFor, shuffleColours, tweenCount, tweenElements } from "../model/mm-look.js";
import { applyNodeStyle, groupedBranchOf, isUnboxed, nodeView, setBoxed, subtreeUids, toggleBranchGroup, zoomCycleNext } from "../model/mm-edit.js";
import { installMmChrome } from "./mm-chrome.js";
import { openOutlinePrompt } from "./outline-prompt.js";
import { openFormPrompt } from "./form-prompt.js";
import { openMmDock } from "./mm-dock.js";
import { MAX_LINKS, addLink, linkNoteString, newLinkId, relabelLink, removeLink, sanitizeLinks, xlinkId } from "../model/mm-cross.js";
import { PRIORITIES, applyTaskMeta, parseTaskDate, taskDisplayString, taskMeta } from "../model/mm-task.js";
import { carryFields, decoFileId, iconByName, sanitizeDeco } from "../model/mm-deco.js";
import { CLIP_CAP, PAYLOAD_MIME, branchOutline, branchPayload, parsePayload, payloadJson, sameOutline } from "../model/mm-clip.js";
import { iconSvg } from "../model/icon-set.js";
import { svgToDataURL } from "../model/svg-to-elements.js";
import { embedRefOf } from "../model/mmsync.js";
import { matchesSpec, resolveKey } from "../model/keymap.js";
import { createMathCache, mathKey, renderMath } from "../model/md-math.js";
import { MATH_COLOR, pictureData } from "../model/mm-math.js";
import { svgDataURLFromText } from "../model/image-tools.js";

const NODE_CAP = 500;
const DELETE_WINDOW_MS = 3000;
const LOAD_WAIT_MS = 5000;
const MAX_WAIT_MS = 4000;
const QUEUE_POLL_MS = 200;
const QUEUE_SHOW_MS = 2500;
const FORCE_MARK_MS = 5000;
const PLACEHOLDER_WINDOW_MS = 30000;
const DRAG_START_PX = 4;
const TASK_MACRO_LEN = "{{[[TODO]]}}".length;
const PLACEHOLDER_CHILD = "New idea";
const PLACEHOLDER_ROOT = "Central idea";
const GROW_HINT = "Use Tab / Enter to grow this map";
const FOLLOW_HINT = "Mind-map nodes follow the outline; Alt+Backspace deletes a branch";
const MARKUP_HINT = "Edit this node in the outline (it has links or formatting)";
const WRITE_FAILED = "Could not update the outline";
const QUEUE_PENDING = "Outline update pending";
const CHANGED_ELSEWHERE = "Block changed elsewhere; not overwritten";
const LABEL_HINT = "Edit the attribute block in the outline";
const FLOW_LABEL_HINT = "Edit the Yes:/No: prefix in the outline";
const FLOW_LAYOUT_HINT = "Flow layout: change it from the map menu";
const FLOW_STEPS_HINT = "Flow steps follow the outline";
const FLOW_ATTR_HINT = "Not used in flow layout";
const LANE_ID_RE = /^pmm-.+-lane-/;
const SELF_MOVE = "Cannot move a branch into itself";
const CHANGE_BACK = "choose again to change back";
const ATTR_HINT = "Attribute blocks show as labelled edges (Plexus menu to turn off)";
const GESTURE_FIELDS = ["editingTextElement", "newElement", "resizingElement", "multiElement", "editingLinearElement"];
const INPUT_ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const ARROWS = { ArrowRight: "right", ArrowLeft: "left", ArrowDown: "down", ArrowUp: "up" };
const LETTERS = new Set(["KeyF", "KeyL", "KeyP", "KeyB", "KeyX", "KeyC", "KeyV", "KeyZ", "KeyD", "KeyE", "KeyR", "KeyI"]);
const ONE_SHOT = new Set(["V", "Z", "D", "E", "R", "I"]);
const CARRY_CAP = 400;
const MATH_BATCH = 10;
const PIC_CAP = 100;
const PIC_BATCH = 4;
const LINK_DRAG_PX = 6;
const FOLD_DIGITS = { Digit0: 0, Digit1: 1, Digit2: 2, Digit3: 3 };
const BOUNDARY_IDS = Object.freeze({ boundary: boundaryId, hull: hullId });
/** Setting (boolean, default false): Alt+1..3 close only the nodes at that depth and keep the folds below them. */
export const FOLD_KEEPS_NESTED_KEY = "mindMapFoldKeepsNested";

// The mounted mind map of an editor, for command packs. Set while the editor is mounted.
const DOORS = new WeakMap();
export const mindMapDoor = (app) => (app && typeof app === "object" ? DOORS.get(app) ?? null : null);
/** Register a door for an editor app; returns the function that removes it. The mount does this; tests use it too. */
export function registerMindMapDoor(app, door) {
  DOORS.set(app, door);
  return () => { if (DOORS.get(app) === door) DOORS.delete(app); };
}

const defaultRaf = (fn) => (typeof globalThis.requestAnimationFrame === "function" ? globalThis.requestAnimationFrame(fn) : setTimeout(fn, 16));
const defaultGuardedWrite = (app, { next, captureUpdate } = {}) => {
  const current = app.getSceneElementsIncludingDeleted?.() ?? [];
  app.updateScene({ elements: typeof next === "function" ? next(current) : next, ...(captureUpdate ? { captureUpdate } : {}) });
  return true;
};
const defaultCaf = (id) => (typeof globalThis.cancelAnimationFrame === "function" ? globalThis.cancelAnimationFrame(id) : clearTimeout(id));

function findNode(tree, uid) {
  if (!tree) return null;
  const stack = [{ node: tree, parent: null }];
  while (stack.length) {
    const { node, parent } = stack.pop();
    if (node.uid === uid) return { node, parent };
    for (const c of node.children) stack.push({ node: c, parent: node });
  }
  return null;
}

function rawWalk(raw, fn) {
  const stack = raw ? [raw] : [];
  while (stack.length) {
    const n = stack.pop();
    fn(n);
    for (const c of n[":block/children"] || []) stack.push(c);
  }
}

// Controller for mind maps. Nothing is registered until mount(); every listener, watch and portal dies with the editor.
export function createMindMap({ doc, api = globalThis.roamAlphaAPI, writer, measurer, native, toaster, raf = defaultRaf, caf = defaultCaf, now = () => Date.now(), zIndexFor = () => 1000, guardedWrite = defaultGuardedWrite, getTagColors = () => new Map(), createLaneRegions = async () => [], askForm = null, getOverrides = () => null, getMathEngine = () => null, loadPicture = null, getSettings = () => null }) {
  const sessions = new Map();
  // The branch copied or cut last (shared by every drawing in this window) and the looks waiting for blocks that are new.
  let clip = null;
  const carry = new Map();
  const askFormWith = (zIndex) => askForm || ((spec) => new Promise((resolve) => {
    let result = null;
    const { onSubmit: _s, onClose: _c, ...rest } = spec;
    const handle = openFormPrompt({ ...rest, doc, zIndex: (zIndex ?? 1000) + 3, onSubmit: (values) => { result = values; }, onClose: () => resolve(result) });
    if (!handle) resolve(null);
  }));
  const laneFlights = new Map();
  let disposed = false;

  const warn = (what, error) => console.warn(`[plexus] mind map ${what} failed`, error);
  const toast = (message, opts) => { try { toaster.show(message, opts); } catch (error) { warn("toast", error); } };
  const failToast = () => toast(WRITE_FAILED, { kind: "error" });

  function blockString(uid) {
    try {
      const raw = api.data.pull("[:block/string]", [":block/uid", uid]);
      return typeof raw?.[":block/string"] === "string" ? raw[":block/string"] : null;
    } catch { return null; }
  }
  const textOf = (uid, node) => plainText(taskDisplayString(node.string), blockString);
  const sizer = makeSizer((text, size) => measurer.measure(text, size));
  const readSetting = (key, fallback) => {
    try { const v = getSettings?.()?.[key]; return v === undefined || v === null ? fallback : v; } catch { return fallback; }
  };
  // Formula nodes: each formula is drawn once per size and kept (failures too), so a refresh draws nothing again.
  const MATH = createMathCache();
  const mathOf = (tex, size) => MATH.get(mathKey(tex, true, size, MATH_COLOR)) ?? null;
  // Picture nodes: each address is loaded once and kept (failures too), so a refresh loads nothing again.
  const PICS = new Map();
  const pictureFor = (url) => PICS.get(url) ?? null;
  const readPicture = loadPicture || (async (url) => {
    const win = doc.defaultView ?? globalThis;
    const file = await api.file.get({ url });
    if (!file) throw new Error("no file");
    const rawURL = typeof file === "string" ? file : typeof file.dataURL === "string" ? file.dataURL : await new Promise((resolve, reject) => {
      const r = new win.FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("read failed"));
      r.readAsDataURL(file);
    });
    const { dataURL, mimeType } = pictureData(rawURL, url);
    const size = await new Promise((resolve, reject) => {
      const img = new win.Image();
      img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve({ width: img.naturalWidth, height: img.naturalHeight }) : reject(new Error("empty image")));
      img.onerror = () => reject(new Error("decode failed"));
      img.src = dataURL;
    });
    return { dataURL, mimeType, ...size };
  });
  const tagColors = () => { try { return getTagColors() || new Map(); } catch (error) { warn("tag colours", error); return new Map(); } };

  // One lane-region request in flight per drawing; frames asked for while it runs are merged into one queued re-run.
  function requestLaneRegions(drawingUid, frames) {
    if (disposed || !drawingUid || !frames.length) return;
    const flight = laneFlights.get(drawingUid);
    if (flight) {
      for (const f of frames) flight.queued.set(f.id, f);
      return;
    }
    const state = { queued: new Map() };
    laneFlights.set(drawingUid, state);
    (async () => {
      let batch = frames;
      while (batch.length && !disposed) {
        try { await createLaneRegions(drawingUid, batch); } catch (error) { warn("lane regions", error); }
        batch = [...state.queued.values()];
        state.queued.clear();
      }
    })().finally(() => { laneFlights.delete(drawingUid); });
  }

  function mount({ app, containerEl, outerEl, zIndex, drawingUid = null } = {}) {
    if (disposed || !app || !containerEl) return () => {};
    const s = createSession({ app, containerEl, outerEl, zIndex, drawingUid });
    sessions.set(app, s);
    DOORS.set(app, s);
    return () => { s.dispose(); if (sessions.get(app) === s) sessions.delete(app); if (DOORS.get(app) === s) DOORS.delete(app); };
  }

  function createSession({ app, containerEl, outerEl, zIndex, drawingUid }) {
    let alive = true;
    const trees = new Map();
    const watches = new Map();
    const rootPos = new Map();
    const pendingRefresh = new Set();
    const pendingFinished = new Set();
    const mathQueued = new Set();
    const mathRoots = new Set();
    const mathWork = [];
    const picQueued = new Set();
    const picRoots = new Set();
    const picWork = [];
    let picBusy = false;
    let mathBusy = false;
    const idleRefresh = new Set();
    const lastRoot = new Map();
    const truncatedToast = new Set();
    const offs = [];
    let snapshot = new Map();
    let lastNonce = null;
    let prevEditingId = null;
    let dirty = false;
    let scheduled = null;
    let deleteToasted = false;
    let pendingDelete = null;
    let dock = null;
    let linkDrag = null;
    const rearranging = new Set();
    let input = null;
    const fontSig = new Map();
    let loadedTimer = null;
    let queueTimer = null;
    let queueChip = null;
    let busySince = null;
    let deferredSince = null;
    const forceMarks = new Map();
    // Fresh outline maps start within a node budget: uids folded in memory only (Roam's own fold state is untouched).
    const freshRoots = new Set();
    const budgetFolded = new Map();
    const rootDefaults = new Map();
    const createdAt = new Map();
    let pendingDrop = null;
    let drag = null;
    let tween = null;
    let zoomState = null;
    let dragCancelled = false;
    let labelToasted = false;
    let flowLabelToasted = false;
    let chrome = { refresh() {}, dispose() {} };

    const els = () => app.getSceneElementsIncludingDeleted?.() ?? [];
    const guard = () => alive && !disposed && native.activeEditor(doc)?.app === app;
    const state = () => app.state || {};

    function takeSnapshot() {
      snapshot = new Map();
      for (const el of els()) if (typeof el.id === "string" && el.id.startsWith("pmm-")) snapshot.set(el.id, el.version);
      recordRoots();
    }

    function recordRoots() {
      const live = els();
      for (const root of trees.keys()) {
        const el = live.find((e) => e.id === nodeId(root, root));
        if (el && Number.isFinite(el.x)) lastRoot.set(root, { x: el.x, y: el.y });
      }
    }

    // A layout switch moves the boxes over TWEEN_MS: a few frames of in-between positions, then one normal commit.
    // Never under reduced motion, never without matchMedia, never for a big map. The frames are not map edits.
    function motionOk() {
      try {
        const view = doc.defaultView;
        if (typeof view?.matchMedia !== "function") return false;
        return !view.matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch { return false; }
    }

    function cancelTween() {
      const t = tween;
      tween = null;
      if (t && t.frame != null) caf(t.frame);
    }

    function startTween(before, target, roots, done) {
      const startedAt = now();
      const prefixes = roots.map(idPrefix);
      const t = { frame: null, done };
      tween = t;
      const step = () => {
        if (tween !== t) return;
        t.frame = null;
        if (!alive) { tween = null; return; }
        const k = Math.min(1, (now() - startedAt) / TWEEN_MS);
        if (k >= 1) { tween = null; done(); return; }
        const eased = 1 - (1 - k) * (1 - k);
        let frame = target;
        for (const pre of prefixes) frame = tweenElements(before, frame, eased, pre);
        try { guardedWrite(app, { drawingUid, next: frame, label: "Mind map", captureUpdate: "NEVER" }); } catch (error) { warn("tween", error); tween = null; done(); return; }
        t.frame = raf(step);
      };
      t.frame = raf(step);
    }

    function finishTween() {
      const t = tween;
      if (!t) return;
      cancelTween();
      t.done();
    }

    // One updateScene per apply; read and write happen in the same synchronous task (amendment 34).
    function commit(mutate, roots, { force = false, animate = false } = {}) {
      if (!guard()) return false;
      if (tween) cancelTween();
      const before = els();
      let next = before;
      if (mutate) next = mutate(next);
      let changed = next !== els();
      const staged = [];
      const laneIds = new Set();
      for (const root of roots) {
        const tree = trees.get(root);
        if (!tree) continue;
        const ops = reconcile({ elements: next, tree, sizes: sizer, textOf, rootPos: rootPos.get(root), ...mapOpts(root) });
        if (ops.pendingMath) queueMath(root, ops.pendingMath);
        if (ops.pendingPictures) queuePictures(root, ops.pendingPictures);
        if (!isEmptyOps(ops)) {
          for (const a of ops.add) if (isLaneFrame(a)) laneIds.add(a.id);
          for (const u of ops.update) if (u.patch?.isDeleted === false && typeof u.id === "string" && LANE_ID_RE.test(u.id)) laneIds.add(u.id);
          next = applyOps(next, ops);
          changed = true;
        }
        staged.push(tree);
        const labelOps = boundaryLabelPatches(next, root, BOUNDARY_IDS);
        if (labelOps.length) {
          const lp = new Map(labelOps.map((o) => [o.id, o.patch]));
          next = next.map((el) => (lp.has(el.id) ? bump(el, lp.get(el.id)) : el));
          changed = true;
        }
      }
      if (!changed) return false;
      if (animate && motionOk() && roots.every((r) => tweenCount(before, idPrefix(r)) <= TWEEN_MAX_ELEMENTS)) {
        startTween(before, next, roots, () => commit(mutate, roots, { force }));
        return true;
      }
      const marked = roots.some((r) => (forceMarks.get(r) ?? 0) > now());
      ensureIconFiles(next);
      const written = guardedWrite(app, { drawingUid, next, label: "Mind map", captureUpdate: "NEVER", force: force || marked, onApplyAnyway: () => commit(mutate, roots, { force: true }) });
      if (!written) return false;
      for (const root of roots) forceMarks.delete(root);
      takeSnapshot();
      for (const [uid, entry] of [...carry]) if (roots.includes(entry.root) && liveNode(entry.root, uid)) carry.delete(uid);
      if (laneIds.size) askLaneRegions(next.filter((e) => laneIds.has(e.id)));
      afterApply(roots);
      return true;
    }

    const isLaneFrame = (el) => !!el && el.type === "frame" && typeof el.id === "string" && LANE_ID_RE.test(el.id);
    const isFlow = (root) => mmOf(rootElement(root))?.layout === FLOW_LAYOUT;

    function askLaneRegions(frames) {
      const list = [];
      for (const el of frames) {
        if (!isLaneFrame(el) || el.isDeleted || typeof el.name !== "string" || el.name === "") continue;
        list.push({ id: el.id, name: el.name });
      }
      requestLaneRegions(drawingUid, list);
    }

    // Looks waiting for blocks this map has not drawn yet (a pasted branch keeps its colours and decorations).
    function carryOf(root) {
      let out = null;
      for (const [uid, entry] of carry) {
        if (entry.root !== root) continue;
        if (!out) out = {};
        out[uid] = entry.mm;
      }
      return out;
    }

    function mapOpts(root) {
      const defaults = rootDefaults.get(root);
      const waiting = carryOf(root);
      return { tagColors: tagColors(), mathOf, pictureFor, ...(defaults ? { rootDefaults: defaults } : {}), ...(waiting ? { carry: waiting } : {}), ...(rearranging.has(root) ? { rearrange: true } : {}) };
    }

    function setCarry(root, uid, mm) {
      const fields = carryFields(mm);
      if (!Object.keys(fields).length) return;
      if (carry.size >= CARRY_CAP) carry.delete(carry.keys().next().value);
      carry.set(uid, { root, mm: fields });
    }

    // Icon decorations are images: add the file of every icon a drawing shows before the element is written.
    function ensureIconFiles(list) {
      if (typeof app.addFiles !== "function") return;
      const have = app.files && typeof app.files === "object" ? app.files : {};
      const add = [];
      const seen = new Set();
      for (const el of list) {
        if (!el || el.isDeleted || el.type !== "image" || typeof el.id !== "string" || !el.id.startsWith("pmm-")) continue;
        const mm = mmOf(el);
        if (typeof mm?.picOf === "string") {
          const got = have[el.fileId] || seen.has(el.fileId) ? null : PICS.get(mm.url);
          if (got && got.dataURL) {
            seen.add(el.fileId);
            add.push({ id: el.fileId, dataURL: got.dataURL, mimeType: got.mimeType || "image/png", created: now() });
          }
          continue;
        }
        if (typeof mm?.mathOf === "string") {
          const drawn = have[el.fileId] || seen.has(el.fileId) ? null : MATH.get(mathKey(mm.tex, true, mm.fs, MATH_COLOR));
          if (drawn && drawn.svg) {
            seen.add(el.fileId);
            add.push({ id: el.fileId, dataURL: svgDataURLFromText(drawn.svg), mimeType: "image/svg+xml", created: now() });
          }
          continue;
        }
        const name = mm?.ico;
        const icon = typeof name === "string" ? iconByName(name) : null;
        if (!icon || have[el.fileId] || seen.has(el.fileId)) continue;
        seen.add(el.fileId);
        add.push({ id: el.fileId, dataURL: svgToDataURL(iconSvg(icon, { color: "#1e1e1e", size: 24 })), mimeType: "image/svg+xml", created: now() });
      }
      if (add.length) { try { app.addFiles(add); } catch (error) { warn("icon files", error); } }
    }

    // Formulas still to draw: a batch at a time, one frame between batches, one redraw of the maps per batch.
    function queueMath(root, list) {
      let engine = null;
      try { engine = getMathEngine(); } catch (error) { warn("formula renderer", error); }
      if (!engine || !engine.available()) return;
      for (const f of list) {
        const key = mathKey(f.tex, true, f.size, MATH_COLOR);
        if (MATH.has(key) || mathQueued.has(key)) continue;
        mathQueued.add(key);
        mathWork.push(f);
      }
      if (mathWork.length) mathRoots.add(root);
      if (mathBusy || !mathWork.length) return;
      mathBusy = true;
      drainMath(engine);
    }

    // Pictures still to load: a few at a time, one frame between batches, one redraw of the maps per batch.
    function queuePictures(root, list) {
      for (const f of list) {
        if (PICS.has(f.url) || picQueued.has(f.url)) continue;
        picQueued.add(f.url);
        picWork.push(f.url);
      }
      if (picWork.length) picRoots.add(root);
      if (picBusy || !picWork.length) return;
      picBusy = true;
      drainPictures();
    }

    async function drainPictures() {
      try {
        while (alive && picWork.length) {
          const batch = picWork.splice(0, PIC_BATCH);
          await Promise.all(batch.map(async (url) => {
            let got;
            try { got = await readPicture(url); } catch (error) { warn("picture", error); got = null; }
            if (PICS.size >= PIC_CAP) PICS.delete(PICS.keys().next().value);
            PICS.set(url, got && got.dataURL && got.width > 0 && got.height > 0 ? got : { error: "not loaded" });
          }));
          for (const url of batch) picQueued.delete(url);
          if (!alive) break;
          commit(null, [...picRoots].filter((r) => trees.has(r)));
          if (picWork.length) await new Promise((resolve) => raf(resolve));
        }
      } catch (error) {
        warn("pictures", error);
      } finally {
        picBusy = false;
        picWork.length = 0;
        picQueued.clear();
        picRoots.clear();
      }
    }

    async function drainMath(engine) {
      try {
        while (alive && mathWork.length) {
          const batch = mathWork.splice(0, MATH_BATCH);
          await renderMath(engine, batch, MATH, MATH_COLOR);
          for (const f of batch) mathQueued.delete(mathKey(f.tex, true, f.size, MATH_COLOR));
          if (!alive) break;
          commit(null, [...mathRoots].filter((r) => trees.has(r)));
          if (mathWork.length) await new Promise((resolve) => raf(resolve));
        }
      } catch (error) {
        warn("formulas", error);
      } finally {
        mathBusy = false;
        mathWork.length = 0;
        mathQueued.clear();
        mathRoots.clear();
      }
    }

    function afterApply(roots) {
      for (const root of roots) {
        const tree = trees.get(root);
        if (!tree) continue;
        if (tree.truncated && !truncatedToast.has(root)) {
          truncatedToast.add(root);
          toast(`Showing the first ${NODE_CAP} nodes of this map`);
        }
        const texts = visibleNodes(tree).map((v) => textOf(v.node.uid, v.node));
        const sig = texts.join("\n");
        if (sig !== fontSig.get(root) && typeof measurer.ensureFonts === "function") {
          fontSig.set(root, sig);
          Promise.resolve(measurer.ensureFonts(texts)).then((cleared) => { if (cleared && alive) commit(null, [root]); }).catch((error) => warn("fonts", error));
        }
      }
      if (input) {
        if (liveNode(input.rootUid, input.uid)) placeInput(); else commitInput();
      }
    }

    function liveNode(root, uid) {
      const el = els().find((e) => e.id === nodeId(root, uid));
      return !!el && !el.isDeleted;
    }

    function buildTree(root, raw) {
      const prune = new Set(trees.keys());
      prune.delete(root);
      const tree = treeFromPull(raw, { prune, maxVisible: NODE_CAP });
      if (freshRoots.delete(root)) {
        const fresh = budgetFolds(tree);
        budgetFolded.set(root, fresh);
        const defaults = rootDefaults.get(root);
        if (defaults && fresh.size) defaults.budget = [...fresh];
      } else if (!budgetFolded.has(root)) {
        const stored = mmOf(els().find((e) => e.id === nodeId(root, root)))?.budget;
        if (Array.isArray(stored)) budgetFolded.set(root, new Set(stored.filter((u) => typeof u === "string")));
      }
      const folds = budgetFolded.get(root);
      if (folds && folds.size) {
        const live = allUids(tree);
        for (const u of folds) if (!live.has(u)) folds.delete(u);
      }
      return foldUids(tree, folds);
    }

    // The budget folds live on the root marker, so a reopened drawing starts from the same view.
    function budgetSaver(root) {
      const folds = budgetFolded.get(root);
      if (!folds) return null;
      const rootEl = els().find((e) => e.id === nodeId(root, root));
      if (!rootEl || !Array.isArray(mmOf(rootEl)?.budget)) return null;
      return (list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { budget: folds.size ? [...folds] : undefined }) : e));
    }

    function detach(root, { force = false } = {}) {
      const ids = new Set(projectionIds(els(), root));
      if (ids.size) for (const el of els()) if (!el.isDeleted && boundaryLabelOf(el)?.map === root) ids.add(el.id);
      if (ids.size && guard()) {
        const written = guardedWrite(app, { drawingUid, next: (list) => list.map((el) => (ids.has(el.id) ? bump(el, { isDeleted: true }) : el)), label: "Mind map", captureUpdate: "NEVER", force, onApplyAnyway: () => detach(root, { force: true }) });
        if (!written) return;
        takeSnapshot();
      }
      watches.get(root)?.();
      watches.delete(root);
      trees.delete(root);
      rootPos.delete(root);
      rootDefaults.delete(root);
      lastRoot.delete(root);
      fontSig.delete(root);
      pendingRefresh.delete(root);
      forceMarks.delete(root);
      freshRoots.delete(root);
      budgetFolded.delete(root);
    }

    function onRaw(root, raw) {
      if (!alive) return;
      if (!raw) { detach(root); return; }
      if (gestureActive()) { pendingRefresh.add(root); dirty = true; deferredSince ??= now(); return; }
      const prevTree = trees.get(root);
      const nextTree = buildTree(root, raw);
      // No block vanished: a shrink can only come from folded (hidden) nodes, so it is a deliberate fold, not a delete.
      const foldOnly = !!prevTree && !prevTree.truncated && !nextTree.truncated && (() => {
        const now = allUids(nextTree);
        for (const u of allUids(prevTree)) if (!now.has(u)) return false;
        return true;
      })();
      trees.set(root, nextTree);
      commit(null, [root], { force: foldOnly });
    }

    function refreshRoot(root) {
      if (writer.isBusy?.(root)) {
        // Optimistic state stands until the queue drains (amendment 24).
        if (idleRefresh.has(root)) return;
        idleRefresh.add(root);
        writer.onIdle(root, () => { idleRefresh.delete(root); if (alive) refreshRoot(root); });
        return;
      }
      let raw = null;
      try { raw = writer.pullTree(root); } catch (error) { warn("pull", error); return; }
      onRaw(root, raw);
    }

    function ensureRoot(root) {
      if (watches.has(root)) return;
      watches.set(root, writer.watchTree(root, (raw) => onRaw(root, raw)));
      if (!trees.has(root)) trees.set(root, null);
    }

    function discoverRoots() {
      const found = new Set();
      for (const el of els()) {
        const mm = mmOf(el);
        if (el.isDeleted || !mm || typeof mm.map !== "string") continue;
        const ok = (mm.uid && el.id === nodeId(mm.map, mm.uid))
          || (mm.boundary && el.id === boundaryId(mm.map, mm.boundary))
          || (Array.isArray(mm.edge) && el.id === edgeId(mm.map, mm.edge[1]));
        if (ok) found.add(mm.map);
      }
      return found;
    }

    function start() {
      const deadline = now() + LOAD_WAIT_MS;
      const poll = () => {
        loadedTimer = null;
        if (!alive) return;
        if (state().isLoading && now() < deadline) { loadedTimer = raf(poll); return; }
        const roots = discoverRoots();
        for (const root of roots) if (!trees.has(root)) trees.set(root, null);
        for (const root of roots) { ensureRoot(root); refreshRoot(root); }
        takeSnapshot();
        askLaneRegions(els().filter((e) => isLaneFrame(e) && !e.isDeleted && [...roots].some((r) => e.id.startsWith(`pmm-${r}-lane-`))));
      };
      poll();
    }

    // ---- selection helpers ----

    function selectedNode() {
      const ids = native.selectedElementIds(app);
      if (ids.length !== 1) return null;
      const el = els().find((e) => e.id === ids[0]);
      const mm = mmOf(el);
      if (!el || el.isDeleted || !mm || !mm.uid || mm.edge || mm.boundary) return null;
      if (el.id !== nodeId(mm.map, mm.uid) || !trees.get(mm.map) || !findNode(trees.get(mm.map), mm.uid)) return null;
      return { el, uid: mm.uid, root: mm.map, isRoot: mm.root === true };
    }

    const selectedId = (root, uid) => !!state().selectedElementIds?.[nodeId(root, uid)];

    function select(root, uid) {
      app.updateScene({ appState: { selectedElementIds: { [nodeId(root, uid)]: true }, selectedGroupIds: {} }, captureUpdate: "NEVER" });
    }

    const refocus = () => { try { containerEl.focus({ preventScroll: true }); } catch { /* detached */ } };

    // ---- gesture gating ----

    function gestureActive() {
      const st = state();
      if (st.cursorButton === "down") return true;
      for (const key of GESTURE_FIELDS) if (key in st && st[key]) return true;
      return !!(st.isResizing || st.isRotating);
    }

    // ---- canvas -> outline detectors ----

    function onChange() {
      if (!alive || scheduled != null) return;
      scheduled = raf(() => pass());
    }

    function onPointerUp(activeTool, pds, event) {
      dirty = true;
      try { recordDrop(activeTool, pds, event); } catch (error) { warn("drop", error); }
      endDrag();
      onChange();
    }

    // ---- MM-1: drag to reparent or reorder ----

    const pointOf = (event, pds) => {
      const src = event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY) ? { x: event.clientX, y: event.clientY } : pds?.lastCoords;
      return src && Number.isFinite(src.x) && Number.isFinite(src.y) ? viewportToScene({ x: src.x, y: src.y, appState: state() }) : null;
    };

    // Decided here, applied in the next pass: a scene write inside the emitter could land in the user's undo step.
    function recordDrop(activeTool, pds, event) {
      const cancelled = dragCancelled;
      dragCancelled = false;
      if (cancelled || !pds || activeTool?.type !== "selection" || !pds.drag?.hasOccurred) return;
      if (pds.resize?.isResizing || state().viewModeEnabled || pds.hit?.hasBeenDuplicated) return;
      const modified = !!(event && (event.metaKey || event.ctrlKey));
      const sel = selectedNode();
      if (!sel || sel.isRoot) return;
      const flow = isFlow(sel.root);
      if (modified && !flow) return;
      const hitId = pds.hit?.element?.id;
      if (hitId !== nodeId(sel.root, sel.uid) && hitId !== textId(sel.root, sel.uid)) return;
      if (modified) { pendingDrop = { root: sel.root, uid: sel.uid, snap: true }; return; }
      const point = pointOf(event, pds);
      const seen = drag && drag.active && drag.root === sel.root && drag.uid === sel.uid && drag.plan && drag.tree;
      if (point) pendingDrop = { root: sel.root, uid: sel.uid, point, ...(seen ? { plan: drag.plan, tree: drag.tree } : {}) };
    }

    function planOf(root) {
      const tree = trees.get(root);
      return tree ? { tree, plan: planMap({ elements: els(), tree, sizes: sizer, textOf, ...mapOpts(root) }) } : null;
    }

    function otherMapAt(root, point) {
      for (const el of els()) {
        if (el.isDeleted || typeof el.id !== "string" || !el.id.startsWith("pmm-") || el.type === "text" || el.type === "arrow") continue;
        const mm = mmOf(el);
        if (!mm || mm.map === root || !mm.uid || el.id !== nodeId(mm.map, mm.uid)) continue;
        if (point.x >= el.x && point.x <= el.x + el.width && point.y >= el.y && point.y <= el.y + el.height) return true;
      }
      return false;
    }

    function handleDrop() {
      const d = pendingDrop;
      pendingDrop = null;
      if (!d || !trees.get(d.root) || !findNode(trees.get(d.root), d.uid)) return;
      const snapBack = () => commit(null, [d.root]);
      if (d.snap) { snapBack(); return; }
      const flow = isFlow(d.root);
      if (otherMapAt(d.root, d.point)) { snapBack(); return; }
      const ctx = d.plan && d.tree ? { plan: d.plan, tree: d.tree } : planOf(d.root);
      const res = resolveDrop({ plan: ctx.plan, tree: ctx.tree, dragged: d.uid, point: d.point, layout: ctx.plan.dir });
      if (flow && res.type !== "reparent" && res.type !== "refuse") { snapBack(); return; }
      if (res.type === "pin") return;
      if (res.type === "refuse") {
        if (res.reason === "own-subtree") toast(SELF_MOVE);
        snapBack();
        return;
      }
      const spec = { parentUid: res.parentUid, ...(res.beforeUid ? { beforeUid: res.beforeUid } : {}), ...(res.afterUid ? { afterUid: res.afterUid } : {}) };
      if (!moveNode(d.root, d.uid, spec)) snapBack();
    }

    // Optimistic move in the local block tree, then one queued moveTo; the echo redraws. False = nothing moved.
    function moveNode(root, uid, spec) {
      const tree = trees.get(root);
      const found = tree ? findNode(tree, uid) : null;
      const target = tree ? findNode(tree, spec.parentUid) : null;
      if (!found || !found.parent || !target) return false;
      if (findNode(found.node, spec.parentUid)) { toast(SELF_MOVE); return false; }
      const neighbour = spec.beforeUid ?? spec.afterUid ?? null;
      const list = target.node.children.filter((c) => c !== found.node);
      const ni = neighbour == null ? list.length : list.findIndex((c) => c.uid === neighbour);
      if (ni === -1 || neighbour === uid) return false;
      const at = neighbour == null ? ni : ni + (spec.afterUid != null && spec.beforeUid == null ? 1 : 0);
      const from = found.parent.children.indexOf(found.node);
      if (found.parent === target.node && at === from) return false;
      found.parent.children = found.parent.children.filter((c) => c !== found.node);
      target.node.children = [...list.slice(0, at), found.node, ...list.slice(at)];
      if (target.node !== found.parent) target.node.open = true;
      const id = nodeId(root, uid);
      const pinned = mmOf(els().find((e) => e.id === id))?.pinned === true;
      commit(pinned ? (l) => l.map((e) => (e.id === id ? patchMarker(e, { pinned: undefined }) : e)) : null, [root]);
      Promise.resolve(writer.moveTo(root, uid, spec)).then((result) => {
        if (result && result.ok === false) {
          if (result.reason === "inside-source") toast(SELF_MOVE);
          else if (result.reason !== "self") failToast();
        }
        refreshRoot(root);
      }).catch((error) => { warn("move", error); failToast(); refreshRoot(root); });
      return true;
    }

    let dragOffs = [];
    let dragFrame = null;
    let ring = null;

    function endDrag() {
      for (const off of dragOffs.splice(0)) { try { off(); } catch (error) { warn("cleanup", error); } }
      if (dragFrame != null) { caf(dragFrame); dragFrame = null; }
      if (ring) { try { ring.remove?.(); } catch { /* detached */ } ring = null; }
      drag = null;
    }

    function cancelDrag() {
      if (drag) dragCancelled = true;
      endDrag();
    }

    function onPointerDown(activeTool, pds, event) {
      if (!alive) return;
      endDrag();
      dragCancelled = false;
      if (activeTool?.type !== "selection" || state().viewModeEnabled || !doc.addEventListener) return;
      const el = pds?.hit?.element;
      const container = el && el.type === "text" && typeof el.containerId === "string" ? els().find((e) => e.id === el.containerId) : el;
      const mm = mmOf(container);
      if (!mm || !mm.uid || mm.root || mm.edge || mm.boundary || container.id !== nodeId(mm.map, mm.uid) || !trees.get(mm.map)) return;
      drag = { root: mm.map, uid: mm.uid, x0: event?.clientX ?? 0, y0: event?.clientY ?? 0, active: false, plan: null, tree: null, ev: null };
      const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); dragOffs.push(() => target.removeEventListener?.(type, fn, opts)); };
      on(doc, "pointermove", (e) => {
        if (!drag) return;
        drag.ev = e;
        if (dragFrame == null) dragFrame = raf(() => {
          dragFrame = null;
          try { updateRing(); } catch (error) { warn("ring", error); endDrag(); }
        });
      }, { passive: true });
      on(doc, "pointercancel", cancelDrag);
      on(doc, "keydown", (e) => { if (e.key === "Escape") cancelDrag(); }, true);
      if (doc.defaultView?.addEventListener) on(doc.defaultView, "blur", cancelDrag);
    }

    function hideRing() {
      if (ring) { try { ring.remove?.(); } catch { /* detached */ } ring = null; }
    }

    function updateRing() {
      const d = drag;
      if (!d || !d.ev || !alive) return;
      const e = d.ev;
      if (!d.active) {
        if (Math.abs((e.clientX ?? 0) - d.x0) < DRAG_START_PX && Math.abs((e.clientY ?? 0) - d.y0) < DRAG_START_PX) return;
        const ctx = planOf(d.root);
        if (!ctx) { endDrag(); return; }
        d.active = true;
        d.plan = ctx.plan;
        d.tree = ctx.tree;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) { hideRing(); return; }
      const point = pointOf(e, null);
      const res = point ? resolveDrop({ plan: d.plan, tree: d.tree, dragged: d.uid, point, layout: d.plan.dir }) : null;
      if (!res || !res.ring) { hideRing(); return; }
      const r = native.viewportRectOf(app, [res.ring.x, res.ring.y, res.ring.x + res.ring.width, res.ring.y + res.ring.height]);
      if (!r) { hideRing(); return; }
      if (!ring) {
        ring = doc.createElement("div");
        ring.style.pointerEvents = "none";
        ring.style.zIndex = String((zIndex ?? zIndexFor(outerEl)) + 1);
        doc.body.append(ring);
      }
      const bar = res.type === "reorder";
      ring.className = `plexus-portal plexus-mm-ring${bar ? " plexus-mm-ring-bar" : ""}`;
      ring.style.left = `${r.left - (bar && !r.width ? 1.5 : 0)}px`;
      ring.style.top = `${r.top - (bar && !r.height ? 1.5 : 0)}px`;
      ring.style.width = `${bar ? Math.max(3, r.width) : r.width}px`;
      ring.style.height = `${bar ? Math.max(3, r.height) : r.height}px`;
    }

    function pass(force = false) {
      scheduled = null;
      if (!alive) return;
      if (tween) { dirty = true; return; }
      try { chrome.refresh(); } catch (error) { warn("chrome", error); }
      force = force === true || (deferredSince != null && now() - deferredSince > MAX_WAIT_MS);
      const st = state();
      const editingId = st.editingTextElement?.id ?? null;
      if (prevEditingId && !editingId) pendingFinished.add(prevEditingId);
      prevEditingId = editingId;
      const nonce = app.scene?.getSceneNonce?.();
      if (!pendingFinished.size && !pendingRefresh.size && !dirty && nonce !== undefined && nonce === lastNonce) { if (input) placeInput(); if (dock) placeDock(); return; }
      if (!force && gestureActive()) { dirty = true; deferredSince ??= now(); if (input) placeInput(); if (dock) placeDock(); return; }
      deferredSince = null;
      dirty = false;
      lastNonce = nonce;
      const finishedIds = [...pendingFinished];
      pendingFinished.clear();
      const refreshRoots = [...pendingRefresh];
      pendingRefresh.clear();
      try {
        for (const id of finishedIds) nativeTextEdit(id);
        handleDrop();
        nativeChanges();
      } catch (error) { warn("change pass", error); }
      for (const root of refreshRoots) if (trees.has(root)) refreshRoot(root);
      if (input) placeInput();
      if (dock) placeDock();
    }

    // rAF does not run in a hidden page, so a pending pass is run now and synchronously.
    function flush({ unloading = false } = {}) {
      if (!alive) return;
      finishTween();
      if (unloading) { endDrag(); closeInput({ write: true }); }
      if (scheduled != null) { caf(scheduled); scheduled = null; }
      try { pass(true); } catch (error) { warn("flush", error); }
    }

    function nativeTextEdit(textId) {
      const txt = els().find((e) => e.id === textId);
      if (!txt || typeof txt.containerId !== "string" || !txt.containerId.startsWith("pmm-")) return;
      if (snapshot.get(txt.id) === txt.version) return;
      const container = els().find((e) => e.id === txt.containerId);
      const mm = mmOf(container);
      if (mm && typeof mm.xlink === "string" && container?.type === "arrow") { relabelFromText(mm.map, mm.xlink, txt); return; }
      if (mm && Array.isArray(mm.edge) && mm.via && !labelToasted) { labelToasted = true; toast(LABEL_HINT); return; }
      if (mm && (mm.flow === "branch" || (mm.flow && typeof mm.flow === "object")) && container?.type === "arrow") {
        if (!flowLabelToasted) { flowLabelToasted = true; toast(FLOW_LABEL_HINT); }
        return;
      }
      if (!mm || !mm.uid) return;
      const tree = trees.get(mm.map);
      const found = tree ? findNode(tree, mm.uid) : null;
      if (!found) return;
      const node = found.node;
      const flow = isFlow(mm.map);
      const branch = flow && isBranch(tree, mm.uid);
      if (hasMarkup(flow ? flowParts(node.string, { branch }).body : taskParts(node.string).rest)) { toast(MARKUP_HINT); return; }
      const text = rawText(txt);
      if (text === "" || text === "·") return;
      const next = flow ? flowEditable(findNode(drawnTree(tree, { layout: FLOW_LAYOUT }), mm.uid)?.node ?? node, text, { branch }) : editableText(node, text, { star: starFor(mm.map, mm.uid) });
      if (next === null || next === undefined || next === node.string) return;
      writeString(mm.map, mm.uid, next, node.string);
    }

    // A branch head (its `Yes:` prefix is a label, not text): same source as planMap.
    function isBranch(tree, uid) {
      return !!tree && !!flowStructure(tree).byUid.get(uid)?.branchHead;
    }

    function starFor(root, uid) {
      return uid === root && CAUSE_LAYOUTS.includes(mmOf(rootElement(root))?.layout);
    }

    function nativeChanges() {
      const live = els();
      const liveById = new Map(live.map((e) => [e.id, e]));
      let restored = false;
      for (const root of trees.keys()) {
        const tree = trees.get(root);
        if (!tree) continue;
        for (const v of visibleNodes(tree)) {
          const el = liveById.get(nodeId(root, v.node.uid));
          if (el && el.isDeleted && snapshot.get(el.id) !== el.version) restored = true;
        }
      }
      if (restored && !deleteToasted) { deleteToasted = true; toast(FOLLOW_HINT); }
      const pinPatch = new Map();
      const goneLinks = [];
      for (const root of trees.keys()) {
        if (!trees.get(root)) continue;
        for (const l of sanitizeLinks(mmOf(liveById.get(nodeId(root, root)))?.links)) {
          const arrow = liveById.get(xlinkId(root, l.id));
          if (arrow && arrow.isDeleted && snapshot.get(arrow.id) !== arrow.version) goneLinks.push({ root, id: l.id });
        }
      }
      for (const root of trees.keys()) {
        const tree = trees.get(root);
        if (!tree || isFlow(root)) continue;
        if (mmOf(liveById.get(nodeId(root, root)))?.auto === false) continue;
        const plan = planMap({ elements: live, tree, sizes: sizer, textOf, ...mapOpts(root) });
        // A root-only drag shifts every planned position; unmoved children then sit at plan - delta.
        const rootEl = plan.info.get(root)?.el;
        const was = lastRoot.get(root);
        const dx = rootEl && was ? rootEl.x - was.x : 0;
        const dy = rootEl && was ? rootEl.y - was.y : 0;
        for (const v of plan.nodes) {
          if (v.depth === 0) continue;
          const info = plan.info.get(v.node.uid);
          const pos = plan.positions[v.node.uid];
          if (!info.el || info.el.isDeleted || (info.mm && info.mm.pinned === true) || !pos) continue;
          const off = (ox, oy) => Math.abs(info.el.x - (pos.x - ox)) > 2 || Math.abs(info.el.y - (pos.y - oy)) > 2;
          if (off(0, 0) && off(dx, dy)) pinPatch.set(info.el.id, true);
        }
      }
      const roots = [...trees.keys()].filter((r) => trees.get(r));
      const goneByRoot = new Map();
      for (const g of goneLinks) goneByRoot.set(g.root, [...(goneByRoot.get(g.root) || []), g.id]);
      for (const [root, ids] of goneByRoot) dropLinks(root, ids);
      const mutate = pinPatch.size || goneByRoot.size
        ? (list) => list.map((el) => {
          let out = el;
          if (pinPatch.has(el.id)) out = patchMarker(out, { pinned: true });
          const mm = mmOf(el);
          if (mm && mm.root === true && mm.uid && goneByRoot.has(mm.map)) {
            const keep = sanitizeLinks(mm.links).filter((l) => !goneByRoot.get(mm.map).includes(l.id));
            out = patchMarker(out, { links: keep.length ? keep : undefined });
          }
          return out;
        })
        : null;
      const wasCommitted = commit(mutate, roots);
      if (!wasCommitted) recordRoots();
    }

    // ---- outline writes ----

    function writeString(root, uid, value, base) {
      const tree = trees.get(root);
      const found = tree ? findNode(tree, uid) : null;
      if (found) { found.node.string = value; commit(null, [root]); }
      writer.updateString(root, uid, value, base).then((result) => {
        if (result && result.ok === false) {
          if (result.reason === "changed") toast(CHANGED_ELSEWHERE, { kind: "error" });
          if (result.reason === "page") toast("This node is the page title. Rename the page in Roam.", { kind: "error" });
          refreshRoot(root);
        }
      }).catch((error) => { warn("write", error); failToast(); refreshRoot(root); });
    }

    // before: put the sibling above the anchor. follow: scroll the new node into view (a node off screen is centred).
    function newNode(root, anchorUid, kind, { before = false, follow = false, text = null, keepSelection = false } = {}) {
      const tree = trees.get(root);
      const found = tree ? findNode(tree, anchorUid) : null;
      if (!found) return;
      const uid = api.util.generateUID();
      const given = typeof text === "string" && text !== "";
      const string = given ? text : PLACEHOLDER_CHILD;
      const node = { uid, string, open: true, children: [] };
      createdAt.set(uid, now());
      let job;
      if (kind === "sibling" && found.parent && before) {
        const at = found.parent.children.indexOf(found.node);
        found.parent.children.splice(at, 0, node);
        const parentUid = found.parent.uid;
        job = at > 0
          ? writer.createSiblingAfter(root, found.parent.children[at - 1].uid, { uid, string })
          : Promise.resolve(writer.createSiblingAfter(root, anchorUid, { uid, string }))
            .then(() => writer.moveTo(root, uid, { parentUid, beforeUid: anchorUid }));
      } else if (kind === "sibling" && found.parent) {
        const at = found.parent.children.indexOf(found.node);
        found.parent.children.splice(at + 1, 0, node);
        job = writer.createSiblingAfter(root, anchorUid, { uid, string });
      } else {
        found.node.open = true;
        found.node.children.push(node);
        job = writer.createChild(root, anchorUid, { uid, string });
      }
      commit(null, [root]);
      if (!keepSelection) select(root, uid);
      if (follow) reveal(root, uid);
      if (!given) openInput({ root, uid, base: PLACEHOLDER_CHILD, placeholder: PLACEHOLDER_CHILD });
      Promise.resolve(job).catch((error) => {
        warn("create", error);
        if (!given) closeInput({ write: false });
        failToast();
        refreshRoot(root);
      });
    }

    // ---- inline input ----

    function inputRect() {
      const el = els().find((e) => e.id === nodeId(input.rootUid, input.uid));
      if (!el) return null;
      return native.viewportRectOf(app, [el.x, el.y, el.x + el.width, el.y + el.height]);
    }

    function placeInput() {
      if (!input) return;
      const r = inputRect();
      if (!r) return;
      const st = state();
      const zoom = st.zoom?.value || 1;
      const s = input.el.style;
      s.left = `${r.left}px`;
      s.top = `${r.top}px`;
      s.width = `${Math.max(r.width, 80 * zoom)}px`;
      s.height = `${r.height}px`;
      const txt = els().find((e) => e.id === textId(input.rootUid, input.uid));
      s.fontSize = `${(txt && Number.isFinite(txt.fontSize) ? txt.fontSize : 16) * zoom}px`;
    }

    function openInput({ root, uid, base, placeholder = null, prefix = "", suffix = "" }) {
      closeInput({ write: true });
      const el = doc.createElement("input");
      el.type = "text";
      el.className = "plexus-portal plexus-mm-input";
      el.value = base.slice(prefix.length, base.length - suffix.length);
      el.style.zIndex = String((zIndex ?? zIndexFor(outerEl)) + 2);
      const handle = { el, rootUid: root, uid, base, prefix, suffix, placeholder, composing: false, listeners: [], done: false };
      const on = (type, fn) => { el.addEventListener(type, fn); handle.listeners.push([type, fn]); };
      on("keydown", (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); commitInput(); }
        else if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); const target = { root: handle.rootUid, uid: handle.uid }; commitInput(); newNode(target.root, target.uid, "child"); }
        else if (e.key === "Escape") { e.preventDefault(); cancelInput(); }
      });
      for (const type of INPUT_ISOLATED) on(type, (e) => e.stopPropagation());
      on("blur", () => commitInput());
      input = handle;
      doc.body.append(el);
      placeInput();
      el.focus?.();
      el.select?.();
    }

    function removeInput(handle) {
      handle.done = true;
      for (const [type, fn] of handle.listeners.splice(0)) handle.el.removeEventListener?.(type, fn);
      handle.el.remove?.();
      if (input === handle) input = null;
    }

    function closeInput({ write }) {
      const handle = input;
      if (!handle) return;
      const value = handle.el.value;
      removeInput(handle);
      if (write) finishInput(handle, value);
    }

    function finishInput(handle, value) {
      const { rootUid, uid, base, placeholder, prefix, suffix } = handle;
      if (value === "") { if (placeholder) discard(rootUid, uid, placeholder); return; }
      const next = prefix + value + suffix;
      if (next === base) return;
      writeString(rootUid, uid, next, base);
    }

    function discard(root, uid, placeholder) {
      const tree = trees.get(root);
      const found = tree ? findNode(tree, uid) : null;
      if (found?.parent) {
        const at = found.parent.children.indexOf(found.node);
        const anchor = at > 0 ? found.parent.children[at - 1] : found.parent;
        found.parent.children = found.parent.children.filter((c) => c.uid !== uid);
        commit(null, [root]);
        if (selectedId(root, uid)) select(root, anchor.uid);
      }
      writer.discardPlaceholder(root, uid, placeholder).then(() => refreshRoot(root)).catch((error) => { warn("discard", error); refreshRoot(root); });
    }

    function commitInput() {
      if (!input) return;
      closeInput({ write: true });
      refocus();
    }

    function cancelInput() {
      const handle = input;
      if (!handle) return;
      removeInput(handle);
      if (handle.placeholder) discard(handle.rootUid, handle.uid, handle.placeholder);
      refocus();
    }

    // ---- hotkeys ----

    const MM_KEY_ACTIONS = [
      ["mm-center-left", (sel) => moveSelection(sel, "left", { center: true }), { viewOk: true, repeatSafe: false }],
      ["mm-center-right", (sel) => moveSelection(sel, "right", { center: true }), { viewOk: true, repeatSafe: false }],
      ["mm-center-up", (sel) => moveSelection(sel, "up", { center: true }), { viewOk: true, repeatSafe: false }],
      ["mm-center-down", (sel) => moveSelection(sel, "down", { center: true }), { viewOk: true, repeatSafe: false }],
      ["mm-nav-left", (sel) => moveSelection(sel, "left"), { viewOk: true, repeatSafe: true }],
      ["mm-nav-right", (sel) => moveSelection(sel, "right"), { viewOk: true, repeatSafe: true }],
      ["mm-nav-up", (sel) => moveSelection(sel, "up"), { viewOk: true, repeatSafe: true }],
      ["mm-nav-down", (sel) => moveSelection(sel, "down"), { viewOk: true, repeatSafe: true }],
      ["mm-child-follow", (sel) => newNode(sel.root, sel.uid, "child", { follow: true }), { repeatSafe: false }],
      ["mm-sibling-follow", (sel) => newNode(sel.root, sel.uid, sel.isRoot ? "child" : "sibling", { follow: true }), { repeatSafe: false }],
      ["mm-parent", (sel) => selectParent(sel), { viewOk: true, repeatSafe: false }],
      ["mm-sibling-before", (sel) => newNode(sel.root, sel.uid, sel.isRoot ? "child" : "sibling", { before: true }), { repeatSafe: false }],
      ["mm-hull", (sel) => toggleHull(sel), { repeatSafe: false }],
      ["mm-fold-0", (sel) => foldLevel(0, sel), { repeatSafe: false }],
      ["mm-fold-1", (sel) => foldLevel(1, sel), { repeatSafe: false }],
      ["mm-fold-2", (sel) => foldLevel(2, sel), { repeatSafe: false }],
      ["mm-fold-3", (sel) => foldLevel(3, sel), { repeatSafe: false }],
      ["mm-reorder-up", (sel) => reorderSelected(sel, -1), { repeatSafe: false }],
      ["mm-reorder-down", (sel) => reorderSelected(sel, 1), { repeatSafe: false }],
      ["mm-child", (sel) => newNode(sel.root, sel.uid, "child"), { repeatSafe: false }],
      ["mm-sibling", (sel) => newNode(sel.root, sel.uid, sel.isRoot ? "child" : "sibling"), { repeatSafe: false }],
      ["mm-edit", (sel) => editSelected(sel), { repeatSafe: true }],
      ["mm-task", (sel) => toggleTask(sel), { repeatSafe: false }],
      ["mm-delete-branch", (sel) => deleteBranch(sel), { repeatSafe: false, keepPendingDelete: true }],
      ["mm-fold", (sel) => letterAction("F", sel), { repeatSafe: true }],
      ["mm-layout", (sel) => letterAction("L", sel), { repeatSafe: true }],
      ["mm-pin", (sel) => letterAction("P", sel), { repeatSafe: true }],
      ["mm-boundary", (sel) => letterAction("B", sel), { repeatSafe: true }],
      ["mm-zoom", (sel) => letterAction("Z", sel), { repeatSafe: false }],
      ["mm-task-meta", (sel) => letterAction("D", sel), { repeatSafe: false }],
      ["mm-embed", (sel) => letterAction("E", sel), { repeatSafe: false }],
      ["mm-rearrange", (sel) => letterAction("R", sel), { repeatSafe: false }],
      ["mm-input", (sel) => letterAction("I", sel), { repeatSafe: false }],
      ["mm-copy", (sel) => letterAction("C", sel), { repeatSafe: true }],
      ["mm-cut", (sel) => letterAction("X", sel), { repeatSafe: true }],
      ["mm-paste", (sel) => letterAction("V", sel), { repeatSafe: false }],
    ];

    function onKeyDown(e) {
      if (!alive || e.isComposing || e.keyCode === 229 || e.target !== containerEl || input) return;
      const st = state();
      if (st.editingTextElement) return;
      if (st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return;
      const sel = selectedNode();
      if (!sel) return;
      const swallow = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      const overrides = typeof getOverrides === "function" ? getOverrides() : null;

      for (const [id, run, opts] of MM_KEY_ACTIONS) {
        const spec = resolveKey(id, overrides);
        if (!spec || !matchesSpec(e, spec)) continue;
        swallow();
        if (e.repeat && !opts.repeatSafe) return;
        if (!opts.keepPendingDelete) pendingDelete = null;
        if (!opts.viewOk && st.viewModeEnabled) return;
        try {
          const out = run(sel);
          if (out && typeof out.catch === "function") out.catch((error) => { warn("hotkey", error); failToast(); });
        } catch (error) { warn("hotkey", error); }
        return;
      }

      const plain = !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey;
      if (plain && (e.key === "Backspace" || e.key === "Delete") && placeholderDeletable(sel)) {
        swallow();
        if (e.repeat || st.viewModeEnabled) return;
        try {
          const out = discard(sel.root, sel.uid, PLACEHOLDER_CHILD);
          if (out && typeof out.catch === "function") out.catch((error) => { warn("hotkey", error); failToast(); });
        } catch (error) { warn("hotkey", error); }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        if (e.key in ARROWS) { swallow(); toast(GROW_HINT); }
        else if (e.code === "KeyZ") { swallow(); toast("Undo mind-map edits in the outline"); }
      }
    }

    function editSelected(sel) {
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      if (!node) return;
      if (isFlow(sel.root)) {
        const parts = flowParts(node.string, { branch: isBranch(trees.get(sel.root), sel.uid) });
        if (hasMarkup(parts.body)) { toast(MARKUP_HINT); return; }
        const suffix = parts.suffix || "";
        const prefix = node.string.slice(0, node.string.length - parts.body.length - suffix.length);
        if (prefix + parts.body + suffix !== node.string) { toast(MARKUP_HINT); return; }
        openInput({ root: sel.root, uid: sel.uid, base: node.string, prefix, suffix });
        return;
      }
      const parts = taskParts(node.string);
      const meta = parts.state ? taskMeta(node.string) : null;
      if (hasMarkup(meta ? meta.body : parts.rest)) { toast(MARKUP_HINT); return; }
      openInput({ root: sel.root, uid: sel.uid, base: node.string, prefix: parts.prefix, suffix: meta ? meta.suffix : "" });
    }

    // Alt+Enter: only the macro changes, TODO <-> DONE; a plain node gains a TODO prefix.
    function toggleTask(sel) {
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      if (!node) return null;
      const state = taskParts(node.string).state;
      const next = state === null ? `{{[[TODO]]}} ${node.string}` : `{{[[${state === "TODO" ? "DONE" : "TODO"}]]}}${node.string.slice(TASK_MACRO_LEN)}`;
      writeString(sel.root, sel.uid, next, node.string);
      return null;
    }

    // ---- MM-2 ----

    function drawnNodes(root) {
      const tree = trees.get(root);
      if (!tree) return [];
      const mm = mmOf(rootElement(root));
      return visibleNodes(drawnTree(tree, { layout: mm?.layout || "right", attrEdges: mm?.attrEdges === true }));
    }

    function reorderSelected(sel, dir) {
      if (sel.isRoot) return null;
      const list = drawnNodes(sel.root);
      const v = list.find((x) => x.node.uid === sel.uid);
      if (!v || !v.parent) return null;
      const via = v.node.via ?? null;
      const sibs = list.filter((x) => x.parent && x.parent.uid === v.parent.uid && (x.node.via ?? null) === via).map((x) => x.node.uid);
      const i = sibs.indexOf(sel.uid);
      const parentUid = via ?? v.parent.uid;
      if (dir < 0 && i > 0) moveNode(sel.root, sel.uid, { parentUid, beforeUid: sibs[i - 1] });
      else if (dir > 0 && i !== -1 && i < sibs.length - 1) moveNode(sel.root, sel.uid, { parentUid, afterUid: sibs[i + 1] });
      return null;
    }

    function selectParent(sel) {
      const list = drawnNodes(sel.root);
      const v = list.find((x) => x.node.uid === sel.uid);
      if (!v || !v.parent) return;
      if (!isFlow(sel.root)) { select(sel.root, v.parent.uid); return; }
      // Primary predecessor: the decision for a branch head, else the tail of the previous sibling's continuation, or the parent for a first child.
      const pred = flowStructure(trees.get(sel.root)).byUid.get(sel.uid)?.pred;
      if (pred) { select(sel.root, pred); return; }
      const kids = new Map();
      for (const x of list) if (x.parent) kids.set(x.parent.uid, [...(kids.get(x.parent.uid) || []), x.node]);
      const tail = (node) => { const k = kids.get(node.uid); return k && k.length ? tail(k[k.length - 1]) : node; };
      const sibs = kids.get(v.parent.uid) || [];
      const i = sibs.findIndex((n) => n.uid === sel.uid);
      select(sel.root, i > 0 ? tail(sibs[i - 1]).uid : v.parent.uid);
    }

    function placeholderDeletable(sel) {
      if (sel.isRoot) return false;
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      const at = createdAt.get(sel.uid);
      return !!node && at !== undefined && now() - at <= PLACEHOLDER_WINDOW_MS && node.string === PLACEHOLDER_CHILD && node.children.length === 0;
    }

    function moveSelection(sel, dir, { center = false } = {}) {
      const tree = trees.get(sel.root);
      const rects = [];
      for (const v of visibleNodes(tree)) {
        const el = els().find((e) => e.id === nodeId(sel.root, v.node.uid));
        if (el && !el.isDeleted) rects.push({ id: v.node.uid, x: el.x, y: el.y, width: el.width, height: el.height });
      }
      const from = rects.find((r) => r.id === sel.uid);
      if (!from) return;
      const target = nearestInDirection(from, rects, dir);
      if (!target) return;
      const to = rects.find((r) => r.id === target);
      select(sel.root, target);
      scrollTo(to, center);
    }

    // Centre the view on a scene rect when it is off screen (or always, with `center`).
    function scrollTo(to, center = false) {
      const st = state();
      const zoom = st.zoom?.value || 1;
      const vr = native.viewportRectOf(app, [to.x, to.y, to.x + to.width, to.y + to.height]);
      const left = st.offsetLeft || 0;
      const top = st.offsetTop || 0;
      const off = vr.left < left || vr.top < top || vr.left + vr.width > left + (st.width || 0) || vr.top + vr.height > top + (st.height || 0);
      if (off || center) {
        app.updateScene({ appState: { scrollX: (st.width || 0) / (2 * zoom) - (to.x + to.width / 2), scrollY: (st.height || 0) / (2 * zoom) - (to.y + to.height / 2) }, captureUpdate: "NEVER" });
      }
    }

    function reveal(root, uid) {
      const el = els().find((e) => e.id === nodeId(root, uid));
      if (el && !el.isDeleted) scrollTo({ x: el.x, y: el.y, width: el.width, height: el.height });
    }

    function letterAction(letter, sel) {
      if (letter === "F") return toggleFold(sel);
      if (letter === "L") return cycleLayout(sel);
      if (letter === "P") return togglePin(sel);
      if (letter === "B") return toggleBoundary(sel);
      if (letter === "Z") return zoomCycle(sel);
      if (letter === "D") return taskDialog();
      if (letter === "E") { toggleEmbed(); return null; }
      if (letter === "R") { rearrange(); return null; }
      if (letter === "I") { if (dock) closeDock(); else openDock(); return null; }
      if (letter === "X" || letter === "C") return copyOrCut(letter === "X" ? "cut" : "copy", sel);
      return paste(sel);
    }

    function toggleFold(sel) {
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      if (!node) return null;
      if (!node.children.length) { toast("No children to fold"); return null; }
      const open = node.open === false;
      node.open = open;
      budgetFolded.get(sel.root)?.delete(sel.uid);
      commit(budgetSaver(sel.root), [sel.root], { force: true });
      return writer.setOpen(sel.root, sel.uid, open).catch((error) => { warn("fold", error); failToast(); refreshRoot(sel.root); });
    }

    function rootElement(root) { return els().find((e) => e.id === nodeId(root, root)); }

    function cycleLayout(sel) {
      const rootEl = rootElement(sel.root);
      if (!rootEl) return null;
      const cur = mmOf(rootEl)?.layout || "right";
      if (cur === FLOW_LAYOUT) { toast(FLOW_LAYOUT_HINT); return null; }
      const next = LAYOUTS[(LAYOUTS.indexOf(cur) + 1) % LAYOUTS.length];
      commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { layout: next }) : e)), [sel.root], { animate: true });
      toast(`Layout: ${next}`);
      return null;
    }

    function mapOptions() {
      const sel = selectedNode();
      const rootEl = sel ? rootElement(sel.root) : null;
      if (!sel || !rootEl) return null;
      const mm = mmOf(rootEl) || {};
      return { root: sel.root, layout: mm.layout || "right", attrEdges: mm.attrEdges === true };
    }

    function setLayout(layout) {
      const sel = selectedNode();
      const rootEl = sel ? rootElement(sel.root) : null;
      if (!rootEl || ![...LAYOUTS, ...CAUSE_LAYOUTS, ...EXTRA_LAYOUTS, FLOW_LAYOUT].includes(layout)) return false;
      const done = commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { layout }) : e)), [sel.root], { animate: true });
      if (done) toast(`Layout: ${layout} (${CHANGE_BACK})`);
      return done;
    }

    function setAttrEdges(on) {
      const sel = selectedNode();
      const rootEl = sel ? rootElement(sel.root) : null;
      if (!rootEl) return false;
      if (mmOf(rootEl)?.layout === FLOW_LAYOUT) { toast(FLOW_ATTR_HINT); return false; }
      const done = commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { attrEdges: on ? true : undefined }) : e)), [sel.root]);
      if (done) toast(`Attribute blocks as edges: ${on ? "on" : "off"} (${CHANGE_BACK})`);
      return done;
    }

    function cycleStyle(kind) {
      const sel = selectedNode();
      const rootEl = sel ? rootElement(sel.root) : null;
      if (!rootEl) return false;
      const mm = mmOf(rootEl) || {};
      if (kind !== "contrast" && mm.layout === FLOW_LAYOUT) { toast(FLOW_LAYOUT_HINT); return false; }
      let patch = null;
      if (kind === "shape") patch = { nodeShape: mm.nodeShape === "ellipse" ? undefined : "ellipse" };
      else if (kind === "connector") patch = { connector: mm.connector === "arrow" ? undefined : "arrow" };
      else if (kind === "palette") {
        const order = [undefined, "ink", "leaf"];
        const cur = order.includes(mm.palette) ? mm.palette : undefined;
        patch = { palette: order[(order.indexOf(cur) + 1) % order.length] };
      } else if (kind === "contrast") patch = { contrast: mm.contrast === true ? undefined : true };
      else return false;
      return commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, patch) : e)), [sel.root]);
    }

    function applyOutline(text) {
      const sel = selectedNode();
      if (!sel) { toast("Select a mind-map node first"); return false; }
      const parsed = parseIndent(text);
      if (!parsed.ok) {
        if (parsed.reason === "excluded") toast("Drawings cannot be pasted here");
        else if (parsed.reason === "cap") toast("At most 40 blocks");
        else toast("Nothing to paste");
        return false;
      }
      const found = findNode(trees.get(sel.root), sel.uid);
      if (!found) return false;
      found.node.open = true;
      const jobs = [];
      const walk = (parentNode, parentUid, branch) => {
        for (const child of branch.children || []) {
          const uid = api.util.generateUID();
          const node = { uid, string: child.text, open: true, children: [] };
          parentNode.children.push(node);
          jobs.push(writer.createChild(sel.root, parentUid, { uid, string: child.text }));
          walk(node, uid, child);
        }
      };
      walk(found.node, sel.uid, parsed.tree);
      commit(null, [sel.root], { force: true });
      toast(`Added ${parsed.count}`);
      Promise.all(jobs).catch((error) => { warn("paste outline", error); failToast(); refreshRoot(sel.root); });
      return true;
    }

    async function pasteOutline() {
      const sel = selectedNode();
      if (!sel) { toast("Select a mind-map node first"); return false; }
      let text = null;
      try { text = await openOutlinePrompt({ doc, zIndex: (zIndex ?? 1000) + 2 }); } catch (error) { warn("outline prompt", error); return false; }
      if (text == null) return false;
      return applyOutline(text);
    }

    function onPasteOutline(event) {
      let text = "";
      try { text = event.clipboardData?.getData?.("text/plain") ?? ""; } catch { text = ""; }
      if (!text.includes("\n") || state().editingTextElement || !selectedNode()) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      applyOutline(text);
    }

    async function openLinked() {
      const sel = selectedNode();
      if (!sel) { toast("Select a mind-map node first"); return false; }
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      const target = linkTarget(node?.string || "");
      if (!target) { toast("This node has no page link or block ref"); return false; }
      let uid = target.kind === "block" ? target.uid : null;
      if (target.kind === "page") {
        try {
          const raw = api.data.pull("[:block/uid]", [":node/title", target.title]);
          uid = raw?.[":block/uid"] || null;
        } catch (error) { warn("page link", error); uid = null; }
      }
      if (!uid) { toast(target.kind === "page" ? "That page is missing" : "That block is missing"); return false; }
      if (trees.has(uid)) {
        toast("That outline is already on this canvas");
        select(uid, uid);
        return true;
      }
      const at = { x: (sel.el.x || 0) + (sel.el.width || 0) + 120, y: sel.el.y || 0 };
      const ok = showOutline(uid, at);
      if (!ok) toast("That outline is missing");
      return ok;
    }

    function chromeModel() {
      const boxes = [];
      const nodes = [];
      for (const root of trees.keys()) {
        const tree = trees.get(root);
        if (!tree || isFlow(root)) continue;
        const rootEl = rootElement(root);
        const layout = mmOf(rootEl)?.layout || "right";
        const rootCenter = rootEl ? rootEl.x + (rootEl.width || 0) / 2 : 0;
        const rootMiddle = rootEl ? rootEl.y + (rootEl.height || 0) / 2 : 0;
        for (const v of visibleNodes(tree)) {
          const el = els().find((e) => e.id === nodeId(root, v.node.uid));
          if (!el || el.isDeleted) continue;
          const cx = el.x + (el.width || 0) / 2;
          boxes.push({
            uid: v.node.uid,
            root,
            x: el.x,
            y: el.y,
            w: el.width || 0,
            h: el.height || 0,
            layout,
            side: layout === "both" ? (cx < rootCenter ? "left" : "right") : layout === "updown" ? (el.y + (el.height || 0) / 2 < rootMiddle ? "up" : "down") : null,
            hidden: countHidden(v.node),
          });
          nodes.push({
            uid: v.node.uid,
            parent: v.parent?.uid || null,
            string: v.node.string || "",
            x: cx,
            y: el.y + (el.height || 0) / 2,
          });
        }
      }
      return { boxes, nodes };
    }

    function togglePin(sel) {
      if (sel.isRoot) return null;
      if (isFlow(sel.root)) { toast(FLOW_STEPS_HINT); return null; }
      const pinned = mmOf(sel.el)?.pinned === true;
      commit((list) => list.map((e) => (e.id === sel.el.id ? patchMarker(e, { pinned: pinned ? undefined : true }) : e)), [sel.root]);
      return null;
    }

    function toggleBoundary(sel) {
      const rootEl = rootElement(sel.root);
      if (!rootEl) return null;
      const bounds = new Set(mmOf(rootEl)?.bounds || []);
      if (bounds.has(sel.uid)) bounds.delete(sel.uid); else bounds.add(sel.uid);
      commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { bounds: [...bounds] }) : e)), [sel.root]);
      return null;
    }

    // Smoothed outline behind the selected node's subtree (Alt+Shift+B): on, or off when it is already there.
    function toggleHull(sel) {
      const rootEl = rootElement(sel.root);
      if (!rootEl) return null;
      if (isFlow(sel.root)) { toast(FLOW_STEPS_HINT); return null; }
      const hulls = new Set(mmOf(rootEl)?.hulls || []);
      if (hulls.has(sel.uid)) hulls.delete(sel.uid); else hulls.add(sel.uid);
      commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { hulls: hulls.size ? [...hulls] : undefined }) : e)), [sel.root]);
      return hulls.has(sel.uid);
    }

    // What the selected node has: {boundary, outline, labels: {boundary, outline}, flow}; null with no selection.
    function boundaryState(sel = selectedNode()) {
      if (!sel) return null;
      const mm = mmOf(rootElement(sel.root)) || {};
      const labelText = (kind) => {
        const el = els().find((e) => e.id === boundaryLabelId(sel.root, sel.uid, kind) && !e.isDeleted);
        return el ? el.originalText ?? el.text ?? "" : "";
      };
      return {
        boundary: Array.isArray(mm.bounds) && mm.bounds.includes(sel.uid),
        outline: Array.isArray(mm.hulls) && mm.hulls.includes(sel.uid),
        labels: { boundary: labelText("boundary"), outline: labelText("outline") },
        flow: isFlow(sel.root),
      };
    }

    // SCR-25: turn the boundary (Alt+B) or the subtree outline (Alt+Shift+B) on if needed, then apply a colour, line,
    // fill and label. The map keeps geometry; colours stay until changed (an outline takes its branch colour again
    // only when the branch colour changes). An empty label removes it. Returns "styled" or null.
    function styleBoundary(raw, sel = selectedNode()) {
      const style = sanitizeBoundaryStyle(raw);
      if (!sel || !style) return null;
      const rootEl = rootElement(sel.root);
      if (!rootEl) return null;
      const outline = style.kind === "outline";
      if (outline && isFlow(sel.root)) { toast(FLOW_STEPS_HINT); return null; }
      const key = outline ? "hulls" : "bounds";
      const list = new Set(mmOf(rootEl)?.[key] || []);
      if (!list.has(sel.uid)) {
        list.add(sel.uid);
        commit((l) => l.map((e) => (e.id === rootEl.id ? patchMarker(e, { [key]: [...list] }) : e)), [sel.root]);
      }
      const ownerId = outline ? hullId(sel.root, sel.uid) : boundaryId(sel.root, sel.uid);
      const owner = els().find((e) => e.id === ownerId && !e.isDeleted);
      if (!owner) return null;
      const patch = boundaryStylePatch(style);
      const labelId = boundaryLabelId(sel.root, sel.uid, style.kind);
      const existing = els().find((e) => e.id === labelId);
      const done = commit((l) => {
        let next = l.map((e) => (e.id === ownerId && Object.keys(patch).length ? bump(e, patch) : e));
        if (style.label === undefined) return next;
        if (style.label === "") return next.map((e) => (e.id === labelId && !e.isDeleted ? bump(e, { isDeleted: true }) : e));
        const at = boundaryLabelPlace(owner);
        const color = style.strokeColor || owner.strokeColor || "#1e1e1e";
        const text = { text: style.label, originalText: style.label, x: at.x, y: at.y, strokeColor: color, isDeleted: false };
        if (existing) return next.map((e) => (e.id === labelId ? bump(e, text) : e));
        let measured = 0;
        try { measured = Number(measurer.measure(style.label, BOUNDARY_LABEL_FONT)) || 0; } catch { measured = 0; }
        const width = Math.max(8, Math.round(measured || style.label.length * 8));
        const el = newElement("text", { ...text, fontSize: BOUNDARY_LABEL_FONT, width, height: Math.round(BOUNDARY_LABEL_FONT * 1.25), customData: { plexus: { mmLabel: { map: sel.root, uid: sel.uid, kind: outline ? "h" : "b" } } } }, { newId: () => labelId });
        next = [...next, el];
        return next;
      }, [sel.root]);
      return done || Object.keys(patch).length === 0 ? "styled" : null;
    }

    // Alt+1..3 fold the whole map to that depth, Alt+0 opens everything. Folding closes the subtree below as well.
    function foldLevel(level, sel = selectedNode(), opts = {}) {
      if (!sel) return false;
      const tree = trees.get(sel.root);
      const keepNested = typeof opts.keepNested === "boolean" ? opts.keepNested : readSetting(FOLD_KEEPS_NESTED_KEY, false) === true;
      const changes = levelFoldChanges(tree, level, { keepNested });
      if (!changes.length) { toast(level === 0 ? "Nothing is folded" : `Already folded to level ${level}`); return false; }
      const byUid = new Map();
      const stack = [tree];
      while (stack.length) {
        const n = stack.pop();
        byUid.set(n.uid, n);
        for (const c of n.children) stack.push(c);
      }
      for (const c of changes) { const n = byUid.get(c.uid); if (n) n.open = c.open; budgetFolded.get(sel.root)?.delete(c.uid); }
      commit(budgetSaver(sel.root), [sel.root], { force: true });
      Promise.all(changes.map((c) => writer.setOpen(sel.root, c.uid, c.open))).catch((error) => { warn("fold", error); failToast(); refreshRoot(sel.root); });
      return true;
    }

    function mapBox(root) {
      const own = els().filter((e) => !e.isDeleted && e.id.startsWith(idPrefix(root)) && !e.containerId);
      if (!own.length) return null;
      return [Math.min(...own.map((e) => e.x)), Math.min(...own.map((e) => e.y)), Math.max(...own.map((e) => e.x + e.width)), Math.max(...own.map((e) => e.y + e.height))];
    }

    // Alt+Z: fit the whole map, then 100% at the selected node, then the view you had before.
    function zoomCycle(sel = selectedNode()) {
      if (!sel) return false;
      const st = state();
      const view = { zoom: st.zoom?.value || 1, scrollX: st.scrollX || 0, scrollY: st.scrollY || 0 };
      const step = zoomCycleNext(zoomState, view);
      zoomState = step.state;
      if (step.action === "fit") {
        const box = mapBox(sel.root);
        if (box) native.zoomTo(app, box);
      } else if (step.action === "node") {
        const v = nodeView({ x: sel.el.x, y: sel.el.y, width: sel.el.width || 0, height: sel.el.height || 0 }, st.width || 0, st.height || 0);
        app.updateScene({ appState: { zoom: { value: v.zoom }, scrollX: v.scrollX, scrollY: v.scrollY }, captureUpdate: "NEVER" });
      } else {
        const v = step.view;
        app.updateScene({ appState: { zoom: { value: v.zoom }, scrollX: v.scrollX, scrollY: v.scrollY }, captureUpdate: "NEVER" });
      }
      return true;
    }

    // ---- cross-links (SCR-27) ----

    function selectedNodes() {
      const out = [];
      for (const id of native.selectedElementIds(app)) {
        const el = els().find((e) => e.id === id);
        const mm = mmOf(el);
        if (!el || el.isDeleted || !mm || !mm.uid || mm.edge || mm.boundary || el.id !== nodeId(mm.map, mm.uid)) continue;
        const tree = trees.get(mm.map);
        if (!tree || !findNode(tree, mm.uid)) continue;
        out.push({ el, uid: mm.uid, root: mm.map, isRoot: mm.root === true });
      }
      return out;
    }

    const linksOf = (root) => sanitizeLinks(mmOf(rootElement(root))?.links);
    const setLinks = (root, links) => {
      const rootEl = rootElement(root);
      return !!rootEl && commit((list) => list.map((e) => (e.id === rootEl.id ? patchMarker(e, { links: links.length ? links : undefined }) : e)), [root]);
    };

    // The nodes of the selected map that a link can reach, for a picker: [{uid, label}].
    function linkTargets() {
      const sel = selectedNode();
      const tree = sel ? trees.get(sel.root) : null;
      if (!tree) return [];
      return visibleNodes(tree).filter((v) => v.node.uid !== sel.uid).slice(0, 200).map((v) => ({ uid: v.node.uid, label: textOf(v.node.uid, v.node).slice(0, 60) }));
    }

    function createLink(root, from, to, label = "") {
      if (isFlow(root)) { toast("Not used by flow maps"); return { ok: false, reason: "flow" }; }
      const tree = trees.get(root);
      if (!tree || !findNode(tree, from) || !findNode(tree, to)) return { ok: false, reason: "missing" };
      const noteUid = api.util.generateUID();
      const res = addLink(linksOf(root), { from, to, label, note: noteUid, id: newLinkId() });
      if (res.error === "same") { toast("Pick two different nodes"); return { ok: false, reason: "same" }; }
      if (res.error === "cap") { toast(`At most ${MAX_LINKS} links on one map`); return { ok: false, reason: "cap" }; }
      if (res.error) return { ok: false, reason: res.error };
      if (!res.created) {
        if (label) setLinkLabel(root, res.link.id, label);
        else toast("These nodes are already linked");
        return { ok: true, link: res.link, created: false };
      }
      if (!setLinks(root, res.links)) return { ok: false, reason: "write" };
      Promise.resolve(writer.createChild(root, from, { uid: noteUid, string: linkNoteString(to, label), unfold: false })).catch((error) => {
        warn("link note", error);
        failToast();
      });
      return { ok: true, link: res.link, created: true };
    }

    // Two selected nodes (the first selected is the source), or one selected node and `to`. `label` is optional.
    function linkNodes({ to = null, label = "" } = {}) {
      const picks = selectedNodes();
      let a;
      let b;
      if (picks.length === 2) [a, b] = picks;
      else if (picks.length === 1 && to) { a = picks[0]; b = { uid: to, root: a.root }; }
      else { toast("Select two nodes first"); return { ok: false, reason: "select" }; }
      if (a.root !== b.root) { toast("Both nodes must be on the same mind map"); return { ok: false, reason: "maps" }; }
      return createLink(a.root, a.uid, b.uid, label);
    }

    function setLinkLabel(root, id, label) {
      const link = linksOf(root).find((l) => l.id === id);
      if (!link) return false;
      const next = relabelLink([link], id, label)[0];
      if ((next.label ?? "") === (link.label ?? "")) return false;
      const done = setLinks(root, linksOf(root).map((l) => (l.id === id ? next : l)));
      if (link.note) {
        Promise.resolve(writer.updateString?.(root, link.note, linkNoteString(link.to, next.label ?? ""), linkNoteString(link.to, link.label ?? ""))).catch((error) => warn("link note", error));
      }
      return done;
    }

    function dropLinks(root, ids) {
      const all = linksOf(root);
      const gone = all.filter((l) => ids.includes(l.id));
      if (!gone.length) return false;
      for (const l of gone) {
        if (l.note) Promise.resolve(writer.removeNote?.(root, l.note, linkNoteString(l.to, l.label ?? ""))).catch((error) => warn("link note", error));
      }
      return true;
    }

    function relabelFromText(root, id, txt) {
      const raw = txt.isDeleted ? "" : typeof txt.originalText === "string" ? txt.originalText : String(txt.text ?? "");
      setLinkLabel(root, id, raw);
    }

    // Alt+drag from one node to another draws a link; nothing else Alt does on a node is used by a mind map.
    function nodeAtPoint(point) {
      let best = null;
      for (const root of trees.keys()) {
        const tree = trees.get(root);
        if (!tree) continue;
        for (const v of visibleNodes(tree)) {
          const el = els().find((e) => e.id === nodeId(root, v.node.uid));
          if (!el || el.isDeleted) continue;
          if (point.x < el.x || point.x > el.x + el.width || point.y < el.y || point.y > el.y + el.height) continue;
          if (!best || el.width * el.height < best.el.width * best.el.height) best = { root, uid: v.node.uid, el };
        }
      }
      return best;
    }

    function endLinkDrag() {
      const d = linkDrag;
      linkDrag = null;
      if (!d) return;
      for (const off of d.offs.splice(0)) { try { off(); } catch (error) { warn("cleanup", error); } }
      try { d.guide?.remove?.(); } catch { /* detached */ }
    }

    function onLinkPointerDown(e) {
      if (!alive || !e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || e.button > 0 || linkDrag || input) return;
      const st = state();
      if (st.viewModeEnabled || st.editingTextElement || !trees.size) return;
      const point = pointOf(e, null);
      const from = point ? nodeAtPoint(point) : null;
      if (!from || isFlow(from.root)) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      e.stopImmediatePropagation?.();
      const d = { from, x0: e.clientX ?? 0, y0: e.clientY ?? 0, moved: false, guide: null, offs: [] };
      linkDrag = d;
      const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); d.offs.push(() => target.removeEventListener?.(type, fn, opts)); };
      on(doc, "pointermove", (ev) => {
        if (linkDrag !== d) return;
        if (!d.moved && Math.abs((ev.clientX ?? 0) - d.x0) < LINK_DRAG_PX && Math.abs((ev.clientY ?? 0) - d.y0) < LINK_DRAG_PX) return;
        d.moved = true;
        drawGuide(d, ev);
      });
      on(doc, "pointerup", (ev) => {
        if (linkDrag !== d) return;
        const target = d.moved ? nodeAtPoint(pointOf(ev, null) || { x: -1e9, y: -1e9 }) : null;
        endLinkDrag();
        if (!target || target.uid === from.uid) return;
        if (target.root !== from.root) { toast("Both nodes must be on the same mind map"); return; }
        finishLink(from, target);
      }, true);
      on(doc, "pointercancel", () => endLinkDrag());
      on(doc, "keydown", (ev) => { if (ev.key === "Escape") { ev.stopPropagation?.(); endLinkDrag(); } }, true);
    }

    function drawGuide(d, ev) {
      const rect = containerEl.getBoundingClientRect?.() || { left: 0, top: 0 };
      const sx = d.from.el.x + d.from.el.width / 2;
      const sy = d.from.el.y + d.from.el.height / 2;
      const a = native.viewportRectOf(app, [sx, sy, sx, sy]);
      if (!a) return;
      if (!d.guide) {
        const mk = typeof doc.createElementNS === "function" ? (n) => doc.createElementNS("http://www.w3.org/2000/svg", n) : (n) => doc.createElement(n);
        d.guide = mk("svg");
        d.guide.setAttribute?.("class", "plexus-mm-cross plexus-mm-linkguide");
        d.line = mk("line");
        d.guide.append?.(d.line);
        containerEl.append(d.guide);
      }
      d.line.setAttribute?.("x1", String(a.left - rect.left));
      d.line.setAttribute?.("y1", String(a.top - rect.top));
      d.line.setAttribute?.("x2", String((ev.clientX ?? 0) - rect.left));
      d.line.setAttribute?.("y2", String((ev.clientY ?? 0) - rect.top));
    }

    async function finishLink(from, to) {
      const ask = askFormWith(zIndex ?? zIndexFor(outerEl));
      let label = "";
      try {
        const values = await ask({ title: "Link label", submitLabel: "Link", fields: [{ key: "label", label: "Label (optional)", type: "text", value: "" }] });
        if (!values) return;
        label = String(values.label ?? "");
      } catch (error) { warn("link label", error); return; }
      createLink(from.root, from.uid, to.uid, label);
    }

    // ---- task date and priority (SCR-29) ----

    const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    // Two steps: ask for the date and priority, then show the exact block text before it is written.
    async function taskDialog({ form = null } = {}) {
      const sel = selectedNode();
      const node = sel ? findNode(trees.get(sel.root), sel.uid)?.node : null;
      if (!sel || !node) { toast("Select a mind map node first"); return null; }
      const meta = taskMeta(node.string);
      if (!meta) { toast("Make the node a task first (Alt+Enter)"); return null; }
      const ask = form || askFormWith(zIndex ?? zIndexFor(outerEl));
      const first = await ask({
        title: "Task date and priority",
        submitLabel: "Next",
        fields: [
          { key: "date", label: "Date", type: "text", value: meta.date ? isoDay(meta.date) : "", placeholder: "today, tomorrow, dec 12 or 2026-12-12", hint: "Leave empty for no date" },
          { key: "priority", label: "Priority", type: "select", value: meta.priority ?? "none", options: [{ value: "none", label: "None" }, ...PRIORITIES.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))] },
        ],
      });
      if (!first) return null;
      const dateText = String(first.date ?? "").trim();
      const date = dateText ? parseTaskDate(dateText, new Date(now())) : null;
      if (dateText && !date) { toast("That is not a date; try 2026-12-12 or dec 12"); return null; }
      const priority = first.priority === "none" || !PRIORITIES.includes(first.priority) ? null : first.priority;
      const next = applyTaskMeta(node.string, { date, priority });
      if (!next) return null;
      if (next === node.string) { toast("Nothing changed"); return null; }
      const second = await ask({
        title: "Write to the block",
        submitLabel: "Write",
        fields: [{ key: "ok", label: "Write this text to the block", type: "checkbox", value: true, hint: next }],
      });
      if (!second || !second.ok) return null;
      writeString(sel.root, sel.uid, next, node.string);
      return next;
    }

    // ---- decorations (SCR-33) and embed flip (SCR-43) ----

    function setDecoration(deco) {
      const sel = selectedNode();
      if (!sel) return false;
      if (isFlow(sel.root)) { toast(FLOW_STEPS_HINT); return false; }
      const clean = deco === null ? null : sanitizeDeco(deco);
      if (deco !== null && !clean) { toast("Pick an icon, or one emoji"); return false; }
      return commit((list) => list.map((e) => (e.id === sel.el.id ? patchMarker(e, { deco: clean ?? undefined }) : e)), [sel.root]);
    }

    // Alt+E: a node with a page link or block ref becomes a live card of it, and back.
    function toggleEmbed() {
      const sel = selectedNode();
      if (!sel) return null;
      if (isFlow(sel.root)) { toast(FLOW_STEPS_HINT); return null; }
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      const on = mmOf(sel.el)?.embed === true;
      if (!on && !embedRefOf(node?.string ?? "")) { toast("This node has no page link or block ref"); return null; }
      const done = commit((list) => list.map((e) => (e.id === sel.el.id ? patchMarker(e, { embed: on ? false : true }) : e)), [sel.root]);
      return done ? (on ? "text" : "embed") : null;
    }

    // ---- layout (SCR-37) ----

    function setAutoLayout(on) {
      const got = rootMarker();
      if (!got) return false;
      if (got.mm.layout === FLOW_LAYOUT) { toast(FLOW_STEPS_HINT); return false; }
      return patchOptions({ auto: on ? undefined : false }, { animate: !!on });
    }

    // Alt+R: lay the whole map out once, whatever the auto layout setting and the pins say.
    function rearrange() {
      const sel = selectedNode();
      if (!sel) return false;
      if (isFlow(sel.root)) { toast(FLOW_STEPS_HINT); return false; }
      const root = sel.root;
      rearranging.add(root);
      let done = false;
      try {
        done = commit((list) => list.map((e) => {
          const mm = mmOf(e);
          return mm && mm.map === root && mm.uid && mm.pinned === true ? patchMarker(e, { pinned: undefined }) : e;
        }), [root]);
      } finally { rearranging.delete(root); }
      if (done) toast("Map rearranged");
      return done;
    }

    // ---- docked input (SCR-39) ----

    function dockRect() {
      if (!dock) return null;
      const box = containerEl.getBoundingClientRect?.() || { left: 0, top: 0, width: 600, height: 400 };
      if (!dock.floating) return { left: box.left + 16, top: box.top + (box.height || 0) - 52, width: Math.min(560, Math.max(240, (box.width || 600) - 32)) };
      const sel = selectedNode();
      const r = sel ? native.viewportRectOf(app, [sel.el.x, sel.el.y, sel.el.x + (sel.el.width || 0), sel.el.y + (sel.el.height || 0)]) : null;
      if (!r) return { left: box.left + 16, top: box.top + (box.height || 0) - 52, width: 320 };
      return { left: r.left, top: r.top + r.height + 8, width: Math.max(240, r.width) };
    }

    function placeDock() {
      if (!dock) return;
      const r = dockRect();
      if (r) dock.handle.place(r);
    }

    function dockAdd(text, mode) {
      const value = String(text ?? "").trim();
      if (!value) return;
      const sel = selectedNode();
      if (!sel) { toast("Select a mind-map node first"); return; }
      if (mode === "sibling" && sel.isRoot) { toast("The central idea has no siblings"); return; }
      newNode(sel.root, sel.uid, mode === "sibling" ? "sibling" : "child", { text: value, keepSelection: mode === "child-stay" });
    }

    function openDock({ floating = false } = {}) {
      if (!alive) return false;
      if (!selectedNode()) { toast("Select a mind-map node first"); return false; }
      if (dock) { dock.floating = floating; placeDock(); dock.handle.focus(); return true; }
      const handle = openMmDock({
        doc,
        zIndex: (zIndex ?? zIndexFor(outerEl)) + 2,
        floating,
        onSubmit: dockAdd,
        onToggle: () => { if (dock) { dock.floating = !dock.floating; dock.handle.setFloating(dock.floating); placeDock(); dock.handle.focus(); } },
        onClose: () => { dock = null; refocus(); },
      });
      if (!handle) return false;
      dock = { handle, floating };
      placeDock();
      return true;
    }

    function closeDock() {
      const d = dock;
      dock = null;
      d?.handle.close();
    }

    // ---- door for command packs ----

    const rootMarker = () => {
      const sel = selectedNode();
      const rootEl = sel ? rootElement(sel.root) : null;
      return rootEl ? { sel, rootEl, mm: mmOf(rootEl) || {} } : null;
    };

    // The selected map's own options (its root marker) and the selected node, or null.
    function readOptions() {
      const got = rootMarker();
      if (!got) return null;
      return { root: got.sel.root, uid: got.sel.uid, isRoot: got.sel.isRoot, flow: got.mm.layout === FLOW_LAYOUT, mm: { ...got.mm }, el: got.sel.el };
    }

    // Merge `patch` into the map's root marker (undefined clears a field). One write; a layout change animates.
    function patchOptions(patch, { animate = false } = {}) {
      const got = rootMarker();
      if (!got || !patch || typeof patch !== "object") return false;
      return commit((list) => list.map((e) => (e.id === got.rootEl.id ? patchMarker(e, patch) : e)), [got.sel.root], { animate });
    }

    function nodeStyle({ textColor, border, subtree = false } = {}) {
      const sel = selectedNode();
      if (!sel) return false;
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      if (!node) return false;
      const uids = subtree ? subtreeUids(node) : [sel.uid];
      return commit((list) => applyNodeStyle(list, sel.root, uids, { textColor, border }), [sel.root]);
    }

    // Box or unbox the selected node. Returns "boxed", "unboxed" or null.
    function toggleBox() {
      const sel = selectedNode();
      if (!sel) return null;
      const boxed = isUnboxed(sel.el);
      const done = commit((list) => setBoxed(list, sel.root, sel.uid, boxed), [sel.root]);
      return done ? (boxed ? "boxed" : "unboxed") : null;
    }

    // Group or ungroup the selected branch with native groups. Works from a selected node or from the grouped branch.
    function toggleGroup() {
      const sel = selectedNode();
      const target = sel ? { root: sel.root, uid: sel.uid } : groupedBranchOf(els(), native.selectedElementIds(app));
      const node = target && trees.get(target.root) ? findNode(trees.get(target.root), target.uid)?.node : null;
      if (!node) return null;
      const dry = toggleBranchGroup(els(), target.root, node);
      if (!dry.count) return null;
      const done = commit((list) => toggleBranchGroup(list, target.root, node).elements, [target.root]);
      if (!done) return null;
      if (dry.grouped) {
        const gid = `pmm-${target.root}-${target.uid}-g`;
        const ids = els().filter((e) => !e.isDeleted && Array.isArray(e.groupIds) && e.groupIds.includes(gid)).map((e) => e.id);
        app.updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])), selectedGroupIds: { [gid]: true } }, captureUpdate: "NEVER" });
      } else select(target.root, target.uid);
      return dry.grouped ? "grouped" : "ungrouped";
    }

    // New colours in the branch palette: the same colours in another order (a custom palette from then on).
    function shuffleBranches(rnd = Math.random) {
      const got = rootMarker();
      if (!got || got.mm.layout === FLOW_LAYOUT) return null;
      const next = shuffleColours(branchColours(got.mm.palette), rnd);
      return patchOptions({ palette: paletteIdFor(next) }) ? next : null;
    }

    function addNode({ kind = "child", before = false, follow = false } = {}) {
      const sel = selectedNode();
      if (!sel) return false;
      newNode(sel.root, sel.uid, kind === "sibling" && !sel.isRoot ? "sibling" : "child", { before, follow });
      return true;
    }

    // Alt+C / Alt+X: the branch goes on the system clipboard as an indented Roam outline (block refs stay refs) plus a Plexus
    // payload with looks and decorations. A cut moves the blocks when you paste, so refs and history stay with them.
    function copyOrCut(mode, sel) {
      if (mode === "cut" && sel.isRoot) { toast("The root cannot be cut"); return null; }
      const node = findNode(trees.get(sel.root), sel.uid)?.node;
      if (!node) return null;
      const byId = new Map(els().map((e) => [e.id, e]));
      const markerOf = (uid) => mmOf(byId.get(nodeId(sel.root, uid)));
      const outline = branchOutline(node);
      const looks = new Map();
      for (const uid of subtreeUids(node)) {
        const fields = carryFields(markerOf(uid));
        if (Object.keys(fields).length) looks.set(uid, fields);
      }
      clip = { mode, uid: sel.uid, root: sel.root, text: outline.text, looks };
      writeSystemClipboard(outline.text, payloadJson(branchPayload(node, markerOf)));
      toast(outline.truncated ? `Copied the first ${CLIP_CAP} blocks as text` : mode === "cut" ? "Branch cut: Alt+V moves it" : "Branch copied");
      return null;
    }

    function writeSystemClipboard(text, json) {
      const view = doc.defaultView;
      const clipboard = view?.navigator?.clipboard;
      if (!clipboard) return Promise.resolve(false);
      const attempt = async () => {
        if (typeof clipboard.write === "function" && typeof view.ClipboardItem === "function" && typeof view.Blob === "function") {
          try {
            await clipboard.write([new view.ClipboardItem({
              "text/plain": new view.Blob([text], { type: "text/plain" }),
              [PAYLOAD_MIME]: new view.Blob([json], { type: PAYLOAD_MIME.slice(4) }),
            })]);
            return true;
          } catch { /* no custom formats here: plain text below */ }
        }
        try { await clipboard.writeText?.(text); return true; } catch { return false; }
      };
      return attempt().catch(() => false);
    }

    async function readSystemClipboard() {
      const clipboard = doc.defaultView?.navigator?.clipboard;
      const out = { text: null, payload: null, readable: false };
      try {
        if (typeof clipboard?.read === "function") {
          const items = await clipboard.read();
          out.readable = true;
          for (const item of items || []) {
            const types = Array.from(item.types || []);
            if (types.includes(PAYLOAD_MIME)) { try { out.payload = parsePayload(await (await item.getType(PAYLOAD_MIME)).text()); } catch { /* not ours */ } }
            if (types.includes("text/plain")) { try { out.text = await (await item.getType("text/plain")).text(); } catch { /* unreadable */ } }
          }
          if (out.text !== null || out.payload) return out;
        }
      } catch { /* no permission: read the text instead */ }
      try {
        if (typeof clipboard?.readText === "function") { out.text = await clipboard.readText(); out.readable = true; }
      } catch { /* unreadable */ }
      return out;
    }

    async function paste(sel) {
      const sys = await readSystemClipboard();
      const own = clip && (!sys.readable || !sys.text || sameOutline(sys.text, clip.text));
      if (own) return pasteOwn(sel);
      if (sys.payload) return pastePayload(sel, sys.payload);
      if (sys.text && sys.text.trim()) { applyOutline(sys.text); return null; }
      if (clip) return pasteOwn(sel);
      toast("Cut or copy a branch first");
      return null;
    }

    // The branch Plexus copied or cut last: blocks are copied or moved as they are, and the looks follow the new uids.
    async function pasteOwn(sel) {
      const source = clip;
      const opts = source.root !== sel.root ? { targetRootUid: sel.root } : {};
      const result = source.mode === "cut"
        ? await writer.moveBranch(source.root, source.uid, sel.uid, opts)
        : await writer.copyBranch(source.root, source.uid, sel.uid, opts);
      if (!result || result.ok === false) {
        const reason = result?.reason;
        if (reason === "inside-source") toast("Cannot paste a branch into itself");
        else if (reason === "too-large") toast(`That branch is too large to copy (${result.count} blocks)`);
        else if (reason === "excluded") toast("Drawings cannot be copied here");
        else toast(WRITE_FAILED, { kind: "error" });
      } else {
        if (source.mode === "cut") {
          if (source.root !== sel.root) for (const [uid, fields] of source.looks) setCarry(sel.root, uid, fields);
          clip = null;
        } else if (result.map) {
          for (const [from, to] of Object.entries(result.map)) {
            const fields = source.looks.get(from);
            if (fields) setCarry(sel.root, to, fields);
          }
        }
        if (result.skipped) toast(`Skipped ${result.skipped} drawing block${result.skipped === 1 ? "" : "s"}`);
      }
      refreshRoot(sel.root);
      if (source.root !== sel.root && trees.has(source.root)) refreshRoot(source.root);
      return null;
    }

    // A branch copied in another window or drawing: new blocks under the selected node, looks and decorations kept.
    async function pastePayload(sel, payload) {
      if (typeof writer.createBranch !== "function") { toast(WRITE_FAILED, { kind: "error" }); return null; }
      const result = await writer.createBranch(sel.root, sel.uid, payload.tree);
      if (!result || result.ok === false) {
        if (result?.reason === "too-large") toast(`That branch is too large to paste (${result.count} blocks)`);
        else if (result?.reason === "excluded") toast("Drawings cannot be pasted here");
        else toast(WRITE_FAILED, { kind: "error" });
      } else {
        let at = 0;
        const walk = (n) => {
          const uid = result.uids[at++];
          if (uid && n.mm) setCarry(sel.root, uid, n.mm);
          for (const c of n.children) walk(c);
        };
        walk(payload.tree);
        toast(`Pasted ${result.created} block${result.created === 1 ? "" : "s"}`);
      }
      refreshRoot(sel.root);
      return null;
    }

    function branchCheck(uid) {
      const raw = writer.pullTree(uid);
      if (!raw) return null;
      const uids = new Set();
      let excluded = false;
      rawWalk(raw, (n) => { uids.add(n[":block/uid"]); if (isExcludedString(n[":block/string"] ?? "")) excluded = true; });
      let referenced = false;
      for (const id of uids) {
        const r = api.data.pull("[:block/uid {:block/_refs [:block/uid]}]", [":block/uid", id]);
        if ((r?.[":block/_refs"] || []).some((x) => !uids.has(x[":block/uid"]))) { referenced = true; break; }
      }
      return { count: uids.size, excluded, referenced, string: raw[":block/string"] ?? "" };
    }

    async function deleteBranch(sel) {
      const t = now();
      const armed = pendingDelete && pendingDelete.uid === sel.uid && t - pendingDelete.at <= DELETE_WINDOW_MS ? pendingDelete : null;
      if (sel.isRoot) {
        if (!armed) {
          pendingDelete = { uid: sel.uid, at: t };
          toast("Press Alt+Backspace again to detach this mind map (the outline stays)");
          return;
        }
        pendingDelete = null;
        detach(sel.root, { force: true });
        return;
      }
      const info = branchCheck(sel.uid);
      if (!info) { refreshRoot(sel.root); return; }
      if (!armed) {
        if (info.excluded) { toast("This branch contains drawings; delete it in the outline", { kind: "error" }); return; }
        if (info.referenced) { toast("A block in this branch is referenced elsewhere; delete it in the outline", { kind: "error" }); return; }
        pendingDelete = { uid: sel.uid, at: t, count: info.count, string: info.string };
        toast(`Press Alt+Backspace again to delete ${info.count} block${info.count === 1 ? "" : "s"}`);
        return;
      }
      pendingDelete = null;
      if (armed.count !== info.count || armed.string !== info.string) { toast("The branch changed; press Alt+Backspace again", { kind: "error" }); return; }
      const result = await writer.deleteBranch(sel.root, sel.uid, { count: armed.count, string: armed.string });
      if (!result || result.ok === false) toast(WRITE_FAILED, { kind: "error" });
      else forceMarks.set(sel.root, now() + FORCE_MARK_MS);
      refreshRoot(sel.root);
    }

    // ---- entry points (per editor) ----

    function startRoot({ drawingUid }) {
      const root = api.util.generateUID();
      const st = state();
      const zoom = st.zoom?.value || 1;
      const cx = (st.width || 0) / (2 * zoom) - (st.scrollX || 0);
      const cy = (st.height || 0) / (2 * zoom) - (st.scrollY || 0);
      rootPos.set(root, freeRootSpot({ x: cx - 70, y: cy - 24, width: ROOT_W, height: ROOT_H }, elementBoxes(els())));
      rootDefaults.set(root, { attrEdges: true });
      trees.set(root, { uid: root, string: PLACEHOLDER_ROOT, open: true, children: [] });
      const job = writer.createChild(root, drawingUid, { uid: root, string: PLACEHOLDER_ROOT, unfold: false });
      ensureRoot(root);
      commit(null, [root]);
      select(root, root);
      openInput({ root, uid: root, base: PLACEHOLDER_ROOT, placeholder: PLACEHOLDER_ROOT });
      Promise.resolve(job).catch((error) => {
        warn("start", error);
        closeInput({ write: false });
        detach(root);
        failToast();
      });
      return root;
    }

    function showOutline(root, at) {
      const pos = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : { x: 0, y: 0 };
      rootPos.set(root, pos);
      rootDefaults.set(root, { attrEdges: true });
      trees.set(root, null);
      freshRoots.add(root);
      ensureRoot(root);
      refreshRoot(root);
      if (!trees.get(root)) return false;
      if (drawnNodes(root).some((v) => v.node.via)) toast(ATTR_HINT);
      select(root, root);
      fitMap(root);
      return true;
    }

    // Fits the whole map with room above the top bar's lower edge and below the bottom bar; 64 / 72 px when the bars are not mounted.
    function fitMap(root, { maxZoom } = {}) {
      const rect = els().filter((e) => !e.isDeleted && e.id.startsWith(`pmm-${root}-`) && !e.containerId);
      if (!rect.length) return false;
      const box = [Math.min(...rect.map((e) => e.x)), Math.min(...rect.map((e) => e.y)), Math.max(...rect.map((e) => e.x + e.width)), Math.max(...rect.map((e) => e.y + e.height))];
      const st = state();
      const outer = containerEl.getBoundingClientRect?.();
      const barEdge = (selector, edge) => {
        try {
          const r = containerEl.querySelector?.(selector)?.getBoundingClientRect?.();
          if (!r || !(r.height > 0) || !outer) return null;
          return edge === "bottom" ? Math.max(0, r.bottom - outer.top) : Math.max(0, outer.bottom - r.top);
        } catch { return null; }
      };
      const top = barEdge(".App-menu_top", "bottom");
      const bottom = barEdge(".layer-ui__wrapper__footer", "top");
      const insets = { top: (top ?? 48) + 16, bottom: (bottom ?? 56) + 16, left: 24, right: 24 };
      const fit = fitZoomInsets({ bbox: box, viewportWidth: st.width || 0, viewportHeight: st.height || 0, insets, ...(maxZoom ? { maxZoom } : {}) });
      app.updateScene({ appState: { zoom: { value: fit.zoom }, scrollX: fit.scrollX, scrollY: fit.scrollY } });
      return true;
    }

    // Failed wins at once. Pending waits out the busy stretch. Idle and not failed removes the chip, and this is not a toast.
    function removeQueueChip() {
      if (!queueChip) return;
      try { queueChip.remove(); } catch { /* detached */ }
      queueChip = null;
    }

    function syncQueueChip() {
      let failed = false;
      let pending = false;
      for (const root of trees.keys()) {
        let st = null;
        try { st = writer.status(root); } catch (error) { warn("queue status", error); }
        if (!st) continue;
        if (st.failed) failed = true;
        if (st.pending > 0) pending = true;
      }
      if (!pending) busySince = null;
      else if (busySince == null) busySince = now();
      const label = failed ? WRITE_FAILED : (pending && now() - busySince >= QUEUE_SHOW_MS) ? QUEUE_PENDING : "";
      if (!label) { removeQueueChip(); return; }
      if (!queueChip) {
        queueChip = doc.createElement("div");
        queueChip.className = "plexus-queue-chip";
        queueChip.style.pointerEvents = "none";
        doc.body.append(queueChip);
      }
      queueChip.textContent = label;
    }

    function pollQueue() {
      queueTimer = null;
      if (!alive) return;
      syncQueueChip();
      if (!alive) return;
      queueTimer = setTimeout(pollQueue, QUEUE_POLL_MS);
    }

    function stopQueuePoll() {
      if (queueTimer != null) clearTimeout(queueTimer);
      queueTimer = null;
      removeQueueChip();
      busySince = null;
    }

    // ---- wiring ----

    const listen = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      offs.push(() => target.removeEventListener(type, fn, opts));
    };
    chrome = installMmChrome({
      doc,
      app,
      containerEl,
      getModel: chromeModel,
      onAdd: (box) => { if (alive) newNode(box.root, box.uid, "child"); },
      onFold: (box) => { if (alive) toggleFold({ root: box.root, uid: box.uid }); },
    });
    offs.push(() => { try { chrome.dispose(); } catch (error) { warn("chrome", error); } });
    listen(containerEl, "keydown", onKeyDown, true);
    listen(containerEl, "paste", onPasteOutline, true);
    listen(containerEl, "pointerdown", onLinkPointerDown, true);
    for (const name of ["onChangeEmitter", "onScrollChangeEmitter"]) {
      try {
        const off = app[name]?.on?.(() => onChange());
        if (typeof off === "function") offs.push(off);
      } catch (error) { warn("subscribe", error); }
    }
    try {
      const off = app.onPointerUpEmitter?.on?.(onPointerUp);
      if (typeof off === "function") offs.push(off);
    } catch (error) { warn("subscribe", error); }
    try {
      const off = app.onPointerDownEmitter?.on?.(onPointerDown);
      if (typeof off === "function") offs.push(off);
    } catch (error) { warn("subscribe", error); }
    const view = doc.defaultView;
    if (view?.addEventListener) listen(view, "pagehide", () => flush({ unloading: true }));
    if (doc.addEventListener) listen(doc, "visibilitychange", () => { if (doc.visibilityState === "hidden") flush(); });
    start();
    if (typeof writer.status === "function") pollQueue();

    return {
      app,
      selectedNode,
      startRoot,
      showOutline,
      fitMap,
      shownCount: (root) => { const t = trees.get(root); return t ? visibleNodes(t).length : 0; },
      mapOptions,
      setLayout,
      setAttrEdges,
      cycleStyle,
      pasteOutline,
      openLinked,
      readOptions,
      patchOptions,
      nodeStyle,
      toggleBox,
      toggleGroup,
      toggleSubtreeOutline: () => { const sel = selectedNode(); return sel ? toggleHull(sel) : null; },
      shuffleBranches,
      addNode,
      foldLevel: (level, opts) => foldLevel(level, undefined, opts || {}),
      styleBoundary: (style) => styleBoundary(style),
      boundaryState: () => boundaryState(),
      zoomCycle: () => zoomCycle(),
      selectedNodes,
      linkTargets,
      linkNodes,
      setLinkLabel,
      taskDialog,
      taskInfo: () => { const sel = selectedNode(); const node = sel ? findNode(trees.get(sel.root), sel.uid)?.node : null; return node ? taskMeta(node.string) : null; },
      setDecoration,
      toggleEmbed,
      setAutoLayout,
      rearrange,
      openDock: (opts) => openDock(opts),
      closeDock,
      copyBranch: () => { const sel = selectedNode(); return sel ? copyOrCut("copy", sel) : null; },
      cutBranch: () => { const sel = selectedNode(); return sel ? copyOrCut("cut", sel) : null; },
      pasteBranch: () => { const sel = selectedNode(); return sel ? paste(sel) : Promise.resolve(null); },
      flush,
      dispose() {
        flush();
        alive = false;
        cancelTween();
        if (loadedTimer != null) caf(loadedTimer);
        if (scheduled != null) caf(scheduled);
        loadedTimer = null;
        scheduled = null;
        stopQueuePoll();
        if (input) removeInput(input);
        closeDock();
        endLinkDrag();
        rearranging.clear();
        endDrag();
        pendingDrop = null;
        for (const off of offs.splice(0)) { try { off(); } catch (error) { warn("cleanup", error); } }
        for (const off of watches.values()) { try { off(); } catch (error) { warn("cleanup", error); } }
        watches.clear();
        trees.clear();
        pendingDelete = null;
        createdAt.clear();
        rootDefaults.clear();
        measurer.clear?.();
      },
    };
  }

  const sessionFor = (app) => sessions.get(app) || null;

  async function waitForSession(app, ms = 2000) {
    const end = now() + ms;
    for (;;) {
      const s = sessionFor(app);
      if (s || disposed || now() >= end) return s;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  function outlineInfo(blockUid) {
    const raw = writer.pullTree(blockUid);
    if (!raw) return null;
    const full = treeFromPull(raw);
    const page = typeof raw[":node/title"] === "string";
    return { string: raw[":block/string"] ?? (page ? raw[":node/title"] : ""), page, visible: full ? visibleNodes(full).length : 0, total: full ? countHidden(full) + 1 : 0 };
  }

  return {
    mount,
    selectedNode: (app) => sessionFor(app)?.selectedNode() ?? null,
    startRoot: ({ app, drawingUid }) => sessionFor(app)?.startRoot({ drawingUid }) ?? null,
    async showOutline({ app, rootUid, at }) {
      const s = await waitForSession(app);
      return s ? s.showOutline(rootUid, at) : false;
    },
    fitMap: ({ app, rootUid, maxZoom }) => sessionFor(app)?.fitMap(rootUid, { maxZoom }) ?? false,
    shownCount: ({ app, rootUid }) => sessionFor(app)?.shownCount(rootUid) ?? 0,
    mapOptions: (app) => sessionFor(app)?.mapOptions() ?? null,
    setLayout: (app, layout) => sessionFor(app)?.setLayout(layout) ?? false,
    setAttrEdges: (app, on) => sessionFor(app)?.setAttrEdges(on) ?? false,
    cycleStyle: (app, kind) => sessionFor(app)?.cycleStyle(kind) ?? false,
    pasteOutline: (app) => sessionFor(app)?.pasteOutline() ?? Promise.resolve(false),
    openLinked: (app) => sessionFor(app)?.openLinked() ?? Promise.resolve(false),
    outlineInfo,
    NODE_CAP,
    hasSession: (app) => sessions.has(app),
    dispose() {
      disposed = true;
      for (const s of [...sessions.values()]) s.dispose();
      sessions.clear();
      clip = null;
      carry.clear();
    },
  };
}
