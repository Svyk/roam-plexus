// Bind pack: shapes that carry live Roam block data.
// - Bind shape to block… / Make block from shape / Bind selection to blocks… / Unbind shape
// - Label follows the block via block-words (one deduplicated pull watch per bound uid)
// - Colour follows a block attribute (Status::, BT_attrStatus::, {{[[TODO]]}}/{{[[DONE]]}}) via drawing options
// - Two-way edits: finishing a canvas text edit writes back keeping TODO prefix and children; Set status… updates
//   the attribute child in place; echo fence prevents write loops
// - Bound shapes show a small link dot (click opens block, Shift+click opens in sidebar)
// - Bound block refs ride in the drawing block's "Refs in drawing" carrier for Roam linked references
import {
  BIND_MANY_CAP, BIND_WATCH_PATTERN, DEFAULT_ATTR, applyBindSync, bindTargets, boundDotItems, boundShapes, boundUids,
  cleanAttrName, colourForValue, createEchoFence, effectiveColourMap, formatBindBlocksMarkdown, formatColourMap, isBound,
  isValidUid, normalizePulledBlock, placeBindDots, planBindSync, planStatusColoursOption, planStatusWrite,
  planWriteBack, readBind, readOutlineAttribute, readStatusColoursOption, shapeText, statusMenuItems, withBind,
  withoutBind,
} from "../model/bind-tools.js";
import { NOTES_TITLE, cleanTitle, notesBlockOf, safeBlockString } from "../model/card-tools.js";
import { META_STRING } from "../model/drawing-options.js";
import { bump, replaceById } from "../model/elements.js";
import { areaOf } from "../model/link-marks.js";
import { rawText } from "../model/raw-text.js";
import { drawingCarrierRefs, withRefCarrier } from "../model/ref-carrier.js";
import { openLinkRef } from "../host/link-open.js";
import { lockName, withLock } from "../host/locks.js";
import { sharedWriteLimiter } from "../host/write-limiter.js";
import { createBindDotLayer } from "../view/bind-dots.js";
import { openEmbedPicker } from "../view/embed-picker.js";

export const id = "bind";
export const group = "Cards";

const OVERLAY_KEYS = ["contextMenu", "openDialog", "openMenu", "openPopup"];
const controllers = new WeakMap();
const last = new Map();

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const identOf = (uid) => `[:block/uid "${String(uid).replace(/["\\]/g, "")}"]`;

function unwrapUid(raw) {
  const s = String(raw ?? "").trim();
  const m = /^\(\(([A-Za-z0-9_-]{9})\)\)$/.exec(s);
  const uid = m ? m[1] : s;
  return isValidUid(uid) ? uid : null;
}

function sceneSignature(app) {
  const nonce = app.scene?.getSceneNonce?.();
  if (nonce != null) return `n${nonce}`;
  const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
  let sum = elements.length;
  for (const el of elements) sum += Number(el?.version) || 0;
  return `v${sum}:${elements.length}`;
}

function hasBound(el, all) {
  if (!el || el.isDeleted) return false;
  if (isBound(el)) return !el.locked;
  if (el.type === "text" && el.containerId && Array.isArray(all)) {
    const parent = all.find((x) => x?.id === el.containerId && !x.isDeleted);
    return !!parent && !parent.locked && isBound(parent);
  }
  return false;
}

// Opens the block search picker (`((`-style, blocks only). Resolves { uid, title } or null.
function pickBlock(env, ed, onHandle) {
  const open = typeof env.pickBlock === "function" ? env.pickBlock : openEmbedPicker;
  const refocus = () => { try { ed.el?.focus?.({ preventScroll: true }); } catch { /* best effort */ } };
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; onHandle?.(null); resolve(value); } };
    let rect = { left: 100, top: 100, width: 0 };
    try { rect = ed.el?.getBoundingClientRect?.() ?? rect; } catch { /* keep default */ }
    const anchorRect = { left: rect.left + Math.max(0, (rect.width - 400) / 2), top: rect.top + 80, bottom: rect.top + 80 };
    try {
      const handle = open({
        doc: env.doc,
        api: env.api,
        anchorRect,
        zIndex: 0,
        blocksOnly: true,
        title: "Bind shape to block",
        placeholder: "Search blocks or paste ((uid))",
        onPick: (got) => { refocus(); finish(got?.kind === "block" && isValidUid(got.uid) ? { uid: got.uid, title: got.title ?? "" } : null); },
        onClose: ({ picked } = {}) => { if (!picked) { refocus(); finish(null); } },
      });
      onHandle?.(handle ?? null);
      if (!handle) finish(null);
    } catch (error) {
      console.warn("[plexus] bind block picker failed", error);
      finish(null);
    }
  });
}

