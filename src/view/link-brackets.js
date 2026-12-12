// Link brackets and block refs in canvas text. With linkBrackets "hide", text elements in the open drawing show
// [[Page]] as Page; in either mode a block ref ((uid)) shows the referenced block's words (src/model/block-words.js).
// The words as written stay in customData.plexusRawText (src/model/raw-text.js), so the canvas, exports and Roam's
// thumbnail all read the display text and every link reader still finds the links. Opening a text to edit it puts the
// words as written into Excalidraw's text box; when the edit ends the scene pass shows the display text again.
// Block words refresh when the drawing opens and when a referenced block changes (one pull watch per referenced uid,
// at most WATCH_CAP, all gone on close and unload), batched into one write per animation frame.
// Every scene write is outside undo history. Idle cost: one scene-change check per editor change; a scan only when the
// scene changed, and no write when nothing needs to change.
// Backlinks: Roam builds the drawing block's refs from the text it sees, which is the display text, so after the editor
// closes the drawing block gets a "Refs in drawing" component holding the refs shown as words and the pages named by
// hidden tags (src/model/ref-carrier.js).
import { bracketPatches, rawText, shownText } from "../model/raw-text.js";
import { NESTED_MARK, apiPull, createWordCache } from "../model/block-words.js";
import { drawingCarrierRefs, withRefCarrier } from "../model/ref-carrier.js";
import { findTokens } from "../model/tokens.js";
import { createFontMeasurer, fontFor } from "./text-links.js";

export const BRACKETS_LABEL = "Link brackets";
export const EDITOR_SELECTOR = "textarea.excalidraw-wysiwyg";
const FILL_TRIES = 4;
export const WATCH_CAP = 200;
export const CARRIER_DELAY = 1500;
export const CARRIER_WATCH_MS = 10000;
const CARRIER_WRITES = 3;
const WATCH_PATTERN = "[:block/string :edit/time]";
const STRING_PATTERN = "[:block/string]";

export function bracketMode(env) {
  try { return env.settings?.()?.linkBrackets === "hide" ? "hide" : "show"; } catch { return "show"; }
}

export function glyphsOn(env) {
  try { return env.settings?.()?.embedTaskGlyphs !== false; } catch { return true; }
}

// measure(text, fontSize, element) -> width, through the canvas measurer with the element's font.
export function fontMeasure(doc) {
  const measure = createFontMeasurer({ doc });
  return (text, fontSize, el) => measure(text, fontFor({ fontSize, fontFamily: el?.fontFamily }));
}

function sceneSignature(app) {
  const nonce = app.scene?.getSceneNonce?.();
  if (nonce != null) return `n${nonce}`;
  const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
  let sum = elements.length;
  for (const el of elements) sum += Number(el?.version) || 0;
  return `v${sum}:${elements.length}`;
}

// Puts `raw` into Excalidraw's open text box with the caret at the end, and tells Excalidraw through an input event so
// it resizes the box and takes the text into the element. False when there is no box.
export function fillEditor(textarea, raw) {
  if (!textarea || typeof raw !== "string") return false;
  if (textarea.value === raw) return true;
  textarea.value = raw;
  try { textarea.setSelectionRange?.(raw.length, raw.length); } catch { /* not a text box */ }
  const Ev = textarea.ownerDocument?.defaultView?.Event ?? globalThis.Event;
  try { textarea.dispatchEvent?.(new Ev("input", { bubbles: true })); } catch (error) { console.warn("[plexus] link brackets input failed", error); }
  return true;
}

// Distinct uids of the block refs in the scene's text (as written), in scene order, at most `cap`. Linear.
export function sceneBlockUids(elements, { cap = WATCH_CAP } = {}) {
  const out = new Set();
  if (!Array.isArray(elements)) return [];
  for (const el of elements) {
    if (out.size >= cap) break;
    if (!el || el.type !== "text" || el.isDeleted) continue;
    const raw = rawText(el);
    if (!raw.includes("((")) continue;
    for (const t of findTokens(raw)) {
      if (t.kind !== "block") continue;
      out.add(t.uid);
      if (out.size >= cap) break;
    }
  }
  return [...out];
}

