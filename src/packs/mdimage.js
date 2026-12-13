// Markdown images: a Roam block (with its children) drawn on the canvas as an SVG picture that keeps a link to the
// block. While a drawing is open, a pull watch on each source block (and the blocks it references) redraws the picture
// 150 ms after the block changes anywhere in Roam. "Edit markdown image…" (or Enter, or the selection bar) opens the
// Markdown image tab of the side panel: Roam's own editor for the block plus the style controls. Formulas draw through
// Roam's KaTeX (or Plexus Extras when chosen); tables draw as a grid. A picture swaps to the live embed card of the same
// block and back.
// Graph writes happen only through Roam's own editor in the panel, or the scripted Edit command.
import { bump, newElement, replaceById } from "../model/elements.js";
import { baseElement, embedCardLabel, makeEmbedAnchor, parseEmbedRef } from "../model/embeds.js";
import { isRoamCard } from "../model/embed-tools.js";
import { svgToDataURL } from "../model/svg-to-elements.js";
import { MD_PALETTES, MD_WIDTH, mathIn, mdPlainText, renderBlockSvg } from "../model/md-render.js";
import {
  MD_MAX_WIDTH, MD_MIN_WIDTH, clampedWidth, isMdImage, mdImagesIn, mdMeta, mdTreePattern, readMdTree, readStyle,
  readWidth, refUids, refreshPatch, treeHash,
} from "../model/md-image.js";
import { DEFAULT_LOOK, MD_BORDERS, MD_FONTS, embedRefOf, lookOf, readDefaults, readLook, renderOpts, styleOfLook, swapMemo, writeDefaults } from "../model/md-style.js";
import { createMathCache, mathLookup, mathMark, pendingMath, renderMath } from "../model/md-math.js";
import { latexEngine, noRenderer } from "../model/latex-api.js";
import { roamTexOf } from "../host/roam-katex.js";
import { openEmbedPicker } from "../view/embed-picker.js";
import { openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";
import { MD_TAB_ID, createMdPanelTab } from "../view/md-panel.js";
import { selectionSignal } from "./selectionbar.js";
import { NOTES_TITLE, notesBlockOf, safeBlockString } from "../model/card-tools.js";
import { referenceOf } from "../model/link-tools.js";
import { findTokens } from "../model/tokens.js";
import { rawText } from "../model/raw-text.js";
import { lockName, withLock } from "../host/locks.js";

export const id = "mdimage";
export const group = "Embeds";

const memory = new Map();
const STYLE_OPTIONS = [{ value: "plain", label: "Plain" }, { value: "card", label: "Card" }];
const WHEN_ONE = { min: 1, max: 1, types: ["image"], match: isMdImage };
const WHEN_CARD = { min: 1, max: 1, types: ["rectangle"], match: isRoamCard };
const GONE = "The source block is gone";
export const WATCH_DEBOUNCE_MS = 150;
export const WATCH_CAP = 200;
const WATCH_PATTERN = "[:block/uid :block/string :block/heading :block/order :node/title {:block/children ...}]";
const REF_WATCH_PATTERN = "[:block/uid :block/string :node/title]";
const MATH = createMathCache();
const controllers = new WeakMap();
let picker = null;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Canvas measurer with a small cache; a character estimate when there is no canvas (tests, a cold document).
function makeMeasure(env) {
  let ctx;
  const cache = new Map();
  return (text, font) => {
    const key = `${font}\u0000${text}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    if (ctx === undefined) {
      try { ctx = env.doc?.createElement?.("canvas")?.getContext?.("2d") ?? null; } catch { ctx = null; }
    }
    let w = NaN;
    if (ctx) {
      try { ctx.font = font; w = ctx.measureText(text).width; } catch { w = NaN; }
    }
    if (!Number.isFinite(w)) w = String(text).length * (parseFloat(/(\d+(\.\d+)?)px/.exec(font)?.[1]) || 14) * 0.55;
    if (cache.size > 5000) cache.clear();
    cache.set(key, w);
    return w;
  };
}

function pull(env, pattern, uid) {
  const fn = env.api?.data?.pull;
  if (typeof fn !== "function") return null;
  try { return fn.call(env.api.data, pattern, [":block/uid", uid]); } catch (error) { console.warn("[plexus] markdown image pull failed", error); return null; }
}

function readSource(env, uid) {
  const tree = readMdTree(pull(env, mdTreePattern(), uid));
  if (!tree) return null;
  const refs = new Map();
  for (const ref of refUids(tree)) {
    const raw = pull(env, "[:block/string :node/title]", ref);
    const text = raw?.[":block/string"] ?? raw?.[":node/title"];
    if (typeof text === "string") refs.set(ref, text);
  }
  return { tree, refs, hash: treeHash(tree, refs) };
}

// The formula renderer when formulas can be drawn now (Roam's KaTeX, or Plexus Extras when chosen and allowed), else
// the reason as one sentence. Never opens UI.
function mathNow(env) {
  try {
    const engine = latexEngine(env.win, { roam: roamTexOf(env.win, env.api), choice: env.settings?.()?.texRenderer });
    return engine.available() ? { engine } : { error: noRenderer(env.win).message };
  } catch (error) { return { error: String(error?.message || error) }; }
}

const mathColor = (look) => look.color || MD_PALETTES.light.text;
const resolver = (source) => (uid) => source.refs.get(uid) ?? null;
const formulasOf = (source, look) => mathIn(source.tree, { resolveRef: resolver(source), size: look.size });

// The stored change hash: the block's hash plus a mark for its formulas (see mathMark).
function hashFor(env, source, look) {
  const formulas = formulasOf(source, look);
  if (!formulas.length) return source.hash;
  return `${source.hash}${mathMark(formulas, MATH, mathColor(look), !!mathNow(env).engine)}`;
}

// Draws every formula of the source not drawn yet. Resolves true when something new was drawn.
async function warmMath(env, source, look) {
  const formulas = formulasOf(source, look);
  if (!formulas.length || !pendingMath(formulas, MATH, mathColor(look)).length) return false;
  const { engine } = mathNow(env);
  if (!engine) return false;
  return (await renderMath(engine, formulas, MATH, mathColor(look))) > 0;
}

function draw(source, { width, look, measure }) {
  const l = readLook(look);
  return renderBlockSvg(source.tree, { ...renderOpts(l), width, measure, resolveRef: resolver(source), math: mathLookup(MATH, mathColor(l)) });
}

function addRender(env, ed, render) {
  const fileId = env.newId();
  const ok = env.addFiles(ed, [{ id: fileId, dataURL: svgToDataURL(render.svg), mimeType: "image/svg+xml", created: Date.now() }]);
  return ok ? fileId : null;
}

// What a stored image keeps: a 0.37/0.38 image keeps its old shape (no look) until someone changes its style.
const storedLook = (md) => (md?.look ? lookOf(md) : undefined);

function closePicker() {
  const handle = picker;
  picker = null;
  try { handle?.close?.(); } catch (error) { console.warn("[plexus] markdown picker close failed", error); }
}

const PICK_KINDS = new Set(["block", "page", "today", "date"]);
const NO_DAILY = "That daily page has no blocks yet";

function pageUidByTitle(env, title) {
  const fn = env.api?.data?.pull;
  if (typeof fn !== "function" || !title) return null;
  try { return fn.call(env.api.data, "[:block/uid]", [":node/title", title])?.[":block/uid"] ?? null; } catch (error) {
    console.warn("[plexus] markdown page lookup failed", error);
    return null;
  }
}

// The uid behind a picked row. A daily page row may come without a uid (by title), Today by date; nothing is created.
// Returns { uid } or { toast }.
function resolvePick(env, got) {
  if (got.kind === "block") return got.uid ? { uid: got.uid } : { toast: "Pick a block or a page" };
  if (got.kind === "today") {
    let uid = null;
    try { uid = env.api?.util?.dateToPageUid?.(new Date()) ?? null; } catch { uid = null; }
    if (!uid) {
      let title = null;
      try { title = env.api?.util?.dateToPageTitle?.(new Date()) ?? null; } catch { title = null; }
      uid = pageUidByTitle(env, title);
    }
    return uid && pull(env, "[:node/title]", uid)?.[":node/title"] != null ? { uid } : { toast: NO_DAILY };
  }
  if (got.uid) return { uid: got.uid };
  const uid = pageUidByTitle(env, got.title);
  return uid ? { uid } : { toast: got.kind === "date" || got.title ? NO_DAILY : "Pick a block or a page" };
}

// Opens the block search the Embed command uses. Resolves { uid, kind, title } or null.
function pickSource(env, ed) {
  const open = typeof env.pickBlock === "function" ? env.pickBlock : openEmbedPicker;
  const refocus = () => { try { ed.el?.focus?.({ preventScroll: true }); } catch { /* best effort */ } };
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; resolve(value); } };
    let rect = { left: 100, top: 100, width: 0 };
    try { rect = ed.el?.getBoundingClientRect?.() ?? rect; } catch { /* keep the default */ }
    const anchorRect = { left: rect.left + Math.max(0, (rect.width - 400) / 2), top: rect.top + 80, bottom: rect.top + 80 };
    try {
      closePicker();
      picker = open({
        doc: env.doc, api: env.api, anchorRect, zIndex: 0, title: "Markdown image from block", placeholder: "Search blocks and pages",
        onPick: (got) => { picker = null; refocus(); finish(got && PICK_KINDS.has(got.kind) ? { uid: got.uid ?? null, kind: got.kind, title: got.title ?? null } : { invalid: true }); },
        onClose: ({ picked } = {}) => { if (!picked) { picker = null; refocus(); finish(null); } },
      }) ?? null;
      if (!picker) finish(null);
    } catch (error) {
      console.warn("[plexus] markdown picker failed", error);
      finish(null);
    }
  });
}

// Redraws every unlocked markdown image whose block changed (only those whose uid is in `only`, when given). One write
// when something changed, none otherwise. `quiet` (the refresh on open and on a block change) writes without an undo
// step. Formulas not drawn yet are drawn by the formula renderer afterwards, then the images redraw once more, quietly.
export function refreshScene(env, ed, { measure = makeMeasure(env), quiet = false, only = null } = {}) {
  const images = mdImagesIn(env.all(ed.app)).filter((el) => !el.locked && (!only || only.has(mdMeta(el).uid)));
  if (!images.length) return { updated: 0, missing: 0, total: 0 };
  const patches = new Map();
  const warm = [];
  let missing = 0;
  for (const el of images) {
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) { missing++; continue; }
    const look = lookOf(md);
    const hash = hashFor(env, source, look);
    if (hash.endsWith("-")) warm.push({ source, look, uid: md.uid });
    if (hash === md.hash) continue;
    const render = draw(source, { width: clampedWidth(md.width ?? MD_WIDTH), look, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) continue;
    patches.set(el.id, refreshPatch(el, { fileId, render, uid: md.uid, hash, style: readStyle(md.style), look: storedLook(md) }));
  }
  if (patches.size) {
    env.apply(ed, "Refresh markdown images", (current) => replaceById(current, new Map(current.filter((el) => patches.has(el.id)).map((el) => [el.id, bump(el, patches.get(el.id))]))), quiet ? { undo: false } : undefined);
  }
  if (warm.length) {
    Promise.all(warm.map((w) => warmMath(env, w.source, w.look))).then((drawn) => {
      if (!drawn.some(Boolean) || env.editor?.()?.app !== ed.app) return;
      refreshScene(env, ed, { measure, quiet: true, only: new Set(warm.map((w) => w.uid)) });
    }).catch((error) => console.warn("[plexus] markdown formulas failed", error));
  }
  return { updated: patches.size, missing, total: images.length };
}

// ---- the controller: panel, watches and the swap, one per env -----------------------------------------------------

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;
  const measure = makeMeasure(env);
  const win = env.win;
  const setT = (fn, ms) => (win?.setTimeout ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
  const clearT = (t) => (win?.clearTimeout ? win.clearTimeout(t) : clearTimeout(t));
  const raf = (fn) => (typeof win?.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : setT(fn, 16));
  const caf = (t) => (typeof win?.cancelAnimationFrame === "function" ? win.cancelAnimationFrame(t) : clearT(t));

  let target = null;
  let unregister = null;
  let offSelection = null;
  let live = null;
  let watchedApp = null;
  const watches = new Map();
  const pending = new Set();
  let flushTimer = null;
  let dead = false;

  const liveEls = (ed) => env.all(ed.app).filter((el) => !el.isDeleted);
  const targetEl = (ed) => (target && ed ? liveEls(ed).find((el) => el.id === target && isMdImage(el)) ?? null : null);

  // ---- pull watches: every source block and the blocks it references, while the drawing is open
  const api = () => env.api?.data;
  const unwatch = (key) => {
    const w = watches.get(key);
    if (!w) return;
    watches.delete(key);
    try { api()?.removePullWatch?.(w.pattern, w.ident, w.cb); } catch (error) { console.warn("[plexus] removePullWatch failed", error); }
  };
  const unwatchAll = () => { for (const key of [...watches.keys()]) unwatch(key); watchedApp = null; pending.clear(); if (flushTimer != null) { clearT(flushTimer); flushTimer = null; } };
  const flush = () => {
    flushTimer = null;
    if (dead || !pending.size) return;
    const ed = env.editor?.();
    if (!ed || ed.app !== watchedApp || ed.app?.state?.viewModeEnabled === true) { pending.clear(); return; }
    const only = new Set(pending);
    pending.clear();
    try { refreshScene(env, ed, { measure, quiet: true, only }); } catch (error) { console.warn("[plexus] markdown live redraw failed", error); }
    syncPanel();
  };
  const schedule = (uids) => {
    for (const uid of uids) pending.add(uid);
    if (flushTimer != null) clearT(flushTimer);
    flushTimer = setT(flush, WATCH_DEBOUNCE_MS);
  };
  const addWatch = (key, pattern, uid, owners) => {
    const known = watches.get(key);
    if (known) { known.owners = owners; return; }
    const data = api();
    if (typeof data?.addPullWatch !== "function" || watches.size >= WATCH_CAP) return;
    const w = { pattern, ident: `[:block/uid "${uid.replace(/["\\]/g, "")}"]`, owners, cb: null };
    w.cb = () => { if (!dead) schedule(w.owners); };
    try { data.addPullWatch(w.pattern, w.ident, w.cb); watches.set(key, w); } catch (error) { console.warn("[plexus] addPullWatch failed", error); }
  };
  // Brings the watches in line with the markdown images in the drawing. Linear in the scene.
  const watchScene = (ed) => {
    if (dead || !ed?.app) return;
    if (watchedApp && watchedApp !== ed.app) unwatchAll();
    watchedApp = ed.app;
    const wanted = new Map();
    const refOwners = new Map();
    for (const el of mdImagesIn(env.all(ed.app))) {
      const uid = mdMeta(el).uid;
      if (wanted.has(`b:${uid}`)) continue;
      wanted.set(`b:${uid}`, uid);
    }
    if (!wanted.size) { unwatchAll(); return; }
    for (const uid of wanted.values()) {
      const tree = readMdTree(pull(env, mdTreePattern(), uid));
      for (const ref of tree ? refUids(tree) : []) {
        if (!refOwners.has(ref)) refOwners.set(ref, new Set());
        refOwners.get(ref).add(uid);
      }
    }
    for (const key of [...watches.keys()]) {
      if (key.startsWith("b:") ? !wanted.has(key) : !refOwners.has(key.slice(2))) unwatch(key);
    }
    for (const [key, uid] of wanted) addWatch(key, WATCH_PATTERN, uid, new Set([uid]));
    for (const [ref, owners] of refOwners) addWatch(`r:${ref}`, REF_WATCH_PATTERN, ref, owners);
  };

  // ---- the panel
  const panelState = () => {
    const ed = env.editor?.();
    const el = targetEl(ed);
    if (!el) return null;
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) return null;
    const look = lookOf(md);
    let mathNote = null;
    if (formulasOf(source, look).length) {
      const { error } = mathNow(env);
      if (error) mathNote = `Formulas show as text. ${error}`;
    }
    return { uid: md.uid, page: source.tree.page, title: source.tree.page ? source.tree.string : "", width: clampedWidth(md.width ?? MD_WIDTH), look, mathNote };
  };

  // Redraws the target with a new width or look. `commit` makes one undo step; live changes (slider drag) write
  // without one, at most once a frame.
  const writeStyle = (patch, commit) => {
    const ed = env.editor?.();
    const el = targetEl(ed);
    if (!el) return false;
    if (el.locked) { env.toast("That image is locked"); return false; }
    const md = mdMeta(el);
    const oldWidth = clampedWidth(md.width ?? MD_WIDTH);
    const width = patch.width == null ? oldWidth : readWidth(patch.width);
    if (width == null) return false;
    const look = readLook({ ...lookOf(md), ...(patch.look ?? {}) });
    const source = readSource(env, md.uid);
    if (!source) { env.toast(GONE); return false; }
    const render = draw(source, { width, look, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) { env.toast("Could not add the image file"); return false; }
    const next = refreshPatch(el, { fileId, render, uid: md.uid, hash: hashFor(env, source, look), style: styleOfLook(look), look, oneToOne: width !== oldWidth });
    env.apply(ed, "Style markdown image", (current) => replaceById(current, new Map(current.filter((e) => e.id === el.id).map((e) => [e.id, bump(e, next)]))), { undo: commit });
    warmMath(env, source, look).then((drawn) => { if (drawn && !dead) writeStyle({}, false); }).catch(() => {});
    return true;
  };
  const onStyle = (patch, { commit = true } = {}) => {
    if (commit) {
      if (live) { caf(live.handle); live = null; }
      writeStyle(patch, true);
      syncPanel();
      return;
    }
    if (live) { live.patch = { width: patch.width ?? live.patch.width, look: { ...live.patch.look, ...(patch.look ?? {}) } }; return; }
    live = { patch: { width: patch.width, look: { ...(patch.look ?? {}) } }, handle: null };
    live.handle = raf(() => { const p = live?.patch; live = null; if (p && !dead) writeStyle(p, false); });
  };

  const onDefault = async () => {
    const ed = env.editor?.();
    const el = targetEl(ed);
    if (!el) return;
    const md = mdMeta(el);
    const value = writeDefaults({ width: clampedWidth(md.width ?? MD_WIDTH), look: lookOf(md) });
    const done = await env.setSetting?.("mdImageDefaults", value);
    env.toast(done ? "New markdown images use this style" : "Could not save the default", done ? undefined : { kind: "error" });
  };

  const openSidebar = async (uid) => {
    try { await env.host?.openBlock?.(uid, { sidebar: true }); } catch (error) { console.warn("[plexus] open block failed", error); }
  };

  const tabSpec = createMdPanelTab({
    doc: env.doc,
    components: () => env.api?.ui?.components ?? null,
    state: panelState,
    onStyle,
    onDefault,
    onSwap: () => toEmbed(),
    onOpenSidebar: () => { const st = panelState(); if (st) openSidebar(st.uid); },
  });
  const stopFollow = () => { try { offSelection?.(); } catch { /* gone */ } offSelection = null; };
  const tab = { ...tabSpec, dispose: (pane) => { tabSpec.dispose(pane); stopFollow(); } };
  function syncPanel() {
    const h = sidePanelHandle();
    if (h?.isOpen() && h.doc === env.doc && h.activeTab() === MD_TAB_ID) tab.sync();
  }

  // While the tab is open, selecting another single markdown image points the tab at it.
  const follow = () => {
    if (offSelection) return;
    offSelection = selectionSignal(env).onState(({ editor, state, closed }) => {
      if (closed || !editor) return;
      const ids = Object.keys(state?.selectedElementIds ?? {}).filter((k) => state.selectedElementIds[k]);
      if (ids.length !== 1 || ids[0] === target) return;
      const el = liveEls(editor).find((e) => e.id === ids[0]);
      if (!isMdImage(el)) return;
      target = el.id;
      syncPanel();
    });
  };

  const dockOffset = () => {
    try {
      const w = env.doc?.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    } catch { return 0; }
  };

  const openPanel = (ed, el) => {
    if (env.scripted?.()) { env.toast("The panel opens from the command list, not in a scripted run"); return null; }
    if (!unregister) unregister = registerPanelTab(tab);
    target = el.id;
    const handle = openSidePanel({
      doc: env.doc, tab: MD_TAB_ID, host: ed.outer ?? null, rightOffset: dockOffset(),
      focusCanvas: () => { const node = env.editor?.()?.el; if (!node?.focus) return false; node.focus(); return true; },
    });
    if (!handle) { env.toast("Could not open the panel", { kind: "error" }); return null; }
    handle.collapse?.(false);
    tab.sync();
    follow();
    watchScene(ed);
    return handle;
  };

  // ---- swap between the picture and the live embed card of the same block
  // The live card adds its page title above the block, which the picture does not have; it clips what does not fit.
  const CARD_HEAD_ROOM = 32;
  const oneSelected = (ed, test = isMdImage, none = "Select one markdown image") => {
    const list = env.selected(ed.app, { groups: false, boundText: false }).filter(test);
    if (list.length !== 1) { env.toast(none); return null; }
    if (list[0].locked) { env.toast(test === isMdImage ? "That image is locked" : "That card is locked"); return null; }
    return list[0];
  };

  function toEmbed() {
    const ed = env.need();
    if (!ed) return false;
    const el = target && !env.scripted?.() && sidePanelHandle()?.activeTab?.() === MD_TAB_ID ? targetEl(ed) ?? oneSelected(ed) : oneSelected(ed);
    if (!el) return false;
    if (el.locked) { env.toast("That image is locked"); return false; }
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) { env.toast(GONE); return false; }
    const card = embedCardLabel(source.tree.string, env.settings?.() ?? {}, { isPage: source.tree.page });
    const [rect, text] = makeEmbedAnchor({ ref: embedRefOf(source.tree), label: card.label, wrapAt: card.wrapAt, maxChars: card.maxChars, x: el.x, y: el.y, width: el.width, height: el.height + CARD_HEAD_ROOM });
    const shared = { groupIds: [...(el.groupIds ?? [])], frameId: el.frameId ?? null };
    const made = [
      { ...rect, ...shared, customData: { ...rect.customData, plexusMdSwap: { width: clampedWidth(md.width ?? MD_WIDTH), look: lookOf(md) } } },
      { ...text, ...shared },
    ];
    const ok = env.apply(ed, "Markdown image to live embed", (current) => replaceById(current, new Map(current.filter((e) => e.id === el.id).map((e) => [e.id, bump(e, { isDeleted: true })])), made), { select: [made[0].id] });
    if (ok) { watchScene(ed); syncPanel(); }
    return ok;
  }

  const defaultsNow = () => readDefaults(env.settings?.()?.mdImageDefaults);

  async function toImage() {
    const ed = env.need();
    if (!ed) return;
    const el = oneSelected(ed, isRoamCard, "Select one page or block card");
    if (!el) return;
    const ref = parseEmbedRef(el.customData?.plexus?.embed);
    const uid = ref?.kind === "block" ? ref.uid : ref?.kind === "page" ? pageUidByTitle(env, ref.title) : null;
    const source = uid ? readSource(env, uid) : null;
    if (!source) return env.toast(GONE);
    const memo = swapMemo(el);
    const defaults = defaultsNow();
    const look = memo?.look ?? defaults?.look ?? readLook(DEFAULT_LOOK);
    const width = clampedWidth(memo?.width ?? (el.width > 0 ? el.width : defaults?.width ?? MD_WIDTH));
    await warmMath(env, source, look);
    if (env.editor?.()?.app !== ed.app) return;
    const render = draw(source, { width, look, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) return env.toast("Could not add the image file");
    const w = el.width > 0 ? el.width : render.width;
    const h = Math.max(1, Math.round((w * render.height) / Math.max(1, render.width) * 100) / 100);
    const image = {
      ...baseElement(env.newId(), "image", el.x, el.y, w, h),
      strokeColor: "transparent", fileId, status: "saved", scale: [1, 1], crop: null, link: embedRefOf(source.tree),
      groupIds: [...(el.groupIds ?? [])], frameId: el.frameId ?? null,
      customData: { plexusMd: { uid: source.tree.uid, hash: hashFor(env, source, look), width: render.width, style: styleOfLook(look), look } },
    };
    const gone = new Set([el.id, ...env.all(ed.app).filter((e) => e.containerId === el.id).map((e) => e.id)]);
    const ok = env.apply(ed, "Live embed to markdown image", (current) => replaceById(current, new Map(current.filter((e) => gone.has(e.id)).map((e) => [e.id, bump(e, { isDeleted: true })])), [image]), { select: [image.id] });
    if (ok) watchScene(ed);
  }

  const dispose = () => {
    dead = true;
    if (live) { caf(live.handle); live = null; }
    stopFollow();
    unwatchAll();
    const h = sidePanelHandle();
    if (h?.isOpen() && h.doc === env.doc && h.activeTab() === MD_TAB_ID) h.close();
    try { unregister?.(); } catch { /* gone */ }
    unregister = null;
    target = null;
    controllers.delete(env);
  };

  // Places a markdown image of block `uid` centred in the view and selects it. True when it went in. `quiet` leaves the
  // failure toast to the caller (Add back-of-note card says where its new note stays).
  // `at` centres the image on a scene point instead of the view; `origin` puts its top-left corner there. `replaceIds`
  // deletes those elements (and text bound to them) in the same undo step.
  async function insertUid(ed, uid, { label = "Markdown image from block", width: rawWidth, style: rawStyle, look: rawLook, quiet = false, at = null, origin = null, replaceIds = null } = {}) {
    const fail = (message) => { if (!quiet) env.toast(message); return false; };
    const d = defaultsNow();
    const fallbackWidth = d?.width ?? memory.get("width") ?? MD_WIDTH;
    const fallbackStyle = d ? styleOfLook(d.look) : (memory.get("style") ?? "plain");
    const width = readWidth(rawWidth ?? fallbackWidth);
    if (width == null) return fail(`Width must be between ${MD_MIN_WIDTH} and ${MD_MAX_WIDTH}`);
    const style = readStyle(rawStyle ?? fallbackStyle);
    // A default look is kept, with the border the Style answer asked for; without one the image stores 0.38's shape.
    const baseLook = rawLook !== undefined ? rawLook : (d?.look ?? null);
    const keepBorder = baseLook && styleOfLook(baseLook) === style;
    const look = baseLook
      ? readLook({ ...baseLook, border: keepBorder ? baseLook.border : style })
      : lookOf({ style });
    const source = uid ? readSource(env, uid) : null;
    if (!source) return fail("That block was not found");
    memory.set("width", width);
    memory.set("style", style);
    await warmMath(env, source, look);
    const render = draw(source, { width, look, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) return fail("Could not add the image file");
    const center = at ?? env.center(ed.app);
    const x = Math.round(origin ? origin.x : (center?.x ?? 0) - render.width / 2);
    const y = Math.round(origin ? origin.y : (center?.y ?? 0) - render.height / 2);
    const plexusMd = { uid: source.tree.uid, hash: hashFor(env, source, look), width: render.width, style };
    if (baseLook) plexusMd.look = look;
    const image = {
      ...baseElement(env.newId(), "image", x, y, render.width, render.height),
      strokeColor: "transparent", fileId, status: "saved", scale: [1, 1], crop: null, link: embedRefOf(source.tree),
      customData: { plexusMd },
    };
    if (Array.isArray(replaceIds) && replaceIds.length) {
      const gone = new Set(replaceIds);
      const ok = env.apply(ed, label, (current) => replaceById(current, new Map(current.filter((e) => gone.has(e.id) || gone.has(e.containerId)).map((e) => [e.id, bump(e, { isDeleted: true })])), [image]), { select: [image.id] });
      if (!ok) return false;
    } else if (!env.insert(ed, label, [image])) return false;
    watchScene(ed);
    // Without a formula renderer formulas stay as their source text, so say why once.
    if (formulasOf(source, look).length) {
      const { error } = mathNow(env);
      if (error) env.toast(`Formulas show as text: ${error}`);
    }
    return true;
  }

  const made = {
    measure, openPanel, toEmbed, toImage, insertUid, watchScene, unwatchAll, syncPanel, panelState, onStyle, onDefault, oneSelected, dispose,
    tab, watches, defaultsNow, target: () => target,
  };
  controllers.set(env, made);
  return made;
}

export const controllerFor = controller;

const BLOCK_ONLY = /^(?:\[[^[\]\n]*\]\()?\(\(([A-Za-z0-9_-]{9})\)\)\)?$/;

// VIEWB-3: the block an element stands for, to draw as a markdown image: a text that is one block ref or alias
// ({ uid, whole: true }), the first block ref inside a text, or a shape linked to a block ({ uid, whole: false }).
export function blockSourceOf(elements, el) {
  if (!el || el.isDeleted) return null;
  if (el.type === "text") {
    const raw = rawText(el).trim();
    const whole = BLOCK_ONLY.exec(raw);
    if (whole && (!raw.startsWith("[") || raw.endsWith(")))"))) return { uid: whole[1], whole: true };
    const tok = findTokens(raw).find((t) => t.kind === "block" && t.uid);
    if (tok) return { uid: tok.uid, whole: false };
  }
  const ref = referenceOf(Array.isArray(elements) ? elements : [], el);
  return ref?.kind === "block" ? { uid: ref.uid, whole: false } : null;
}

export const PASTE_TEXT_MAX = 20000;

// The drawing's `Notes` block, made once under the drawing lock. Returns its uid.
async function ensureNotes(env, ed) {
  const host = env.host;
  const childrenOf = (uid) => { try { return host.pullBlock(uid)?.children ?? []; } catch { return []; } };
  const res = await withLock(lockName(host.graphName?.() ?? "", ed.drawingUid), async () => {
    const found = notesBlockOf(childrenOf(ed.drawingUid));
    if (found) return found.uid;
    return host.createBlock({ parentUid: ed.drawingUid, order: "last", string: NOTES_TITLE });
  });
  if (!res.acquired) throw new Error("could not lock the drawing");
  return res.value;
}

export function commands(env) {
  const c = controller(env);
  const measure = c.measure;
  // "Set as default" wins; without it the last answers of this session, as in 0.38.
  const last = () => {
    const d = c.defaultsNow();
    if (d) return { width: d.width, style: styleOfLook(d.look), look: d.look };
    return { width: memory.get("width") ?? MD_WIDTH, style: memory.get("style") ?? "plain", look: null };
  };

  const insert = async () => {
    const ed = env.need();
    if (!ed) return;
    let answer;
    if (env.scripted()) {
      const got = await env.form({
        title: "Markdown image from block",
        submitLabel: "Insert",
        fields: [
          { key: "uid", label: "Block uid", type: "text", value: "" },
          { key: "width", label: "Width", type: "number", value: last().width, min: MD_MIN_WIDTH, max: MD_MAX_WIDTH, step: 10 },
          { key: "style", label: "Style", type: "select", value: last().style, options: STYLE_OPTIONS },
        ],
      });
      if (!got) return;
      answer = { uid: String(got.uid ?? "").replace(/^\(\(|\)\)$/g, "").trim(), width: got.width, style: got.style, look: last().look };
    } else {
      const got = await pickSource(env, ed);
      if (!got) return;
      if (got.invalid) return env.toast("Pick a block or a page");
      const resolved = resolvePick(env, got);
      if (!resolved.uid) return env.toast(resolved.toast);
      answer = { uid: resolved.uid, ...last() };
    }
    await c.insertUid(ed, answer.uid, { width: answer.width, style: answer.style, look: answer.look });
  };

  // Scripted runs keep the 0.38 form (text, width, style) plus the new style fields; a person gets the panel.
  const editScripted = async (ed, el) => {
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) return env.toast(GONE);
    const page = source.tree.page;
    const oldWidth = clampedWidth(md.width ?? MD_WIDTH);
    const look0 = lookOf(md);
    const fields = [];
    if (!page) fields.push({ key: "text", label: "Block text", type: "textarea", value: source.tree.string });
    fields.push(
      { key: "width", label: "Width", type: "number", value: oldWidth, min: MD_MIN_WIDTH, max: MD_MAX_WIDTH, step: 10 },
      { key: "style", label: "Style", type: "select", value: readStyle(md.style), options: STYLE_OPTIONS },
      { key: "font", label: "Font", type: "select", value: look0.font, options: MD_FONTS.map((f) => ({ value: f.value, label: f.label })) },
      { key: "size", label: "Font size", type: "number", value: look0.size, min: 10, max: 48, step: 1 },
      { key: "color", label: "Text colour (blank: theme)", type: "text", value: look0.color },
      { key: "background", label: "Background (blank: none)", type: "text", value: look0.background },
      { key: "border", label: "Border", type: "select", value: look0.border, options: MD_BORDERS.map((b) => ({ value: b, label: b })) },
      { key: "padding", label: "Padding", type: "number", value: look0.padding, min: 0, max: 64, step: 4 },
      { key: "radius", label: "Corners", type: "number", value: look0.radius, min: 0, max: 32, step: 2 },
      { key: "css", label: "CSS", type: "textarea", value: look0.css },
    );
    const got = await env.form({ title: "Edit markdown image", submitLabel: "Save", fields });
    if (!got) return;
    const width = readWidth(got.width);
    if (width == null) return env.toast(`Width must be between ${MD_MIN_WIDTH} and ${MD_MAX_WIDTH}`);
    const style = readStyle(got.style);
    const changedStyle = style !== readStyle(md.style);
    const look = readLook({ ...got, border: changedStyle ? (style === "card" ? "card" : "none") : got.border });
    const keepLegacy = !md.look && JSON.stringify(look) === JSON.stringify(lookOf({ style }));
    if (!page && typeof got.text === "string" && got.text !== source.tree.string) {
      const update = env.api?.data?.block?.update ?? env.api?.updateBlock;
      if (typeof update !== "function") return env.toast("Could not write the block", { kind: "error" });
      try { await update({ block: { uid: md.uid, string: got.text } }); } catch (error) {
        console.warn("[plexus] markdown block write failed", error);
        return env.toast("Could not write the block", { kind: "error" });
      }
    }
    // Read again either way: the block or its children may have changed in the sidebar meanwhile.
    const next = readSource(env, md.uid);
    if (!next) return env.toast(GONE);
    await warmMath(env, next, look);
    const render = draw(next, { width, look, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) return env.toast("Could not add the image file");
    const patch = refreshPatch(el, { fileId, render, uid: md.uid, hash: hashFor(env, next, look), style: styleOfLook(look), look: keepLegacy ? undefined : look, oneToOne: width !== oldWidth });
    env.apply(ed, "Edit markdown image", (current) => replaceById(current, new Map(current.filter((e) => e.id === el.id).map((e) => [e.id, bump(e, patch)]))), { select: [el.id] });
  };

  const edit = async () => {
    const ed = env.need();
    if (!ed) return;
    const el = c.oneSelected(ed);
    if (!el) return;
    if (env.scripted()) return editScripted(ed, el);
    if (!readSource(env, mdMeta(el).uid)) return env.toast(GONE);
    c.openPanel(ed, el);
  };

  const refresh = () => {
    const ed = env.need();
    if (!ed) return;
    const out = refreshScene(env, ed, { measure });
    c.watchScene(ed);
    if (!out.total) return env.toast("No markdown images in this drawing");
    env.toast(out.missing ? `Updated ${out.updated}, ${plural(out.missing, "source")} gone` : `Updated ${out.updated}`);
  };

  // VIEWB-3: a block card, a block reference or a shape linked to a block, drawn as its markdown image. A card swaps
  // for the image (as Live embed to markdown image); a text that is only the reference is replaced; anything else
  // keeps its place and gets the image beside it.
  const renderBlock = async () => {
    const ed = env.need();
    if (!ed) return;
    const list = env.selected(ed.app, { groups: false, boundText: false }).filter((el) => !el.isDeleted);
    if (list.length !== 1) return env.toast("Select one block card, block reference or linked shape");
    const [el] = list;
    if (isMdImage(el)) return env.toast("That is already a markdown image");
    if (isRoamCard(el)) return c.toImage();
    const found = blockSourceOf(env.all(ed.app), el);
    if (!found) return env.toast("That shape has no block to draw");
    if (!readSource(env, found.uid)) return env.toast("That block was not found");
    const look = last();
    const base = { label: "Render block as image", width: look.width, style: look.style, look: look.look };
    if (found.whole && !el.locked && !el.containerId) {
      await c.insertUid(ed, found.uid, { ...base, origin: { x: el.x, y: el.y }, replaceIds: [el.id] });
      return;
    }
    await c.insertUid(ed, found.uid, { ...base, origin: { x: (Number(el.x) || 0) + Math.abs(Number(el.width) || 0) + 40, y: Number(el.y) || 0 } });
  };

  // VIEW-19: typed or pasted text becomes a note under Notes of this drawing, drawn as a markdown image. The block is
  // written only when the form is submitted.
  const pasteAsImage = async () => {
    const ed = env.need();
    if (!ed) return;
    let clip = "";
    if (!env.scripted()) {
      try { clip = String((await env.win?.navigator?.clipboard?.readText?.()) ?? ""); } catch { clip = ""; }
    }
    const got = await env.form({
      title: "Paste text as Markdown image",
      submitLabel: "Make image",
      fields: [
        { key: "text", label: "Text (Markdown)", type: "textarea", value: clip.slice(0, PASTE_TEXT_MAX), hint: `Saved as a note under ${NOTES_TITLE} of this drawing` },
        { key: "width", label: "Width", type: "number", value: last().width, min: MD_MIN_WIDTH, max: MD_MAX_WIDTH, step: 10 },
        { key: "style", label: "Style", type: "select", value: last().style, options: STYLE_OPTIONS },
      ],
    });
    if (!got) return;
    const text = safeBlockString(String(got.text ?? "").slice(0, PASTE_TEXT_MAX));
    if (!text) return env.toast("Enter some text");
    if (readWidth(got.width) == null) return env.toast(`Width must be between ${MD_MIN_WIDTH} and ${MD_MAX_WIDTH}`);
    if (typeof env.host?.createBlock !== "function") return env.toast("Could not write to the graph", { kind: "error" });
    let uid;
    try {
      const notesUid = await ensureNotes(env, ed);
      uid = await env.host.createBlock({ parentUid: notesUid, order: "last", string: text });
    } catch (error) {
      console.warn("[plexus] markdown text note failed", error);
      return env.toast("Could not write to the graph", { kind: "error" });
    }
    if (!uid) return env.toast("Could not write to the graph", { kind: "error" });
    const ok = await c.insertUid(ed, uid, { label: "Paste text as Markdown image", width: got.width, style: got.style, look: last().look, quiet: true });
    if (!ok) env.toast(`The text is saved under ${NOTES_TITLE}, but the image could not be drawn`);
  };

  const toText = () => {
    const ed = env.need();
    if (!ed) return;
    const el = c.oneSelected(ed);
    if (!el) return;
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) return env.toast(GONE);
    const text = mdPlainText(source.tree, { resolveRef: resolver(source) });
    const fontSize = 16;
    const lines = text.split("\n");
    const width = Math.max(1, ...lines.map((line) => env.measure(line, fontSize)));
    const made = newElement("text", {
      x: el.x, y: el.y, width, height: lines.length * fontSize * 1.25, text, originalText: text, fontSize,
      link: el.link ?? null, groupIds: [...(el.groupIds ?? [])], frameId: el.frameId ?? null,
    }, { newId: env.newId });
    env.apply(ed, "Markdown image to text", (current) => replaceById(current, new Map(current.filter((e) => e.id === el.id).map((e) => [e.id, bump(e, { isDeleted: true })])), [made]), { select: [made.id] });
  };

  return [
    { id: "insert", label: "Markdown image from block…", keywords: ["markdown", "render", "picture", "svg", "block", "outline", "snapshot"], when: "any", hint: "Draws a block and its children as an image", run: insert },
    { id: "edit", label: "Edit markdown image…", keywords: ["markdown", "block", "text", "width", "card", "panel", "style", "font", "css"], when: WHEN_ONE, hint: "Opens the block and its style in the side panel (Enter)", run: edit },
    { id: "refresh", label: "Refresh markdown images", keywords: ["markdown", "update", "reload", "redraw"], when: "any", hint: "Redraws images whose block changed", run: refresh },
    { id: "toText", label: "Markdown image to text", keywords: ["markdown", "convert", "plain", "unrender"], when: WHEN_ONE, hint: "Replaces the image with the block's plain text", run: toText },
    { id: "toEmbed", label: "Markdown image to live embed", keywords: ["markdown", "swap", "embed", "card", "live", "transclude"], when: WHEN_ONE, hint: "Swaps the image for a live embed of its block", run: () => { c.toEmbed(); } },
    { id: "toImage", label: "Live embed to markdown image", keywords: ["markdown", "swap", "embed", "card", "picture", "svg"], when: WHEN_CARD, hint: "Swaps a page or block card for its markdown image", run: () => c.toImage() },
    { id: "renderBlock", label: "Render block as image…", keywords: ["markdown", "picture", "block ref", "embed", "card", "svg", "snapshot"], when: { min: 1, max: 1 }, hint: "Draws the selected block card or block reference as an image", run: renderBlock },
    { id: "pasteAsImage", label: "Paste text as Markdown image…", keywords: ["markdown", "paste", "text", "picture", "render", "note"], when: "any", hint: "Makes a note from the text and draws it as an image", run: pasteAsImage },
  ];
}

