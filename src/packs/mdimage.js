// Markdown images: a Roam block (with its children) drawn on the canvas as an SVG picture that keeps a link to the
// block. Refresh redraws the ones whose block changed (also when a drawing opens); Edit writes the block text back.
// Graph writes happen only from Edit, an explicit command.
import { bump, newElement, replaceById } from "../model/elements.js";
import { baseElement } from "../model/embeds.js";
import { svgToDataURL } from "../model/svg-to-elements.js";
import { MD_WIDTH, mdPlainText, renderBlockSvg } from "../model/md-render.js";
import {
  MD_MAX_WIDTH, MD_MIN_WIDTH, clampedWidth, isMdImage, mdImagesIn, mdMeta, mdTreePattern, readMdTree, readStyle,
  readWidth, refUids, refreshPatch, treeHash,
} from "../model/md-image.js";
import { openEmbedPicker } from "../view/embed-picker.js";

export const id = "mdimage";
export const group = "Embeds";

const memory = new Map();
const STYLE_OPTIONS = [{ value: "plain", label: "Plain" }, { value: "card", label: "Card" }];
const WHEN_ONE = { min: 1, max: 1, types: ["image"], match: isMdImage };
const GONE = "The source block is gone";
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

function draw(source, { width, style, measure }) {
  return renderBlockSvg(source.tree, { width, style, measure, resolveRef: (uid) => source.refs.get(uid) ?? null });
}

function addRender(env, ed, render) {
  const fileId = env.newId();
  const ok = env.addFiles(ed, [{ id: fileId, dataURL: svgToDataURL(render.svg), mimeType: "image/svg+xml", created: Date.now() }]);
  return ok ? fileId : null;
}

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

// Redraws every unlocked markdown image whose block changed. One write when something changed, none otherwise.
// `quiet` (the refresh on open) writes without an undo step.
export function refreshScene(env, ed, { measure = makeMeasure(env), quiet = false } = {}) {
  const images = mdImagesIn(env.all(ed.app)).filter((el) => !el.locked);
  if (!images.length) return { updated: 0, missing: 0, total: 0 };
  const patches = new Map();
  let missing = 0;
  for (const el of images) {
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) { missing++; continue; }
    if (source.hash === md.hash) continue;
    const style = readStyle(md.style);
    const render = draw(source, { width: clampedWidth(md.width ?? MD_WIDTH), style, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) continue;
    patches.set(el.id, refreshPatch(el, { fileId, render, uid: md.uid, hash: source.hash, style }));
  }
  if (patches.size) {
    env.apply(ed, "Refresh markdown images", (current) => replaceById(current, new Map(current.filter((el) => patches.has(el.id)).map((el) => [el.id, bump(el, patches.get(el.id))]))), quiet ? { undo: false } : undefined);
  }
  return { updated: patches.size, missing, total: images.length };
}