// words(uid) for a mode from a word cache: the block's words ("…" for an empty block), or null for a missing block.
export function wordsFor(cache, mode, glyphs = false) {
  if (!cache) return null;
  return (uid) => {
    const w = cache.words(uid, mode, glyphs);
    return typeof w === "string" ? (w || NESTED_MARK) : null;
  };
}

// One pass for the current mode: writes the changed text elements without an undo step. True when it wrote.
export function syncBrackets(env, ed, { measure, skip = null, mode = bracketMode(env), words = null } = {}) {
  const app = ed?.app;
  if (!app) return false;
  const patches = bracketPatches(env.all(app), mode, { measure, skip, words });
  if (!patches.size) return false;
  return env.apply(ed, BRACKETS_LABEL, (current) => {
    const fresh = bracketPatches(current, mode, { measure, skip, words });
    return fresh.size ? current.map((el) => fresh.get(el?.id) ?? el) : current;
  }, { undo: false }) !== false;
}

// The drawing block's "Refs in drawing" component, brought in line with `refs` after the editor closed: one check after
// CARRIER_DELAY (Roam writes its own text component on close), then a pull watch on the block string for
// CARRIER_WATCH_MS that puts the component back if a late save of Roam's dropped it (at most CARRIER_WRITES writes).
// Writes only when the string differs. Returns a cancel function.
export function keepRefCarrier(api, uid, refs, { setTimer = setTimeout, clearTimer = clearTimeout, delay = CARRIER_DELAY, watchMs = CARRIER_WATCH_MS } = {}) {
  if (!uid || !Array.isArray(refs) || typeof api?.data?.pull !== "function" || typeof api?.data?.block?.update !== "function") return () => {};
  const ident = `[:block/uid "${String(uid).replace(/["\\]/g, "")}"]`;
  let writes = 0;
  let watching = null;
  let timer = null;
  let stopTimer = null;
  let done = false;
  const check = (string) => {
    if (done || typeof string !== "string" || writes >= CARRIER_WRITES) return;
    const next = withRefCarrier(string, refs);
    if (next == null || next === string) return;
    writes += 1;
    Promise.resolve()
      .then(() => api.data.block.update({ block: { uid, string: next } }))
      .catch((error) => console.warn("[plexus] refs in drawing write failed", error));
  };
  const cancel = () => {
    if (done) return;
    done = true;
    if (timer != null) clearTimer(timer);
    if (stopTimer != null) clearTimer(stopTimer);
    if (watching) { try { api.data.removePullWatch(STRING_PATTERN, ident, watching); } catch { /* gone */ } }
    watching = null;
  };
  timer = setTimer(() => {
    timer = null;
    if (done) return;
    let raw = null;
    try { raw = api.data.pull(STRING_PATTERN, [":block/uid", uid]); } catch { raw = null; }
    check(raw?.[":block/string"]);
    if (done || typeof api.data.addPullWatch !== "function") { if (!watching) cancel(); return; }
    watching = (before, after) => { try { check(after?.[":block/string"]); } catch (error) { console.warn("[plexus] refs in drawing check failed", error); } };
    try { api.data.addPullWatch(STRING_PATTERN, ident, watching); } catch { watching = null; }
    stopTimer = setTimer(cancel, watchMs);
  }, delay);
  return cancel;
}

