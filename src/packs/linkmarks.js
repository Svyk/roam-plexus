// Link marks: a small mark outside the top-left corner of every shape that links to a page, a block or a web address
// (and of text that holds such a link). Excalidraw's own link icon sits at the top-right corner of shapes that carry
// `link`, so the two never overlap; ours adds the kind of link and also marks text with [[Page]], #tag, ((uid)) or a URL
// and no link of its own. A click opens the link (Shift: sidebar). The setting is linkGlyphs; the command flips it for
// the session only. Bracket hiding for canvas text is displayText/displayElements in src/model/link-marks.js.
// Idle cost: one scene-change check per editor change (the scene nonce) and nothing at all when no shape links.
import { areaOf, markedElements, placeMarks } from "../model/link-marks.js";
import { createGlyphLayer } from "../view/link-glyphs.js";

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

// Opens what a mark points at. Pages and blocks open in the main window, or in the sidebar with Shift.
export function openMark(env, ref, { sidebar = false } = {}) {
  if (!ref || env.scripted?.()) return false;
  try {
    if (ref.kind === "url") { env.win?.open?.(ref.url, "_blank", "noopener"); return true; }
    if (sidebar) {
      let uid = ref.uid ?? null;
      if (ref.kind === "page") uid = env.host?.pageUidByTitle?.(ref.title) ?? null;
      if (!uid) { env.toast("That page was not found"); return false; }
      env.api.ui.rightSidebar.addWindow({ window: { type: ref.kind === "page" ? "outline" : "block", "block-uid": uid } });
      return true;
    }
    if (ref.kind === "page") env.api.ui.mainWindow.openPage({ page: { title: ref.title } });
    else env.api.ui.mainWindow.openBlock({ block: { uid: ref.uid } });
    return true;
  } catch (error) {
    console.warn("[plexus] open link mark failed", error);
    env.toast("Could not open that link", { kind: "error" });
    return false;
  }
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
    layer.update(areaOf(state), spots);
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

  return () => {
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