// One controller per env: owns pull watches, echo fence, link dots, canvas text write-back, and carrier writes.
export function controller(env, deps = {}) {
  const existing = controllers.get(env);
  if (existing && !deps.fresh) return existing;

  const limiter = deps.limiter ?? sharedWriteLimiter(env.api ?? env);
  const fence = deps.fence ?? createEchoFence();
  const win = env.win ?? env.doc?.defaultView ?? null;
  const doc = env.doc;

  const watches = new Map();
  const blocks = new Map();
  const pending = new Map(); // uid -> { ignoreText, ignoreColour }
  const known = new Map(); // bound text element id -> label text Plexus last saw
  let ed = null;
  let offScene = null;
  let offScroll = null;
  let dotLayer = null;
  let dotItems = [];
  let dotSig = null;
  let raf = null;
  let editingId = null;
  let colourMap = effectiveColourMap();
  let loadTimer = null;
  let activePicker = null;
  let dead = false;

  const closePicker = () => {
    const h = activePicker;
    activePicker = null;
    try { h?.close?.(); } catch { /* gone */ }
  };

  const setT = (fn, ms) => (win?.setTimeout ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
  const clearT = (id) => (win?.clearTimeout ? win.clearTimeout(id) : clearTimeout(id));
  const reqFrame = (fn) => (typeof win?.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : setT(fn, 0));
  const cancelFrame = (id) => (typeof win?.cancelAnimationFrame === "function" ? win.cancelAnimationFrame(id) : clearT(id));

  const pullBlock = (uid) => {
    if (!isValidUid(uid)) return null;
    try {
      const raw = env.api?.data?.pull?.(BIND_WATCH_PATTERN, [":block/uid", uid]);
      if (raw) return normalizePulledBlock(raw);
    } catch (error) {
      console.warn("[plexus] bind pull failed", error);
    }
    try {
      const b = env.host?.pullBlock?.(uid);
      if (b) return normalizePulledBlock(b);
    } catch { /* ignore */ }
    return null;
  };

  const pullLookup = (uid) => {
    if (!isValidUid(uid)) return null;
    try {
      const raw = env.api?.data?.pull?.("[:block/string]", [":block/uid", uid]);
      if (typeof raw?.[":block/string"] === "string") return raw[":block/string"];
    } catch { /* ignore */ }
    try {
      const b = env.host?.pullBlock?.(uid);
      return typeof b?.string === "string" ? b.string : null;
    } catch { return null; }
  };

  const pullSimple = (uid) => {
    try { return env.host?.pullBlock?.(uid) ?? pullBlock(uid); } catch { return pullBlock(uid); }
  };

  const readColourMap = (drawingUid) => {
    if (!drawingUid) return effectiveColourMap();
    try {
      const state = readStatusColoursOption(pullSimple, drawingUid);
      return effectiveColourMap(state?.value ?? null);
    } catch {
      return effectiveColourMap();
    }
  };

  const openBoundBlock = (uid, { sidebar = false } = {}) => {
    if (!isValidUid(uid) || env.scripted?.()) return false;
    let containerEl = null;
    try { containerEl = ed?.el ?? env.editor?.()?.el ?? null; } catch { containerEl = null; }
    const out = openLinkRef(env, { kind: "block", uid }, { sidebar, containerEl });
    if (out === "opened") return true;
    env.toast("Could not open that block", { kind: "error" });
    return false;
  };

  const dropDots = () => {
    if (dotLayer) {
      try { dotLayer.dispose(); } catch { /* gone */ }
      dotLayer = null;
    }
  };

  const refreshDots = () => {
    if (!ed?.app || !doc?.createElement || !doc.body) { dropDots(); return; }
    const app = ed.app;
    const state = app.state ?? {};
    const sig = sceneSignature(app);
    if (sig !== dotSig) {
      dotSig = sig;
      dotItems = boundDotItems(env.all(app));
    }
    if (!dotItems.length) { dotLayer?.clear(); return; }
    const spots = placeBindDots(dotItems, state);
    if (!spots.length) { dotLayer?.clear(); return; }
    if (!dotLayer) dotLayer = createBindDotLayer({ doc, onOpen: openBoundBlock });
    dotLayer.update(areaOf(state), spots);
    dotLayer.setHidden(OVERLAY_KEYS.some((k) => !!state[k]) || !!state.zenModeEnabled);
  };

  // Writes a block's string through the shared write limiter.
  const writeBlockString = async (uid, string) => {
    if (typeof env.api?.data?.block?.update !== "function") return false;
    await limiter.run(() => env.api.data.block.update({ block: { uid, string } }));
    return true;
  };

  const createBlockLimited = async ({ parentUid, order = "last", string, open }) => {
    if (typeof env.host?.createBlock === "function") {
      return limiter.run(() => env.host.createBlock({ parentUid, order, string, ...(open !== undefined ? { open } : {}) }));
    }
    const uid = env.api?.util?.generateUID?.() ?? `plx${Math.random().toString(36).slice(2, 8)}`;
    await limiter.run(() => env.api.data.block.create({
      location: { "parent-uid": parentUid, order },
      block: { uid, string, ...(open !== undefined ? { open } : {}) },
    }));
    return uid;
  };

  const deleteBlockLimited = async (uid) => {
    if (typeof env.host?.deleteBlock === "function") {
      return limiter.run(() => env.host.deleteBlock(uid));
    }
    await limiter.run(() => env.api.data.block.delete({ block: { uid } }));
    return true;
  };

  // Ensures the `Notes` child block exists under the drawing, under the drawing lock and write limiter.
  const ensureNotes = async (editor) => {
    const res = await withLock(lockName(env.host?.graphName?.() ?? "", editor.drawingUid), async () => {
      const children = pullSimple(editor.drawingUid)?.children ?? [];
      const found = notesBlockOf(children);
      if (found) return found.uid;
      return createBlockLimited({ parentUid: editor.drawingUid, order: "last", string: NOTES_TITLE });
    });
    if (!res.acquired) throw new Error("could not lock the drawing");
    return res.value;
  };

  // Updates the drawing block's "Refs in drawing" carrier immediately (through the write limiter).
  const syncCarrier = async (editor) => {
    const uid = editor?.drawingUid;
    if (!uid || typeof env.api?.data?.pull !== "function" || typeof env.api?.data?.block?.update !== "function") return false;
    try {
      const raw = env.api.data.pull("[:block/string]", [":block/uid", uid]);
      const string = raw?.[":block/string"];
      if (typeof string !== "string") return false;
      const next = withRefCarrier(string, drawingCarrierRefs(env.all(editor.app)));
      if (next == null || next === string) return false;
      await writeBlockString(uid, next);
      return true;
    } catch (error) {
      console.warn("[plexus] bind carrier update failed", error);
      return false;
    }
  };

  const liveById = (elements) => {
    const map = new Map();
    for (const x of elements) if (x && !x.isDeleted) map.set(x.id, x);
    return map;
  };

  // Remembers the label text of bound shapes so a later canvas-side change can be told from Plexus's own writes.
  const seedKnown = (elements, uids = null) => {
    const byId = liveById(elements);
    for (const el of elements) {
      if (!el || el.isDeleted || el.type !== "text" || !el.containerId) continue;
      const bind = readBind(byId.get(el.containerId));
      if (!bind || bind.label === "none" || (uids && !uids.has(bind.uid))) continue;
      known.set(el.id, rawText(el));
    }
  };

  // Applies pending block updates to bound shapes on the canvas (outside undo history by default).
  const syncScene = (editor, { onlyUids = null, ignoreTextUids = null, ignoreColourUids = null, undo = false, label = "Refresh bound shapes" } = {}) => {
    if (!editor?.app) return false;
    const elements = env.all(editor.app);
    const needed = onlyUids ? [...onlyUids] : boundUids(elements);
    if (!needed.length) return false;
    for (const uid of needed) {
      if (!blocks.has(uid)) {
        const pulled = pullBlock(uid);
        if (pulled) blocks.set(uid, pulled);
      }
    }
    const skipTextId = editor.app.state?.editingTextElement?.id ?? null;
    const plan = planBindSync(elements, blocks, {
      colourMap,
      measure: env.measure,
      newId: env.newId,
      skipTextId,
      onlyUids,
      ignoreTextUids,
      ignoreColourUids,
      lookup: pullLookup,
    });
    if (!plan.hasChanges) return false;
    const applied = env.apply(editor, label, (current) => {
      const fresh = planBindSync(current, blocks, {
        colourMap,
        measure: env.measure,
        newId: env.newId,
        skipTextId: editor.app.state?.editingTextElement?.id ?? null,
        onlyUids,
        ignoreTextUids,
        ignoreColourUids,
        lookup: pullLookup,
      });
      return applyBindSync(current, fresh);
    }, { undo });
    if (applied !== false) seedKnown(env.all(editor.app), new Set(needed));
    return applied !== false;
  };

  // ---- pull watches (deduplicated per bound uid, cleaned up on unmount) ----

  const unwatch = (uid) => {
    const handler = watches.get(uid);
    watches.delete(uid);
    blocks.delete(uid);
    pending.delete(uid);
    if (!handler) return;
    try { env.api?.data?.removePullWatch?.(BIND_WATCH_PATTERN, identOf(uid), handler); } catch (error) {
      console.warn("[plexus] bind removePullWatch failed", error);
    }
  };

  const onPullChange = (uid) => (_before, after) => {
    if (dead || !ed?.app) return;
    const next = normalizePulledBlock(after);
    if (!next) { blocks.delete(uid); return; }
    blocks.set(uid, next);

    const ignoreText = fence.isTextEcho(uid, next.string);
    const shapesForUid = boundShapes(env.all(ed.app)).filter((s) => readBind(s)?.uid === uid);
    const colourAttrs = [...new Set(shapesForUid.map((s) => readBind(s)?.colour).filter(Boolean))];
    let ignoreColour = false;
    if (colourAttrs.length > 0) {
      ignoreColour = colourAttrs.every((attrName) => {
        const attr = readOutlineAttribute(next, attrName);
        return attr ? fence.isAttrEcho(uid, attrName, attr.value) : false;
      });
    }

    // If this pull event is purely an echo of our own canvas write, suppress it completely.
    if (ignoreText && (colourAttrs.length === 0 || ignoreColour)) return;
    if (ignoreColour && shapesForUid.every((s) => readBind(s)?.label === "none")) return;
    if (ignoreColour && ignoreText) return;

    const prev = pending.get(uid);
    pending.set(uid, {
      ignoreText: prev ? prev.ignoreText && ignoreText : ignoreText,
      ignoreColour: prev ? prev.ignoreColour && ignoreColour : ignoreColour,
    });
    schedule();
  };

  const rewatch = (elements) => {
    if (typeof env.api?.data?.addPullWatch !== "function") return;
    const want = new Set(boundUids(elements));
    for (const uid of [...watches.keys()]) {
      if (!want.has(uid)) unwatch(uid);
    }
    for (const uid of want) {
      if (watches.has(uid)) continue;
      const handler = onPullChange(uid);
      try {
        env.api.data.addPullWatch(BIND_WATCH_PATTERN, identOf(uid), handler);
        watches.set(uid, handler);
      } catch (error) {
        console.warn("[plexus] bind addPullWatch failed", error);
      }
    }
  };

  const unwatchAll = () => {
    for (const uid of [...watches.keys()]) unwatch(uid);
    watches.clear();
    blocks.clear();
    pending.clear();
    known.clear();
    fence.clear();
  };

  // ---- two-way canvas text edit write-back ----

  const writeBackText = (editor, textEl) => {
    const elements = env.all(editor.app);
    const shape = elements.find((el) => el?.id === textEl.containerId && !el.isDeleted);
    const bind = readBind(shape);
    if (!bind || bind.label === "none") return;

    const currentBlock = pullBlock(bind.uid) ?? blocks.get(bind.uid);
    if (!currentBlock) return;
    const edited = rawText(textEl);
    const plan = planWriteBack(currentBlock.string, edited, { lookup: pullLookup });
    if (plan.refused) {
      env.toast("This block has formatting the shape cannot show. Edit it in Roam.");
      blocks.set(bind.uid, currentBlock);
      pending.set(bind.uid, { ignoreText: false, ignoreColour: true });
      schedule();
      return;
    }
    if (!plan.changed) return;

    fence.markText(bind.uid, plan.string);
    blocks.set(bind.uid, { ...currentBlock, string: plan.string });
    Promise.resolve(writeBlockString(bind.uid, plan.string)).catch((error) => {
      console.warn("[plexus] bind text write-back failed", error);
      env.toast("Could not save changes to the block", { kind: "error" });
    });
  };

  const handleEditFinished = (editor, finishedTextId) => {
    if (!editor?.app || !finishedTextId) return;
    const textEl = env.all(editor.app).find((el) => el?.id === finishedTextId);
    if (!textEl || textEl.isDeleted || textEl.type !== "text" || !textEl.containerId) return;
    known.set(textEl.id, rawText(textEl));
    writeBackText(editor, textEl);
  };

  // A bound label changed on the canvas without a text edit (script, agent, undo): write it back too.
  const scanCanvasEdits = (editor) => {
    const elements = env.all(editor.app);
    const byId = liveById(elements);
    for (const el of elements) {
      if (!el || el.isDeleted || el.type !== "text" || !el.containerId) continue;
      const bind = readBind(byId.get(el.containerId));
      if (!bind || bind.label === "none") continue;
      const now = rawText(el);
      if (!known.has(el.id)) { known.set(el.id, now); continue; }
      if (known.get(el.id) === now) continue;
      known.set(el.id, now);
      writeBackText(editor, el);
    }
  };

  // ---- frame tick ----

  const flush = () => {
    raf = null;
    if (dead || !ed?.app) return;
    const app = ed.app;
    const nowEditing = app.state?.editingTextElement?.id ?? null;
    if (nowEditing !== editingId) {
      const prev = editingId;
      editingId = nowEditing;
      if (prev) handleEditFinished(ed, prev);
    }
    if (!editingId && app.state?.isLoading !== true) scanCanvasEdits(ed);

    if (pending.size && !editingId) {
      const batch = [...pending.entries()];
      pending.clear();
      const onlyUids = new Set();
      const ignoreTextUids = new Set();
      const ignoreColourUids = new Set();
      for (const [uid, flags] of batch) {
        onlyUids.add(uid);
        if (flags.ignoreText) ignoreTextUids.add(uid);
        if (flags.ignoreColour) ignoreColourUids.add(uid);
      }
      syncScene(ed, { onlyUids, ignoreTextUids, ignoreColourUids, undo: false });
    }

    const elements = env.all(app);
    rewatch(elements);
    refreshDots();
  };

  function schedule() {
    if (raf != null || dead || !ed) return;
    raf = reqFrame(() => {
      try { flush(); } catch (error) { raf = null; console.warn("[plexus] bind tick failed", error); }
    });
  }

  const cancelLoadWait = () => {
    if (loadTimer != null) { clearT(loadTimer); loadTimer = null; }
  };

  const detach = () => {
    closePicker();
    cancelLoadWait();
    if (raf != null) { cancelFrame(raf); raf = null; }
    try { offScene?.(); } catch { /* gone */ }
    try { offScroll?.(); } catch { /* gone */ }
    offScene = null;
    offScroll = null;
    unwatchAll();
    dropDots();
    dotItems = [];
    dotSig = null;
    editingId = null;
    ed = null;
  };

  const attach = (editor) => {
    detach();
    if (!editor?.app) return;
    ed = editor;
    colourMap = readColourMap(editor.drawingUid);
    editingId = editor.app.state?.editingTextElement?.id ?? null;
    try { offScene = editor.app.onChangeEmitter?.on?.(schedule) ?? null; } catch { offScene = null; }
    try { offScroll = editor.app.onScrollChangeEmitter?.on?.(refreshDots) ?? null; } catch { offScroll = null; }

    let tries = 100;
    const onLoaded = () => {
      loadTimer = null;
      if (dead || ed !== editor) return;
      if (editor.app.state?.isLoading === true && tries-- > 0) {
        loadTimer = setT(onLoaded, 50);
        return;
      }
      const elements = env.all(editor.app);
      const bound = boundShapes(elements);
      if (bound.length) {
        for (const uid of boundUids(elements)) {
          const pulled = pullBlock(uid);
          if (pulled) blocks.set(uid, pulled);
        }
        syncScene(editor, { undo: false });
        seedKnown(env.all(editor.app));
        rewatch(env.all(editor.app));
      }
      refreshDots();
    };
    onLoaded();
  };

  const ctl = {
    limiter,
    fence,
    watches,
    blocks,
    get colourMap() { return colourMap; },
    setColourMap(next) { colourMap = next; },
    pullBlock,
    pullLookup,
    pullSimple,
    readColourMap,
    writeBlockString,
    createBlockLimited,
    deleteBlockLimited,
    ensureNotes,
    syncCarrier,
    syncScene,
    rewatch,
    unwatchAll,
    refreshDots,
    attach,
    detach,
    setPicker(h) { if (h && activePicker && activePicker !== h) closePicker(); activePicker = h; },
    closePicker,
    dispose() {
      dead = true;
      detach();
    },
  };

  if (!deps.fresh) controllers.set(env, ctl);
  return ctl;
}

// ---- commands ----

export function commands(env, deps = {}) {
  const ctl = deps.controller ?? controller(env, deps);

  const guarded = (fn) => async (...args) => {
    try { return await fn(...args); } catch (error) {
      console.warn("[plexus] bind command failed", error);
      env.toast("Could not update the bound block", { kind: "error" });
      return undefined;
    }
  };

  const getTargets = (ed, { requireBound = false } = {}) => {
    const found = bindTargets(env.all(ed.app), env.selected(ed.app), { requireBound });
    if (!found.targets.length) {
      env.toast(found.locked ? "Those shapes are locked" : requireBound ? "Select a bound shape first" : "Select a shape first");
      return null;
    }
    return found.targets;
  };

  // 1. Bind shape to block…
  const bindExisting = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = getTargets(ed);
    if (!shapes) return;

    let uid = null;
    let labelMode = "text";
    let colourAttr = DEFAULT_ATTR;

    if (env.scripted?.()) {
      const values = await env.form({
        title: "Bind shape to block",
        submitLabel: "Bind",
        fields: [
          { key: "uid", type: "text", label: "Block uid", value: "" },
          { key: "label", type: "select", label: "Label", value: "text", options: [{ value: "text", label: "Follow block text" }, { value: "none", label: "Keep shape text" }] },
          { key: "colour", type: "text", label: "Colour attribute", value: DEFAULT_ATTR, hint: "Leave blank to keep shape colours" },
        ],
      });
      if (!values) return;
      uid = unwrapUid(values.uid);
      if (!uid) return env.toast("Enter a valid block uid");
      labelMode = values.label === "none" ? "none" : "text";
      colourAttr = String(values.colour ?? "").trim() ? cleanAttrName(values.colour) : null;
    } else {
      const picked = await pickBlock(env, ed, (h) => ctl.setPicker(h));
      if (!picked) return;
      uid = picked.uid;
    }

    const block = ctl.pullBlock(uid);
    if (!block) return env.toast("That block was not found");
    ctl.blocks.set(uid, block);
    ctl.setColourMap(ctl.readColourMap(ed.drawingUid));

    const ids = shapes.map((s) => s.id);
    const idSet = new Set(ids);
    const ok = env.apply(ed, "Bind shape to block", (current) => {
      const bound = current.map((el) => (idSet.has(el?.id) ? (withBind(el, { uid, label: labelMode, colour: colourAttr }) ?? el) : el));
      const plan = planBindSync(bound, ctl.blocks, {
        colourMap: ctl.colourMap,
        measure: env.measure,
        newId: env.newId,
        onlyUids: new Set([uid]),
        lookup: ctl.pullLookup,
      });
      return applyBindSync(bound, plan);
    }, { select: ids });

    if (ok === false) return;
    ctl.rewatch(env.all(ed.app));
    ctl.refreshDots();
    env.toast(`Bound ${plural(shapes.length, "shape")} to block`);
  });

  // 2. Make block from shape
  const makeBlock = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = getTargets(ed);
    if (!shapes) return;
    const shape = shapes[0];
    const text = safeBlockString(shapeText(env.all(ed.app), shape));
    const notesUid = await ctl.ensureNotes(ed);
    const uid = await ctl.createBlockLimited({ parentUid: notesUid, order: "last", string: text });
    if (!isValidUid(uid)) return env.toast("Could not create the block", { kind: "error" });

    ctl.blocks.set(uid, { uid, string: text, time: Date.now(), children: [] });
    ctl.setColourMap(ctl.readColourMap(ed.drawingUid));
    ctl.fence.markText(uid, text);

    const ok = env.apply(ed, "Make block from shape", (current) => {
      const bound = current.map((el) => (el?.id === shape.id ? (withBind(el, { uid, label: "text", colour: DEFAULT_ATTR }) ?? el) : el));
      const plan = planBindSync(bound, ctl.blocks, {
        colourMap: ctl.colourMap,
        measure: env.measure,
        newId: env.newId,
        onlyUids: new Set([uid]),
        lookup: ctl.pullLookup,
      });
      return applyBindSync(bound, plan);
    }, { select: [shape.id] });

    if (ok === false) return env.toast(`Block created under ${NOTES_TITLE}, but the shape was not bound`);
    ctl.rewatch(env.all(ed.app));
    ctl.refreshDots();
    env.toast(`Created block under ${NOTES_TITLE} and bound shape`);
  });

  // 3. Set status…
  const setStatus = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = getTargets(ed, { requireBound: true });
    if (!shapes) return;

    const cmap = ctl.readColourMap(ed.drawingUid);
    ctl.setColourMap(cmap);
    const primaryAttr = readBind(shapes[0])?.colour || DEFAULT_ATTR;
    let currentVal = null;
    if (shapes.length === 1) {
      const b = ctl.pullBlock(readBind(shapes[0]).uid);
      if (b) currentVal = readOutlineAttribute(b, primaryAttr)?.value ?? null;
    }

    const items = statusMenuItems(cmap, currentVal);
    if (!items.length) return env.toast("No status values in this drawing's colour map");
    const chosen = await env.pick({ title: `Set ${primaryAttr}`, items });
    if (!chosen) return;

    const uidAttrPairs = new Map();
    for (const s of shapes) {
      const b = readBind(s);
      if (b && !uidAttrPairs.has(b.uid)) uidAttrPairs.set(b.uid, b.colour || DEFAULT_ATTR);
    }

    for (const [uid, attrName] of uidAttrPairs) {
      const block = ctl.pullBlock(uid);
      if (!block) continue;
      const plan = planStatusWrite(block.children, attrName, chosen.id);
      ctl.fence.markAttr(uid, attrName, chosen.id);
      if (plan.action === "update") {
        await ctl.writeBlockString(plan.uid, plan.string);
      } else if (plan.action === "create") {
        await ctl.createBlockLimited({ parentUid: uid, order: "last", string: plan.string });
      }
      const refreshed = ctl.pullBlock(uid);
      if (refreshed) ctl.blocks.set(uid, refreshed);
      else {
        const nextKids = plan.action === "update"
          ? block.children.map((c) => (c.uid === plan.uid ? { ...c, string: plan.string } : c))
          : plan.action === "create"
            ? [...block.children, { uid: "", string: plan.string, order: block.children.length }]
            : block.children;
        ctl.blocks.set(uid, { ...block, children: nextKids });
      }
    }

    const col = colourForValue(chosen.id, cmap);
    const idSet = new Set(shapes.map((s) => s.id));
    env.apply(ed, `Set ${primaryAttr}`, (current) => {
      const patches = new Map();
      for (const el of current) {
        if (!idSet.has(el?.id)) continue;
        const b = readBind(el);
        if (!b) continue;
        let nextEl = el;
        if (!b.colour) nextEl = withBind(nextEl, { ...b, colour: DEFAULT_ATTR }) ?? nextEl;
        if (col && (nextEl.backgroundColor !== col.fill || nextEl.strokeColor !== col.stroke)) {
          nextEl = bump(nextEl, { backgroundColor: col.fill, strokeColor: col.stroke });
        }
        if (nextEl !== el) patches.set(el.id, nextEl);
      }
      return patches.size ? replaceById(current, patches) : current;
    }, { select: [...idSet] });

    ctl.refreshDots();
    env.toast(`Set ${primaryAttr} to ${chosen.id}`);
  });

  // 4. Unbind shape
  const unbind = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = getTargets(ed, { requireBound: true });
    if (!shapes) return;
    const idSet = new Set(shapes.map((s) => s.id));
    const ok = env.apply(ed, "Unbind shape", (current) => {
      const patches = new Map();
      for (const el of current) {
        if (!idSet.has(el?.id)) continue;
        const next = withoutBind(el);
        if (next) patches.set(el.id, next);
      }
      return patches.size ? replaceById(current, patches) : current;
    }, { select: [...idSet] });
    if (ok === false) return;
    ctl.rewatch(env.all(ed.app));
    ctl.refreshDots();
    env.toast(`Unbound ${plural(shapes.length, "shape")}`);
  });

  // 5. Bind selection to blocks… (one fromMarkdown write for all shapes)
  const bindMany = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = getTargets(ed);
    if (!shapes) return;
    if (shapes.length > BIND_MANY_CAP) return env.toast(`Select at most ${BIND_MANY_CAP} shapes`);

    const prev = last.get("many") ?? {};
    const values = await env.form({
      title: shapes.length === 1 ? "Bind shape to new block" : `Bind ${shapes.length} shapes to blocks`,
      submitLabel: "Bind shapes",
      fields: [
        {
          key: "dest", label: "Put the blocks", type: "select", value: prev.dest ?? "notes",
          options: [{ value: "notes", label: `Under ${NOTES_TITLE} of this drawing` }, { value: "page", label: "On a page" }],
        },
        { key: "page", label: "Page title", type: "text", value: prev.page ?? "", hint: "Used when the blocks go on a page" },
        { key: "colour", label: "Colour attribute", type: "text", value: prev.colour ?? DEFAULT_ATTR, hint: "Leave blank to keep shape colours" },
      ],
    });
    if (!values) return;
    const colourAttr = String(values.colour ?? "").trim() ? cleanAttrName(values.colour) : null;
    last.set("many", { dest: values.dest, page: values.page, colour: colourAttr ?? "" });

    let parentUid;
    let place;
    if (values.dest === "page") {
      const title = cleanTitle(values.page);
      if (!title) return env.toast("Enter a page title");
      parentUid = await ctl.limiter.run(() => env.host.ensurePage(title));
      place = `[[${title}]]`;
    } else {
      parentUid = await ctl.ensureNotes(ed);
      place = NOTES_TITLE;
    }

    const scene = env.all(ed.app);
    const entries = shapes.map((s, i) => ({ shape: s, text: shapeText(scene, s), fallback: `Shape ${i + 1}` }));
    const markdown = formatBindBlocksMarkdown(entries);

    let createdUids = [];
    if (typeof env.api?.data?.block?.fromMarkdown === "function") {
      const beforeChildren = ctl.pullSimple(parentUid)?.children ?? [];
      const beforeSet = new Set(beforeChildren.map((c) => c.uid));
      const res = await ctl.limiter.run(
        () => env.api.data.block.fromMarkdown({
          location: { "parent-uid": parentUid, order: beforeChildren.length },
          "markdown-string": markdown,
        }),
        {
          alreadyLanded: () => {
            const after = (ctl.pullSimple(parentUid)?.children ?? []).filter((c) => !beforeSet.has(c.uid));
            return after.length >= entries.length
              ? { landed: true, value: { uids: after.slice(0, entries.length).map((c) => c.uid) } }
              : { landed: false };
          },
        },
      );
      if (Array.isArray(res?.uids) && res.uids.length >= entries.length) {
        createdUids = res.uids.slice(0, entries.length).map(String);
      } else {
        createdUids = (ctl.pullSimple(parentUid)?.children ?? [])
          .filter((c) => !beforeSet.has(c.uid))
          .slice(0, entries.length)
          .map((c) => c.uid);
      }
    } else {
      for (const e of entries) {
        const uid = await ctl.createBlockLimited({ parentUid, order: "last", string: safeBlockString(e.text) || e.fallback });
        createdUids.push(uid);
      }
    }

    const pairs = [];
    for (let i = 0; i < entries.length; i++) {
      const uid = createdUids[i];
      if (!isValidUid(uid)) continue;
      pairs.push({ shape: entries[i].shape, uid, text: entries[i].text || entries[i].fallback });
      ctl.blocks.set(uid, ctl.pullBlock(uid) ?? { uid, string: entries[i].text || entries[i].fallback, time: Date.now(), children: [] });
      ctl.fence.markText(uid, ctl.blocks.get(uid).string);
    }
    if (!pairs.length) return env.toast("Could not create the blocks", { kind: "error" });

    const uidByShape = new Map(pairs.map((p) => [p.shape.id, p.uid]));
    ctl.setColourMap(ctl.readColourMap(ed.drawingUid));
    const ok = env.apply(ed, "Bind selection to blocks", (current) => {
      const bound = current.map((el) => {
        const uid = uidByShape.get(el?.id);
        return uid ? (withBind(el, { uid, label: "text", colour: colourAttr }) ?? el) : el;
      });
      const plan = planBindSync(bound, ctl.blocks, {
        colourMap: ctl.colourMap,
        measure: env.measure,
        newId: env.newId,
        onlyUids: new Set(pairs.map((p) => p.uid)),
        lookup: ctl.pullLookup,
      });
      return applyBindSync(bound, plan);
    }, { select: pairs.map((p) => p.shape.id) });

    if (ok === false) return env.toast(`Created ${plural(pairs.length, "block")} in ${place}, but the shapes were not bound`);
    ctl.rewatch(env.all(ed.app));
    ctl.refreshDots();
    env.toast(`Bound ${plural(pairs.length, "shape")} to new blocks in ${place}`);
  });

  // 6. Bound shape options…
  const bindOptions = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = getTargets(ed, { requireBound: true });
    if (!shapes) return;
    const first = readBind(shapes[0]);
    const values = await env.form({
      title: "Bound shape options",
      submitLabel: "Save",
      fields: [
        {
          key: "label", label: "Label", type: "select", value: first.label,
          options: [{ value: "text", label: "Follow block text" }, { value: "none", label: "Keep shape text" }],
        },
        {
          key: "colour", label: "Colour attribute", type: "text", value: first.colour ?? "",
          hint: "Attribute name (e.g. Status); leave blank to keep shape colours",
        },
      ],
    });
    if (!values) return;
    const labelMode = values.label === "none" ? "none" : "text";
    const rawColour = String(values.colour ?? "").trim();
    const colourAttr = rawColour ? cleanAttrName(rawColour) : null;
    if (rawColour && !colourAttr) return env.toast("Enter a plain attribute name");

    const idSet = new Set(shapes.map((s) => s.id));
    const uids = new Set(shapes.map((s) => readBind(s)?.uid).filter(Boolean));
    for (const uid of uids) {
      const b = ctl.pullBlock(uid);
      if (b) ctl.blocks.set(uid, b);
    }
    ctl.setColourMap(ctl.readColourMap(ed.drawingUid));
    const ok = env.apply(ed, "Bound shape options", (current) => {
      const updated = current.map((el) => {
        if (!idSet.has(el?.id)) return el;
        const b = readBind(el);
        return b ? (withBind(el, { uid: b.uid, label: labelMode, colour: colourAttr }) ?? el) : el;
      });
      const plan = planBindSync(updated, ctl.blocks, {
        colourMap: ctl.colourMap,
        measure: env.measure,
        newId: env.newId,
        onlyUids: uids,
        lookup: ctl.pullLookup,
      });
      return applyBindSync(updated, plan);
    }, { select: [...idSet] });
    if (ok !== false) {
      ctl.refreshDots();
      env.toast("Updated bound shape options");
    }
  });

  // 7. Status colours… (drawing option)
  const editStatusColours = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const state = readStatusColoursOption(ctl.pullSimple, ed.drawingUid, { nested: true });
    const currentOpt = state?.value ?? "";
    const values = await env.form({
      title: "Status colours",
      submitLabel: "Save",
      fields: [
        {
          key: "map",
          label: "Value to colour map",
          type: "text",
          value: currentOpt || formatColourMap(effectiveColourMap().entries),
          hint: "Pairs like Done=green, Waiting=purple, Blocked=red. Blank resets defaults",
        },
      ],
    });
    if (!values) return;
    const raw = String(values.map ?? "").trim();
    const plan = planStatusColoursOption(state, raw || null);
    if (plan.action === "refuse") return env.toast(plan.reason, { kind: "error" });

    if (plan.action === "create-meta") {
      const metaUid = await ctl.createBlockLimited({ parentUid: ed.drawingUid, order: "last", string: META_STRING, open: false });
      await ctl.createBlockLimited({ parentUid: metaUid, order: "last", string: plan.child });
    } else if (plan.action === "create") {
      await ctl.createBlockLimited({ parentUid: plan.parentUid, order: "last", string: plan.string });
    } else if (plan.action === "update") {
      await ctl.writeBlockString(plan.uid, plan.string);
    } else if (plan.action === "delete") {
      for (const uid of plan.uids) await ctl.deleteBlockLimited(uid);
      if (plan.deleteMeta) await ctl.deleteBlockLimited(plan.deleteMeta);
    }

    ctl.setColourMap(effectiveColourMap(raw || null));
    ctl.syncScene(ed, { undo: true, label: "Apply status colours" });
    env.toast(raw ? "Status colours saved for this drawing" : "Status colours reset to defaults");
  });

  return [
    {
      id: "bind-existing",
      label: "Bind shape to block…",
      keywords: ["live", "bind", "block", "link", "data", "sync", "status"],
      when: { min: 1 },
      hint: "Binds the selected shape to an existing Roam block",
      run: bindExisting,
    },
    {
      id: "make-block",
      label: "Make block from shape",
      keywords: ["live", "bind", "create", "new block", "notes", "sync"],
      when: { min: 1 },
      hint: "Creates a block under Notes from the shape and binds it",
      run: makeBlock,
    },
    {
      id: "set-status",
      label: "Set status…",
      keywords: ["live", "bind", "status", "attribute", "colour", "color", "done", "todo", "blocked"],
      when: { min: 1, match: hasBound },
      hint: "Sets the status attribute on the bound block",
      run: setStatus,
    },
    {
      id: "unbind",
      label: "Unbind shape",
      keywords: ["live", "bind", "detach", "unlink", "remove", "block"],
      when: { min: 1, match: hasBound },
      hint: "Removes the block binding from the selected shapes",
      run: unbind,
    },
    {
      id: "bind-many",
      label: "Bind selection to blocks…",
      keywords: ["live", "bind", "batch", "many", "blocks", "notes"],
      when: { min: 1 },
      hint: "Creates a block for each selected shape and binds them",
      run: bindMany,
    },
    {
      id: "bind-options",
      label: "Bound shape options…",
      keywords: ["live", "bind", "attribute", "label", "colour", "color"],
      when: { min: 1, match: hasBound },
      hint: "Sets label sync and colour attribute on bound shapes",
      run: bindOptions,
    },
    {
      id: "status-colours",
      label: "Status colours…",
      keywords: ["live", "bind", "status", "colour", "color", "map", "options"],
      when: "any",
      hint: "Customises the value-to-colour map for this drawing",
      run: editStatusColours,
    },
  ];
}

export function setup(env) {
  if (typeof env.onEditorOpen !== "function") return () => {};
  const ctl = controller(env);
  const offOpen = env.onEditorOpen((editor) => ctl.attach(editor));
  const offClose = env.onEditorClose?.(() => ctl.detach());
  return () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    ctl.dispose();
    controllers.delete(env);
    last.clear();
  };
}
