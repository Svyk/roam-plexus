// Link brackets in canvas text (setting linkBrackets). With "hide", text elements in the open drawing show [[Page]] as
// Page and keep the words as written in customData.plexusRawText (src/model/raw-text.js), so the canvas, exports and
// Roam's thumbnail all read without brackets. Opening a text to edit it puts the words as written into Excalidraw's
// text box; when the edit ends the scene pass hides the brackets again. "show" puts every raw text back.
// Every write is outside undo history. Idle cost: one scene-change check per editor change; a scan only when the
// scene changed, and no write when nothing needs to change.
import { bracketPatches, rawText, shownText } from "../model/raw-text.js";
import { createFontMeasurer, fontFor } from "./text-links.js";

export const BRACKETS_LABEL = "Link brackets";
export const EDITOR_SELECTOR = "textarea.excalidraw-wysiwyg";
const FILL_TRIES = 4;

export function bracketMode(env) {
  try { return env.settings?.()?.linkBrackets === "hide" ? "hide" : "show"; } catch { return "show"; }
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

// One pass for the current mode: writes the changed text elements without an undo step. True when it wrote.
export function syncBrackets(env, ed, { measure, skip = null, mode = bracketMode(env) } = {}) {
  const app = ed?.app;
  if (!app) return false;
  const patches = bracketPatches(env.all(app), mode, { measure, skip });
  if (!patches.size) return false;
  return env.apply(ed, BRACKETS_LABEL, (current) => {
    const fresh = bracketPatches(current, mode, { measure, skip });
    return fresh.size ? current.map((el) => fresh.get(el?.id) ?? el) : current;
  }, { undo: false }) !== false;
}

export function installLinkBrackets(env, { measure } = {}) {
  const win = env.win;
  if (typeof env.onEditorOpen !== "function") return () => {};
  const measureFn = measure ?? fontMeasure(env.doc);
  let ed = null;
  let offChange = null;
  let raf = null;
  let lastMode = null;
  let sig = null;
  let editing = null;
  let fillFor = null;
  let fillTries = 0;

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

  const tick = () => {
    raf = null;
    if (!ed?.app) return;
    const app = ed.app;
    const mode = bracketMode(env);
    const now = app.state?.editingTextElement?.id ?? null;
    if (now !== editing) {
      editing = now;
      fillFor = now && mode === "hide" ? now : null;
      fillTries = 0;
      if (!now) sig = null;
    }
    if (fillFor) tryFill();
    if (editing) return;
    const next = sceneSignature(app);
    if (mode === lastMode && next === sig) return;
    lastMode = mode;
    sig = next;
    syncBrackets(env, ed, { measure: measureFn, mode });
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
    ed = null;
    lastMode = null;
    sig = null;
    editing = null;
    fillFor = null;
  };

  const offOpen = env.onEditorOpen((editor) => {
    detach();
    ed = editor;
    try { offChange = editor?.app?.onChangeEmitter?.on?.(schedule) ?? null; } catch { offChange = null; }
    schedule();
  });
  const offClose = env.onEditorClose?.(() => detach());
  const offSetting = env.onSettingChange?.((key) => { if (key === "linkBrackets") schedule(); });

  return () => {
    try { offOpen(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    detach();
  };
}