export function commands(env) {
  const measure = makeMeasure(env);
  const last = () => ({ width: memory.get("width") ?? MD_WIDTH, style: memory.get("style") ?? "plain" });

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
      answer = { uid: String(got.uid ?? "").replace(/^\(\(|\)\)$/g, "").trim(), width: got.width, style: got.style };
    } else {
      const got = await pickSource(env, ed);
      if (!got) return;
      if (got.invalid) return env.toast("Pick a block or a page");
      const resolved = resolvePick(env, got);
      if (!resolved.uid) return env.toast(resolved.toast);
      answer = { uid: resolved.uid, ...last() };
    }
    const width = readWidth(answer.width);
    if (width == null) return env.toast(`Width must be between ${MD_MIN_WIDTH} and ${MD_MAX_WIDTH}`);
    const style = readStyle(answer.style);
    const source = answer.uid ? readSource(env, answer.uid) : null;
    if (!source) return env.toast("That block was not found");
    memory.set("width", width);
    memory.set("style", style);
    const render = draw(source, { width, style, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) return env.toast("Could not add the image file");
    const c = env.center(ed.app);
    const x = Math.round((c?.x ?? 0) - render.width / 2);
    const y = Math.round((c?.y ?? 0) - render.height / 2);
    const link = source.tree.page ? `[[${source.tree.string}]]` : `((${source.tree.uid}))`;
    const image = {
      ...baseElement(env.newId(), "image", x, y, render.width, render.height),
      strokeColor: "transparent", fileId, status: "saved", scale: [1, 1], crop: null, link,
      customData: { plexusMd: { uid: source.tree.uid, hash: source.hash, width: render.width, style } },
    };
    env.insert(ed, "Markdown image from block", [image]);
  };

  const oneSelected = (ed) => {
    const list = env.selected(ed.app, { groups: false, boundText: false }).filter(isMdImage);
    if (list.length !== 1) { env.toast("Select one markdown image"); return null; }
    if (list[0].locked) { env.toast("That image is locked"); return null; }
    return list[0];
  };

  const edit = async () => {
    const ed = env.need();
    if (!ed) return;
    const el = oneSelected(ed);
    if (!el) return;
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) return env.toast(GONE);
    const page = source.tree.page;
    const oldWidth = clampedWidth(md.width ?? MD_WIDTH);
    const fields = [];
    if (!page) fields.push({ key: "text", label: "Block text (edit children in Roam)", type: "textarea", value: source.tree.string });
    fields.push(
      { key: "width", label: "Width", type: "number", value: oldWidth, min: MD_MIN_WIDTH, max: MD_MAX_WIDTH, step: 10 },
      { key: "style", label: "Style", type: "select", value: readStyle(md.style), options: STYLE_OPTIONS },
    );
    const openInSidebar = async () => {
      try { await env.host?.openBlock?.(md.uid, { sidebar: true }); } catch (error) { console.warn("[plexus] open block failed", error); }
    };
    const buttons = env.scripted() ? [] : [{ label: page ? "Open page in sidebar" : "Open block in sidebar", onClick: openInSidebar }];
    const got = await env.form({ title: "Edit markdown image", submitLabel: "Save", fields, buttons });
    if (!got) return;
    const width = readWidth(got.width);
    if (width == null) return env.toast(`Width must be between ${MD_MIN_WIDTH} and ${MD_MAX_WIDTH}`);
    const style = readStyle(got.style);
    if (!page && typeof got.text === "string" && got.text !== source.tree.string) {
      const update = env.api?.data?.block?.update ?? env.api?.updateBlock;
      if (typeof update !== "function") return env.toast("Could not write the block", { kind: "error" });
      try { await update({ block: { uid: md.uid, string: got.text } }); } catch (error) {
        console.warn("[plexus] markdown block write failed", error);
        return env.toast("Could not write the block", { kind: "error" });
      }
    }
    // Read again either way: the block or its children may have changed in the sidebar while the form was open.
    const next = readSource(env, md.uid);
    if (!next) return env.toast(GONE);
    const render = draw(next, { width, style, measure });
    const fileId = addRender(env, ed, render);
    if (!fileId) return env.toast("Could not add the image file");
    const patch = refreshPatch(el, { fileId, render, uid: md.uid, hash: next.hash, style, oneToOne: width !== oldWidth });
    env.apply(ed, "Edit markdown image", (current) => replaceById(current, new Map(current.filter((e) => e.id === el.id).map((e) => [e.id, bump(e, patch)]))), { select: [el.id] });
  };

  const refresh = () => {
    const ed = env.need();
    if (!ed) return;
    const out = refreshScene(env, ed, { measure });
    if (!out.total) return env.toast("No markdown images in this drawing");
    env.toast(out.missing ? `Updated ${out.updated}, ${plural(out.missing, "source")} gone` : `Updated ${out.updated}`);
  };

  const toText = () => {
    const ed = env.need();
    if (!ed) return;
    const el = oneSelected(ed);
    if (!el) return;
    const md = mdMeta(el);
    const source = readSource(env, md.uid);
    if (!source) return env.toast(GONE);
    const text = mdPlainText(source.tree, { resolveRef: (uid) => source.refs.get(uid) ?? null });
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
    { id: "edit", label: "Edit markdown image…", keywords: ["markdown", "block", "text", "width", "card"], when: WHEN_ONE, hint: "Edits the block text, width and style", run: edit },
    { id: "refresh", label: "Refresh markdown images", keywords: ["markdown", "update", "reload", "redraw"], when: "any", hint: "Redraws images whose block changed", run: refresh },
    { id: "toText", label: "Markdown image to text", keywords: ["markdown", "convert", "plain", "unrender"], when: WHEN_ONE, hint: "Replaces the image with the block's plain text", run: toText },
  ];
}

// Quietly redraws changed markdown images once a drawing has loaded. One scan and no Roam reads when there are none.
export function setup(env) {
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
      if (!mdImagesIn(env.all(ed.app)).length) return;
      try { refreshScene(env, ed, { quiet: true }); } catch (error) { console.warn("[plexus] markdown refresh failed", error); }
    };
    go();
  };
  const offOpen = env.onEditorOpen?.(onOpen) ?? (() => {});
  const offClose = env.onEditorClose?.(() => closePicker()) ?? (() => {});
  return () => {
    stopped = true;
    const clear = win?.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout;
    for (const t of timers) clear(t);
    timers.clear();
    offOpen();
    offClose();
    closePicker();
    memory.clear();
  };
}
