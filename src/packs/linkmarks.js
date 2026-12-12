// Link marks: a small mark outside the top-left corner of every shape that links to a page, a block or a web address
// (and of text that holds such a link). Excalidraw's own link icon sits at the top-right corner of shapes that carry
// `link`, so the two never overlap; ours adds the kind of link and also marks text with [[Page]], #tag, ((uid)) or a URL
// and no link of its own. A click opens the link (Shift: sidebar). The setting is linkGlyphs; the command flips it for
// the session only. Bracket hiding for canvas text (setting linkBrackets) is installed here too: src/view/link-brackets.js.
// Idle cost: one scene-change check per editor change (the scene nonce) and nothing at all when no shape links.
import { areaOf, markedElements, placeMarks } from "../model/link-marks.js";
import { createGlyphLayer } from "../view/link-glyphs.js";
import { uiHoles } from "../view/ui-holes.js";
import { installLinkBrackets } from "../view/link-brackets.js";
import { openLinkRef } from "../host/link-open.js";

export const id = "linkmarks";
export const group = "Links";

const OVERLAY_KEYS = ["contextMenu", "openDialog", "openMenu", "openPopup"];
const controllers = new WeakMap();

// One shared state per env, so the command and the layer talk to each other.
function controller(env) {
  let ctl = controllers.get(env);
  if (!ctl) { ctl = { override: null, refresh: null }; controllers.set(env, ctl); }
  return ctl;
}

const enabled = (env, ctl) => (ctl.override ?? (env.settings?.()?.linkGlyphs !== false));

function sceneSignature(app) {
  const nonce = app.scene?.getSceneNonce?.();
  if (nonce != null) return `n${nonce}`;
  const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
  let sum = elements.length;
  for (const el of elements) sum += Number(el?.version) || 0;
  return `v${sum}:${elements.length}`;
}

// Opens what a mark points at, through the helper ordinary link clicks use: the main window (the full-screen editor
// is minimised first, so its close work runs), or the sidebar with Shift. A web address opens in a new tab.
export function openMark(env, ref, { sidebar = false } = {}) {
  if (!ref || env.scripted?.()) return false;
  if (ref.kind === "local") {
    const clip = env.win?.navigator?.clipboard;
    if (typeof clip?.writeText !== "function" || !ref.url) { env.toast("Could not copy the link", { kind: "error" }); return false; }
    Promise.resolve().then(() => clip.writeText(ref.url)).then(() => env.toast("Link copied"), () => env.toast("Could not copy the link", { kind: "error" }));
    return true;
  }
  let containerEl = null;
  try { containerEl = env.editor?.()?.el ?? null; } catch { containerEl = null; }
  const out = openLinkRef(env, ref, { sidebar: ref.kind === "url" ? false : sidebar, containerEl });
  if (out === "opened") return true;
  if (out === "missing") env.toast("That page was not found");
  else env.toast("Could not open that link", { kind: "error" });
  return false;
}

export function setup(env) {
  const doc = env.doc;
  const win = env.win;
  if (!doc?.createElement || !doc.body || typeof env.onEditorOpen !== "function") return () => {};
  const ctl = controller(env);

  let ed = null;
  let offScene = null;
  let offScroll = null;
  let marks = [];
  let sig = null;
  let raf = null;
  let layer = null;

  const stopFrame = () => {
    if (raf != null) { try { win?.cancelAnimationFrame?.(raf); } catch { /* gone */ } raf = null; }
  };
  const drop = () => { if (layer) { layer.dispose(); layer = null; } };
  const open = (markId, { sidebar }) => {
    const mark = marks.find((m) => m.id === markId);
    if (mark) openMark(env, mark.ref, { sidebar });
  };

  const run = () => {
    raf = null;
    if (!ed?.app) return;
    const app = ed.app;
    if (!enabled(env, ctl)) { drop(); sig = null; marks = []; return; }
    const state = app.state ?? {};
    const next = sceneSignature(app);
    if (next !== sig) {
      sig = next;
      marks = markedElements(env.all(app));
    }
    if (!marks.length) { layer?.clear(); return; }
    const spots = placeMarks(marks, state);
    if (!spots.length) { layer?.clear(); return; }
    if (!layer) layer = createGlyphLayer({ doc, onOpen: open });
    layer.update(areaOf(state), spots, () => uiHoles(doc, ed.el?.closest?.(".excalidraw") ?? ed.el ?? null));
    layer.setHidden(OVERLAY_KEYS.some((k) => !!state[k]) || !!state.zenModeEnabled);
  };

  const schedule = () => {
    if (raf != null || !ed) return;
    if (typeof win?.requestAnimationFrame === "function") raf = win.requestAnimationFrame(() => { try { run(); } catch (error) { console.warn("[plexus] link marks failed", error); } });
    else run();
  };

  const detach = () => {
    stopFrame();
    try { offScene?.(); } catch { /* gone */ }
    try { offScroll?.(); } catch { /* gone */ }
    offScene = null;
    offScroll = null;
    drop();
    marks = [];
    sig = null;
    ed = null;
  };

  const offOpen = env.onEditorOpen((editor) => {
    detach();
    ed = editor;
    try { offScene = editor?.app?.onChangeEmitter?.on?.(schedule) ?? null; } catch { offScene = null; }
    try { offScroll = editor?.app?.onScrollChangeEmitter?.on?.(schedule) ?? null; } catch { offScroll = null; }
    schedule();
  });
  const offClose = env.onEditorClose?.(() => detach());
  const offSetting = env.onSettingChange?.((key) => {
    if (key !== "linkGlyphs") return;
    ctl.override = null;
    ctl.refresh?.();
  });

  ctl.refresh = () => { sig = null; schedule(); };
  const offBrackets = installLinkBrackets(env);

  return () => {
    try { offBrackets(); } catch { /* gone */ }
    try { offOpen(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    detach();
    ctl.refresh = null;
  };
}

export function commands(env) {
  return [
    {
      id: "toggle",
      label: "Toggle link marks",
      keywords: ["glyph", "link icon", "page link", "url", "show", "hide", "markers"],
      when: "any",
      hint: "Shows or hides the mark beside shapes that link",
      run: () => {
        const ctl = controller(env);
        ctl.override = !enabled(env, ctl);
        ctl.refresh?.();
        env.toast(ctl.override ? "Link marks on" : "Link marks off");
      },
    },
  ];
}