const editable = (node) => {
  const tag = String(node?.tagName ?? "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || node?.isContentEditable === true;
};

// Quietly redraws changed markdown images once a drawing has loaded, watches their blocks while it is open, offers the
// panel on Enter and in the selection bar. One scan and no Roam reads when a drawing has no markdown images.
export function setup(env) {
  const c = controller(env);
  let stopped = false;
  const timers = new Set();
  const win = env.win;
  const later = (fn, ms) => {
    const set = win?.setTimeout ? win.setTimeout.bind(win) : setTimeout;
    const t = set(() => { timers.delete(t); if (!stopped) fn(); }, ms);
    timers.add(t);
  };
  const onOpen = (ed) => {
    let tries = 100;
    const go = () => {
      if (stopped || (typeof env.editor === "function" && env.editor()?.app !== ed.app)) return;
      if (ed.app?.state?.isLoading === true) { if (tries-- > 0) later(go, 50); return; }
      if (ed.app?.state?.viewModeEnabled === true) return;
      if (!mdImagesIn(env.all(ed.app)).length) { c.unwatchAll(); return; }
      try { refreshScene(env, ed, { quiet: true }); } catch (error) { console.warn("[plexus] markdown refresh failed", error); }
      c.watchScene(ed);
    };
    go();
  };
  const offOpen = env.onEditorOpen?.(onOpen) ?? (() => {});
  const offClose = env.onEditorClose?.(() => { closePicker(); c.unwatchAll(); }) ?? (() => {});

  // Enter on one selected markdown image opens the panel. Capture, so Excalidraw does not start a crop first.
  const onKey = (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
    if (editable(e.target)) return;
    const ed = env.editor?.();
    if (!ed?.app) return;
    const st = ed.app.state ?? {};
    if (st.editingTextElement || st.editingElement || st.viewModeEnabled) return;
    const ids = Object.keys(st.selectedElementIds ?? {}).filter((k) => st.selectedElementIds[k]);
    if (ids.length !== 1) return;
    const el = env.all(ed.app).find((x) => x.id === ids[0]);
    if (!isMdImage(el) || el.locked) return;
    try { if (!ed.el?.contains?.(e.target) && !ed.outer?.contains?.(e.target)) return; } catch { return; }
    e.preventDefault?.();
    e.stopPropagation?.();
    c.openPanel(ed, el);
  };
  const offKey = env.doc?.addEventListener ? (env.doc.addEventListener("keydown", onKey, true), () => env.doc.removeEventListener("keydown", onKey, true)) : () => {};

  const offActions = typeof env.selectionActions?.add === "function" ? env.selectionActions.add((ctx) => {
    const list = ctx?.elements ?? [];
    if (list.length !== 1 || list[0].locked) return null;
    const [el] = list;
    const ed = ctx.editor ?? env.editor?.();
    if (isMdImage(el)) {
      return [
        { id: "pack.mdimage.edit", label: "Edit", title: "Edit markdown image (Enter)", run: () => { if (ed) c.openPanel(ed, el); } },
        { id: "pack.mdimage.toEmbed", label: "Embed", title: "Markdown image to live embed", run: () => { c.toEmbed(); } },
      ];
    }
    if (isRoamCard(el)) return [{ id: "pack.mdimage.toImage", label: "Image", title: "Live embed to markdown image", run: () => c.toImage() }];
    return null;
  }) : () => {};

  return () => {
    stopped = true;
    const clear = win?.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout;
    for (const t of timers) clear(t);
    timers.clear();
    offOpen();
    offClose();
    try { offKey(); } catch { /* gone */ }
    try { offActions?.(); } catch { /* gone */ }
    closePicker();
    memory.clear();
    MATH.clear();
    c.dispose();
  };
}
