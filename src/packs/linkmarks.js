// Link marks: a small mark outside the top-left corner of every shape that links to a page, a block or a web address
// (and of text that holds such a link). Excalidraw's own link icon sits at the top-right corner of shapes that carry
// `link`, so the two never overlap; ours adds the kind of link and also marks text with [[Page]], #tag, ((uid)) or a URL
// and no link of its own. A click opens the link (Shift: sidebar). The setting is linkGlyphs; the command flips it for
// the session only. A mark on a file:// or ftp:// picture says so in its tooltip; Alt-click (or the "Attach local file"
// command) lets the person pick that file, since a page served over https cannot read either scheme. Bracket hiding for canvas text (setting linkBrackets) is installed here too: src/view/link-brackets.js.
// Idle cost: one scene-change check per editor change (the scene nonce) and nothing at all when no shape links.
import { areaOf, markedElements, placeMarks } from "../model/link-marks.js";
import { createGlyphLayer } from "../view/link-glyphs.js";
import { uiHoles } from "../view/ui-holes.js";
import { installLinkBrackets } from "../view/link-brackets.js";
import { openLinkRef } from "../host/link-open.js";
import { localImageLink } from "../host/web-images.js";
import { bump } from "../model/elements.js";
import { placedImage } from "../model/image-insert.js";
import { imageMimeOf, MAX_REPLACE_BYTES } from "../model/image-tools.js";
import { loadSizeIn, pickImageFileIn, readDataURLIn, withMime } from "./images.js";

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

const LOCAL_LINK = /^(ftp|file):\/\//i;
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const LOCAL_CLASS = "plexus-linkmark--local";

