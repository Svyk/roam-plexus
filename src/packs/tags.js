// Tags pack: hidden tags and notes on shapes. "Tag shapes…" stores them in customData (never drawn), "Select by tag…"
// selects every shape with a tag, Find on canvas (Cmd/Ctrl+F, src/packs/gestures.js) searches them with the text, and a
// small dot with the tags shows while the pointer is over a tagged shape. A tag written #page or [[Page]] names a real
// Roam page: it rides in the drawing block's "Refs in drawing" component (src/model/ref-carrier.js), which the link
// brackets pass (src/view/link-brackets.js) brings in line when the drawing closes, so the page links back to the
// drawing. "Refresh tag page links" writes that component now. The listeners of the hover dot exist only while the open
// drawing has tagged shapes.
import { applyChangedTo } from "../model/layer-tools.js";
import { drawingCarrierRefs, withRefCarrier } from "../model/ref-carrier.js";
import { elementBounds, sceneToViewport, viewportToScene } from "../model/scene.js";
import { elementsAtPoint } from "../model/hit-tools.js";
import {
  allTags, formatTags, hasAnyTags, hasTagData, idsWithTag, parseTags, planClearTags, planTagging, sharedTagData, tagPages, tagsOf, taggable,
} from "../model/tag-tools.js";
import { createTagDot, dotText } from "../view/tag-dot.js";
import { openTagFind, revealPatch } from "../view/tag-find.js";

export const id = "tags";
export const group = "Select and view";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const ANY = "\u0000any";
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const refocus = (ed) => {
  try { const el = ed?.el; if (el?.focus) el.focus({ preventScroll: true }); } catch { /* canvas gone */ }
};

// ---------------------------------------------------------------- the refs component

// Rewrites the drawing block's "Refs in drawing" component from the open drawing now: refs shown as words plus the pages
// the tags name. -> { action: "updated" | "same" | "skipped" }, null on error (toasted).
export async function refreshTagCarrier(env, ed) {
  const data = env.api?.data;
  if (typeof data?.pull !== "function" || typeof data?.block?.update !== "function" || !ed?.drawingUid) return null;
  try {
    const raw = data.pull("[:block/string]", [":block/uid", ed.drawingUid]);
    const string = raw?.[":block/string"];
    const next = typeof string === "string" ? withRefCarrier(string, drawingCarrierRefs(env.all(ed.app))) : null;
    if (next == null) return { action: "skipped" };
    if (next === string) return { action: "same" };
    await data.block.update({ block: { uid: ed.drawingUid, string: next } });
    return { action: "updated" };
  } catch (error) {
    console.warn("[plexus] tag page links failed", error);
    env.toast("Could not link the tag pages", { kind: "error" });
    return null;
  }
}

// ---------------------------------------------------------------- commands

export async function tagShapes(env) {
  const ed = env.need();
  if (!ed) return false;
  const els = env.needSelection(ed, { message: "Select the shapes to tag" });
  if (!els) return false;
  const ids = els.map((e) => e.id);
  const shapes = taggable(env.all(ed.app), ids);
  if (!shapes.length) { env.toast("Select the shapes to tag"); return false; }
  const shown = sharedTagData(shapes);
  const values = await env.form({
    title: shapes.length === 1 ? "Tag shape" : `Tag ${shapes.length} shapes`,
    submitLabel: "Save",
    fields: [
      { key: "tags", type: "text", label: "Tags", value: formatTags(shown.tags), hint: "Separate with commas. #page or [[Page]] links the drawing to that page" },
      { key: "note", type: "text", label: "Note", value: shown.note, hint: "Searchable, never drawn" },
      { key: "clear", type: "checkbox", label: "Remove every tag and note", value: false },
    ],
  });
  if (!values) return false;
  const typed = parseTags(values.tags);
  const note = String(values.note ?? "");
  const plan = (current) => {
    const now = taggable(current, ids);
    return values.clear ? planClearTags(now) : planTagging(now, typed, note, shown);
  };
  const probe = plan(env.all(ed.app));
  if (!probe.size) { env.toast("Nothing to change"); return false; }
  const ok = env.apply(ed, values.clear ? "Remove tags" : "Tag shapes", (current) => {
    const changed = plan(current);
    return changed.size ? applyChangedTo(current, changed) : current;
  });
  if (!ok) return false;
  env.toast(values.clear ? `Removed tags from ${plural(probe.size, "shape")}` : `Tagged ${plural(probe.size, "shape")}`);
  return true;
}

export async function selectByTag(env, tag = null) {
  const ed = env.need();
  if (!ed) return false;
  const scene = env.all(ed.app);
  const tags = allTags(scene);
  if (!tags.length) { env.toast("No shape has a tag yet"); return false; }
  let want = typeof tag === "string" && tag ? tag : null;
  if (!want) {
    const total = idsWithTag(scene).length;
    const picked = await env.pick({
      title: "Select by tag",
      items: [{ id: ANY, label: `Every tagged shape (${total})` }, ...tags.map((t) => ({ id: t.tag, label: `${t.tag} (${t.count})` }))],
    });
    if (!picked) return false;
    want = picked.id === ANY ? "" : picked.id;
  }
  const ids = idsWithTag(env.all(ed.app), want);
  if (!ids.length) { env.toast("No shape has that tag"); return false; }
  env.select(ed, ids);
  refocus(ed);
  return true;
}