export function installLinkBrackets(env, { measure, carrier = {} } = {}) {
  const win = env.win;
  if (typeof env.onEditorOpen !== "function") return () => {};
  const measureFn = measure ?? fontMeasure(env.doc);
  const api = env.api ?? null;
  const canPull = typeof api?.data?.pull === "function";
  const cache = canPull ? createWordCache({ pull: apiPull(api) }) : null;
  const watches = new Map();
  let ed = null;
  let offChange = null;
  let raf = null;
  let lastMode = null;
  let sig = null;
  let editing = null;
  let fillFor = null;
  let fillTries = 0;
  let refs = null;
  const carriers = new Map();

  const textArea = () => {
    try { return ed?.el?.querySelector?.(EDITOR_SELECTOR) ?? env.doc?.querySelector?.(EDITOR_SELECTOR) ?? null; } catch { return null; }
  };

  const tryFill = () => {
    const app = ed.app;
    const el = (app.getSceneElementsIncludingDeleted?.() ?? []).find((e) => e?.id === fillFor) ?? app.state?.editingTextElement;
    const raw = rawText(el);
    if (!el || raw === shownText(el)) { fillFor = null; return; }
    const box = textArea();
    if (box && fillEditor(box, raw)) { fillFor = null; return; }
    if (++fillTries >= FILL_TRIES) fillFor = null;
    else schedule();
  };

  const unwatch = (uid) => {
    const handler = watches.get(uid);
    watches.delete(uid);
    if (!handler) return;
    try { api.data.removePullWatch(WATCH_PATTERN, `[:block/uid "${uid}"]`, handler); } catch (error) { console.warn("[plexus] removePullWatch failed", error); }
  };

  const onBlock = (uid) => (before, after) => {
    if (!cache?.set(uid, after)) return;
    sig = null;
    schedule();
  };

  // One pull watch per referenced uid (and the nested uids their words read), at most WATCH_CAP.
  const rewatch = (elements) => {
    if (!cache || typeof api.data?.addPullWatch !== "function") return;
    const want = new Set();
    for (const uid of sceneBlockUids(elements)) {
      if (want.size >= WATCH_CAP) break;
      want.add(uid);
      for (const dep of cache.depsOf(uid)) if (want.size < WATCH_CAP) want.add(dep);
    }
    for (const uid of [...watches.keys()]) if (!want.has(uid)) unwatch(uid);
    for (const uid of want) {
      if (watches.has(uid)) continue;
      const handler = onBlock(uid);
      try { api.data.addPullWatch(WATCH_PATTERN, `[:block/uid "${uid}"]`, handler); watches.set(uid, handler); }
      catch (error) { console.warn("[plexus] addPullWatch failed", error); }
    }
  };

  const tick = () => {
    raf = null;
    if (!ed?.app) return;
    const app = ed.app;
    const mode = bracketMode(env);
    const now = app.state?.editingTextElement?.id ?? null;
    if (now !== editing) {
      editing = now;
      fillFor = now;
      fillTries = 0;
      if (!now) sig = null;
    }
    if (fillFor) tryFill();
    if (editing) return;
    const next = sceneSignature(app);
    if (mode === lastMode && next === sig) return;
    lastMode = mode;
    sig = next;
    syncBrackets(env, ed, { measure: measureFn, mode, words: wordsFor(cache, mode, glyphsOn(env)) });
    const elements = env.all(app);
    rewatch(elements);
    refs = drawingCarrierRefs(elements);
    sig = sceneSignature(app);
  };

  const run = () => { try { tick(); } catch (error) { raf = null; console.warn("[plexus] link brackets failed", error); } };
  function schedule() {
    if (raf != null || !ed) return;
    if (typeof win?.requestAnimationFrame === "function") raf = win.requestAnimationFrame(run);
    else run();
  }

  const detach = () => {
    if (raf != null) { try { win?.cancelAnimationFrame?.(raf); } catch { /* gone */ } raf = null; }
    try { offChange?.(); } catch { /* gone */ }
    offChange = null;
    for (const uid of [...watches.keys()]) unwatch(uid);
    cache?.clear();
    ed = null;
    lastMode = null;
    sig = null;
    editing = null;
    fillFor = null;
    refs = null;
  };

  const offOpen = env.onEditorOpen((editor) => {
    detach();
    ed = editor;
    try { offChange = editor?.app?.onChangeEmitter?.on?.(schedule) ?? null; } catch { offChange = null; }
    schedule();
  });
  const offClose = env.onEditorClose?.((detail) => {
    const uid = detail?.drawingUid ?? ed?.drawingUid ?? null;
    const held = refs;
    detach();
    if (!uid || !held) return;
    try { carriers.get(uid)?.(); } catch { /* gone */ }
    carriers.set(uid, keepRefCarrier(api, uid, held, carrier));
  });
  const offSetting = env.onSettingChange?.((key) => { if (key === "linkBrackets") schedule(); });

  return () => {
    try { offOpen(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    detach();
    for (const cancel of carriers.values()) { try { cancel(); } catch { /* gone */ } }
    carriers.clear();
  };
}