// { protocol: "file" | "ftp", name, isImage } for a file:// or ftp:// address, else null. The name is the last path
// segment, decoded (the host for a bare ftp:// address).
export function localFileInfo(url) {
  const text = typeof url === "string" ? url.trim() : "";
  const m = LOCAL_LINK.exec(text);
  if (!m) return null;
  const protocol = m[1].toLowerCase();
  const rest = text.slice(m[0].length).replace(/[?#].*$/, "");
  const segments = rest.split("/");
  let name = segments.filter(Boolean).pop() ?? "";
  if (protocol === "ftp" && segments.filter(Boolean).length <= 1 && !rest.includes("/")) name = rest;
  try { name = decodeURIComponent(name); } catch { /* keep as written */ }
  return { protocol, name, isImage: IMAGE_NAME.test(name) };
}

const localLabel = (url) => {
  const info = localFileInfo(url);
  return info ? `${info.protocol}: ${info.name || "file"} \u2014 click to copy the link (Alt-click: attach the file)` : "Copy link";
};

const localUrlOf = (el) => {
  if (!el || el.isDeleted) return null;
  const own = localImageLink(el)?.url;
  if (own) return own;
  return typeof el.link === "string" && LOCAL_LINK.test(el.link.trim()) ? el.link.trim() : null;
};

// What picking a file does to a placeholder: { patch, add }. An image keeps its box and takes the new file (fitted
// inside the box when meta has the natural size); anything else that carried the link is replaced by an image of the
// same box (add). The dead address moves to customData.originalLink.
export function placeholderPatch(el, fileId, meta = {}) {
  const url = localUrlOf(el);
  const rest = { ...(el.customData ?? {}) };
  delete rest.firebaseUrl;
  const customData = { ...rest, originalLink: url ?? undefined };
  if (!url) delete customData.originalLink;
  let box = { x: el.x, y: el.y, width: el.width, height: el.height };
  const nw = Number(meta.width);
  const nh = Number(meta.height);
  if (nw > 0 && nh > 0 && el.width > 0 && el.height > 0) {
    const k = Math.min(el.width / nw, el.height / nh);
    box = { x: el.x + (el.width - nw * k) / 2, y: el.y + (el.height - nh * k) / 2, width: nw * k, height: nh * k };
  }
  const link = typeof el.link === "string" && LOCAL_LINK.test(el.link.trim()) ? null : (el.link ?? null);
  if (el.type === "image") return { patch: { fileId, status: "saved", link, customData, ...box }, add: null };
  const made = placedImage({ elementId: meta.newId, fileId, url: url ?? "local", ...box });
  if (!made) return { patch: null, add: null };
  return { patch: { isDeleted: true }, add: { ...made, angle: el.angle || 0, groupIds: el.groupIds ?? [], frameId: el.frameId ?? null, link: null, index: null, customData } };
}

// Lets the person pick the picture for a file:// or ftp:// placeholder and swaps it in as one undo step. Nothing is
// fetched: the browser reads the file the person chose. Resolves true when the drawing changed.
export async function attachLocalFile(env, target, deps = {}) {
  if (!target || !localUrlOf(target)) { env.toast("Select a picture linked to a local file"); return false; }
  if (env.scripted?.()) { env.toast("Attach local file needs a file picker"); return false; }
  const editor = env.need ? env.need() : env.editor?.();
  if (!editor) return false;
  const pick = deps.pickFile ?? (() => pickImageFileIn(env.doc, "image/*"));
  const read = deps.readDataURL ?? ((file) => readDataURLIn(env.win)(file));
  const measure = deps.loadSize ?? ((dataURL) => loadSizeIn(env.win)(dataURL));
  const file = await pick();
  if (!file) return false;
  if (file.size > MAX_REPLACE_BYTES) { env.toast("That image is over 4 MB", { kind: "error" }); return false; }
  const mimeType = imageMimeOf(file);
  if (!mimeType) { env.toast("Pick a png, jpeg, gif, webp or svg image", { kind: "error" }); return false; }
  let dataURL = null;
  let size = {};
  try { dataURL = withMime(await read(file), mimeType); } catch { dataURL = null; }
  if (!dataURL) { env.toast("Could not read that image", { kind: "error" }); return false; }
  try { size = await measure(dataURL); } catch { size = {}; }
  const rnd = () => Math.random().toString(36).slice(2, 12);
  const fileId = env.newId?.() ?? `plx${rnd()}`;
  const newId = env.newId?.() ?? `plx${rnd()}`;
  if (!env.addFiles(editor, [{ id: fileId, dataURL, mimeType, created: Date.now() }])) { env.toast("Could not add the image file", { kind: "error" }); return false; }
  const selectId = target.type === "image" ? target.id : newId;
  const ok = env.apply(editor, "Attach local file", (current) => {
    const cur = current.find((e) => e.id === target.id && !e.isDeleted);
    if (!cur) return current;
    const { patch, add } = placeholderPatch(cur, fileId, { ...size, newId });
    if (!patch) return current;
    if (!add) return current.map((e) => (e === cur ? bump(cur, patch) : e));
    const bound = new Set((cur.boundElements ?? []).filter((b) => b?.type === "text").map((b) => b.id));
    return current.flatMap((e) => (e === cur ? [bump(cur, patch), add] : bound.has(e.id) ? [bump(e, { isDeleted: true })] : [e]));
  }, { select: [selectId] });
  env.toast(ok ? "File attached" : "Could not attach the file", ok ? undefined : { kind: "error" });
  return ok;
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
  let alt = false;
  const wired = new WeakSet();
  const open = (markId, { sidebar }) => {
    const mark = marks.find((m) => m.id === markId);
    if (!mark) return;
    const wantAttach = alt && mark.kind === "local";
    alt = false;
    if (!wantAttach) { openMark(env, mark.ref, { sidebar }); return; }
    const el = env.all(ed.app).find((e) => e.id === markId && !e.isDeleted);
    void attachLocalFile(env, el).catch((error) => { console.warn("[plexus] attach local file failed", error); env.toast("Could not attach the file", { kind: "error" }); });
  };
  // The layer reports a click without its modifier keys, so the local marks note Alt on the press that comes first.
  const decorate = () => {
    for (const node of layer?.root?.children ?? []) {
      if (!node.className?.includes?.(LOCAL_CLASS)) continue;
      const full = typeof node.title === "string" ? node.title.replace(/\nClick to copy$/, "") : "";
      if (full && node.title !== full) { node.title = full; node.setAttribute?.("aria-label", full.split("\n")[0]); }
      if (wired.has(node)) continue;
      wired.add(node);
      const note = (e) => { alt = !!e?.altKey; };
      node.addEventListener("pointerdown", note);
      node.addEventListener("mousedown", note);
    }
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
    for (const spot of spots) if (spot.kind === "local") spot.title = [localLabel(marks.find((m) => m.id === spot.id)?.ref?.url), spot.title].filter(Boolean).join("\n");
    if (!layer) layer = createGlyphLayer({ doc, onOpen: open });
    layer.update(areaOf(state), spots, () => uiHoles(doc, ed.el?.closest?.(".excalidraw") ?? ed.el ?? null));
    decorate();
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
    {
      id: "attachLocalFile",
      label: "Attach local file…",
      keywords: ["file://", "ftp", "local image", "placeholder", "picture", "pick file"],
      when: { min: 1 },
      hint: "Picks the file for a picture linked by file:// or ftp://",
      run: async () => {
        const editor = env.need?.() ?? env.editor?.();
        if (!editor) return;
        const target = (env.selected?.(editor.app, { groups: false, boundText: false }) ?? []).find((el) => localUrlOf(el));
        if (!target) { env.toast("Select a picture linked to a local file"); return; }
        await attachLocalFile(env, target);
      },
    },
  ];
}