// Find on canvas for a drawing that has tags or notes. Returns true when the box opened.
export function openTagFindFor(env, ed) {
  if (!ed?.app || env.scripted?.()) return false;
  const handle = openTagFind({
    doc: env.doc,
    elements: () => env.live(ed.app),
    select: (id) => { env.select(ed, [id]); },
    reveal: (id) => {
      const el = env.live(ed.app).find((x) => x.id === id);
      const patch = el ? revealPatch(ed.app.state, el) : null;
      if (patch) env.setAppState(ed, patch);
    },
    onClose: () => refocus(ed),
  });
  return !!handle;
}

export { hasAnyTags };

// ---------------------------------------------------------------- hover dot

// Watches the open drawing's scene (one change check per animation frame) and keeps a pointermove listener only while
// some shape is tagged. The listener does one selector test per move and one hit test per frame.
function hoverDot(env) {
  const doc = env.doc;
  const win = env.win ?? doc?.defaultView ?? null;
  const dot = createTagDot(doc);
  let editor = null;
  let offScene = null;
  let offMove = null;
  let tagged = [];
  let nonce = null;
  let sceneFrame = null;
  let moveFrame = null;
  let point = null;

  const raf = (fn) => {
    if (typeof win?.requestAnimationFrame === "function") { const h = win.requestAnimationFrame(fn); return () => win.cancelAnimationFrame?.(h); }
    const h = setTimeout(fn, 16);
    return () => clearTimeout(h);
  };
  const nonceOf = (app) => {
    try { return app.scene?.getSceneNonce?.() ?? null; } catch { return null; }
  };

  const hit = () => {
    moveFrame = null;
    const ed = editor;
    if (!ed || !point || !tagged.length) { dot.hide(); return; }
    const state = ed.app.state ?? {};
    const scene = viewportToScene({ x: point.x, y: point.y, appState: state });
    const found = elementsAtPoint(tagged, scene, 6)[0];
    if (!found) { dot.hide(); return; }
    const b = elementBounds(found);
    const at = sceneToViewport({ x: b[2], y: b[1], appState: state });
    dot.show(at, dotText(tagsOf(found).length ? tagsOf(found) : ["note"]));
  };
  const onMove = (e) => {
    const t = e.target;
    let onCanvas = false;
    try { onCanvas = !!t?.matches?.(CANVAS); } catch { onCanvas = false; }
    if (!onCanvas) { if (dot.isShown()) dot.hide(); return; }
    point = { x: e.clientX, y: e.clientY };
    if (!moveFrame) moveFrame = raf(hit);
  };

  const scan = () => {
    sceneFrame = null;
    const ed = editor;
    if (!ed?.app) return;
    const n = nonceOf(ed.app);
    if (n !== null && n === nonce) return;
    nonce = n;
    tagged = env.live(ed.app).filter(hasTagData);
    if (tagged.length && !offMove) offMove = env.listen(doc, "pointermove", onMove, { capture: true, passive: true });
    else if (!tagged.length && offMove) { offMove(); offMove = null; point = null; dot.hide(); }
  };
  const onScene = () => { if (!sceneFrame) sceneFrame = raf(scan); };

  const detach = () => {
    try { offScene?.(); } catch { /* gone */ }
    offScene = null;
    if (sceneFrame) { sceneFrame(); sceneFrame = null; }
    if (moveFrame) { moveFrame(); moveFrame = null; }
    if (offMove) { offMove(); offMove = null; }
    editor = null;
    tagged = [];
    nonce = null;
    point = null;
    dot.hide();
  };
  const attach = (ed) => {
    detach();
    editor = ed;
    try { const off = ed.app?.onChangeEmitter?.on?.(onScene); offScene = typeof off === "function" ? off : null; } catch { offScene = null; }
    scan();
  };

  const offOpen = env.onEditorOpen?.((ed) => attach(ed));
  const offClose = env.onEditorClose?.(() => detach());
  return () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    detach();
    dot.dispose();
  };
}

export function setup(env) {
  if (typeof env.onEditorOpen !== "function" || !env.doc?.body) return () => {};
  return hoverDot(env);
}

export function commands(env) {
  return [
    {
      id: "tag-shapes", label: "Tag shapes…", keywords: ["tag", "note", "label", "metadata", "search", "page", "link", "hidden"], when: { min: 1 }, interactive: true,
      hint: "Adds hidden tags and a note that Find can search",
      run: () => tagShapes(env),
    },
    {
      id: "select-by-tag", label: "Select by tag…", keywords: ["tag", "find", "select", "tagged", "note"], when: "any", interactive: true,
      hint: "Selects every shape that carries a tag",
      run: () => selectByTag(env),
    },
    {
      id: "refresh-tag-links", label: "Refresh tag page links", keywords: ["tag", "backlink", "page", "link", "reference"], when: "any",
      hint: "Links the tag pages now; closing the drawing also does",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const pages = tagPages(env.all(ed.app));
        const result = await refreshTagCarrier(env, ed);
        if (result?.action === "updated") env.toast(pages.length ? `Linked ${plural(pages.length, "page")} to this drawing` : "No tag names a page; links updated");
        else if (result?.action === "same") env.toast(pages.length ? "Tag page links are up to date" : "No tag names a page");
        else if (result?.action === "skipped") env.toast("Could not read this drawing's block");
      },
    },
  ];
}
