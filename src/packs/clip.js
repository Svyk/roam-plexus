// Clippings (RP-E1): a passage cut from a PDF in Roam's reader and placed on the open drawing as the real typeset page
// region, with the page's highlights painted on top. The pin is the same block Plexus Diagram writes (model/pdf-pin.js).
// Pure logic: model/clip.js and model/pdf-pin.js. Reader, pdf.js and Roam reads: host/pdf-source.js.
import { replaceById } from "../model/elements.js";
import { CLIP_WIDTH, clipElementSpec, clipOf, fracFromHighlight, paintList, pdfUrlOf, refreshPlan, refreshedElement, resolvePdfBlock } from "../model/clip.js";
import { refreshAnchors } from "../model/margin.js";
import { dataURLToBytes, parseUploadResult } from "../model/file-tools.js";
import { commitClipPin, planClipPin } from "../model/pdf-pin.js";
import { createClipRoam, createPdfSource, freshSelection, measureRemembered, readerSelection, rememberSelection } from "../host/pdf-source.js";

export const id = "clip";
export const group = "Clippings";

const CAPTION_CAP = 300;
const NEED_RENDERER = "Open this PDF once in Roam, or install Plexus Extras";
const NO_DRAWING = "Open a drawing first";

let remembered = null;

const partsOf = (env, deps = {}) => ({
  roam: deps.roam ?? createClipRoam(env.api),
  source: deps.source ?? createPdfSource({ api: env.api, win: env.win, doc: env.doc }),
});

async function upload(env, dataURL, name) {
  const send = env.api?.file?.upload;
  const FileCtor = env.win?.File ?? globalThis.File;
  const decoded = dataURLToBytes(dataURL);
  if (typeof send !== "function" || typeof FileCtor !== "function" || !decoded) return null;
  try {
    const file = new FileCtor([decoded.bytes], name, { type: "image/png" });
    return parseUploadResult(await send.call(env.api.file, { file, toast: { hide: true } }))?.url ?? null;
  } catch (error) {
    console.warn("[plexus] clip upload failed", error);
    return null;
  }
}

const failText = (rendered) => (rendered?.error === "no-renderer" ? NEED_RENDERER : "Could not draw that passage");

// Pin (reused at IoU >= 0.9), render, upload, then at most two block creates and one scene update.
async function clipInto(env, deps, { pdfUid, page, frac, caption = "", hl = "", lineFrac = 0 }) {
  const editor = env.editor?.();
  if (!editor) { env.toast(NO_DRAWING); return null; }
  const { roam, source } = partsOf(env, deps);
  const url = roam.pdfUrl(pdfUid);
  if (!url) { env.toast("Could not find that PDF"); return null; }
  const found = roam.pinsOn(pdfUid);
  let plan = planClipPin({
    regions: found.pins, pdfUid, page, frac, caption: String(caption ?? "").slice(0, CAPTION_CAP),
    containerUid: found.containerUid, pinUid: roam.generateUid(),
  });
  if (plan.error) { env.toast("Could not clip that passage"); return null; }
  const rendered = await source.renderClip({ pdfUid, url, page, frac: plan.frac, highlights: roam.highlightsFor(pdfUid, page), annotations: roam.annotationsFor?.(pdfUid, page) ?? [], targetWidth: CLIP_WIDTH, settle: plan.reused ? null : { lineFrac } });
  if (!rendered?.dataURL) { env.toast(failText(rendered), { kind: "error" }); return null; }
  if (!plan.reused && rendered.frac) {
    const settled = planClipPin({
      regions: found.pins, pdfUid, page, frac: rendered.frac, caption: String(caption ?? "").slice(0, CAPTION_CAP),
      containerUid: found.containerUid, pinUid: plan.uid,
    });
    if (!settled.error) plan = settled;
  }
  const now = env.editor?.();
  if (!now || now.app !== editor.app) { env.toast(NO_DRAWING); return null; }
  const imageUrl = await upload(env, rendered.dataURL, `clip-p${page}.png`);
  if (!imageUrl) { env.toast("Could not upload the clipping", { kind: "error" }); return null; }
  let pin;
  try { pin = await commitClipPin(roam.io, plan); } catch (error) {
    console.warn("[plexus] clip pin write failed", error);
    env.toast("Could not save the source pin", { kind: "error" });
    return null;
  }
  if (!pin.uid) { env.toast("Could not save the source pin", { kind: "error" }); return null; }
  const fileId = env.newId();
  const made = Date.now();
  const el = clipElementSpec({
    elementId: env.newId(), fileId, url: imageUrl, center: env.center(editor.app), size: rendered, pin: pin.uid, pdf: pdfUid, page, frac: plan.frac, hl, made,
  });
  if (!el || !env.addFiles(editor, [{ id: fileId, dataURL: rendered.dataURL, mimeType: "image/png", created: made }])) {
    env.toast("Could not add the clipping", { kind: "error" });
    return null;
  }
  if (!env.insert(editor, "Clip PDF passage", [el])) return null;
  env.toast(pin.reused ? "Clipped (source pin reused)" : "Clipped");
  return { id: el.id, pin: pin.uid, reused: pin.reused, writes: pin.writes };
}

export async function clipSelection(env, deps = {}) {
  if (!env.editor?.()) { env.toast(NO_DRAWING); return null; }
  const read = deps.readSelection ?? (() => readerSelection(env.win));
  const sel = read() ?? measureRemembered(freshSelection(remembered));
  if (!sel) { env.toast("Select text in a PDF reader first"); return null; }
  const out = await clipInto(env, deps, { pdfUid: sel.pdfUid, page: sel.page, frac: sel.frac, caption: sel.text, lineFrac: sel.lineFrac });
  if (out) remembered = null;
  return out;
}

// The block menu entry: a highlight block becomes a clipping of its rectangle.
export async function clipFromHighlight(env, uid, deps = {}) {
  if (!env.editor?.()) { env.toast(NO_DRAWING); return null; }
  const { roam } = partsOf(env, deps);
  const block = roam.block(uid);
  const spot = fracFromHighlight(block?.props);
  if (!spot) { env.toast("That highlight has no page position"); return null; }
  // Roam writes a highlight on the PDF's home page (the page with `:pdf/url`), which need not hold the PDF block: look for it
  // graph-wide by that URL when this page has none.
  const pageUrl = roam.pageUrlOf?.(uid) ?? "";
  let candidates = roam.pdfBlocksOnPageOf(uid);
  if (pageUrl && !candidates.some((b) => pdfUrlOf(b.string) === pageUrl)) {
    const wide = roam.pdfBlocksByUrl?.(pageUrl) ?? [];
    if (wide.length) candidates = wide;
  }
  const pdf = resolvePdfBlock(candidates, block, pageUrl);
  if (!pdf) { env.toast("Could not find the PDF for that highlight"); return null; }
  return clipInto(env, deps, { pdfUid: pdf.uid, page: spot.page, frac: spot.frac, caption: spot.text, hl: uid });
}

export async function refreshClippings(env, deps = {}) {
  const editor = env.editor?.();
  if (!editor) { env.toast(NO_DRAWING); return null; }
  const plan = refreshPlan(env.selected(editor.app, { groups: true, boundText: false }));
  if (!plan.length) { env.toast("Select a clipping first"); return null; }
  return refreshPlanned(env, deps, editor, plan);
}

// Redraws the clippings with these element ids (a lift refreshes the clippings of the page it just highlighted).
// `undo: false` leaves no undo step of its own (a lift's refresh is part of the lift's one step).
export async function refreshClippingsById(env, deps = {}, ids = [], { quiet = false, undo = true } = {}) {
  const editor = env.editor?.();
  if (!editor) return null;
  const plan = refreshPlan(env.live(editor.app), ids);
  return plan.length ? refreshPlanned(env, deps, editor, plan, { quiet, undo }) : null;
}

async function refreshPlanned(env, deps, editor, plan, { quiet = false, undo = true } = {}) {
  const { roam, source } = partsOf(env, deps);
  const done = [];
  let missing = "";
  for (const { id: elementId, clip } of plan) {
    const highlights = roam.highlightsFor(clip.pdf, clip.pg);
    const rendered = await source.renderClip({
      pdfUid: clip.pdf, url: roam.pdfUrl(clip.pdf), page: clip.pg, frac: clip.f, highlights, annotations: roam.annotationsFor?.(clip.pdf, clip.pg) ?? [], targetWidth: CLIP_WIDTH,
    });
    if (!rendered?.dataURL) { missing = failText(rendered); continue; }
    const url = await upload(env, rendered.dataURL, `clip-p${clip.pg}.png`);
    if (!url) { missing = "Could not upload the clipping"; continue; }
    done.push({ id: elementId, fileId: env.newId(), url, dataURL: rendered.dataURL, paint: paintList(highlights, clip.f) });
  }
  if (!done.length) { env.toast(missing || "Could not refresh the clippings", { kind: "error" }); return null; }
  const now = env.editor?.();
  if (!now || now.app !== editor.app) { env.toast(NO_DRAWING); return null; }
  const made = Date.now();
  if (!env.addFiles(editor, done.map((d) => ({ id: d.fileId, dataURL: d.dataURL, mimeType: "image/png", created: made })))) {
    env.toast("Could not add the pictures", { kind: "error" });
    return null;
  }
  const ok = env.apply(editor, "Refresh clippings", (current) => {
    const changed = new Map();
    for (const d of done) {
      const el = current.find((e) => e.id === d.id);
      const next = el ? refreshedElement(el, { fileId: d.fileId, url: d.url, made }) : null;
      if (!next) continue;
      changed.set(d.id, next);
      // Anchors of linked highlights follow the refreshed paint: re-placed over a moved highlight, removed when it is gone.
      for (const [id, anchor] of refreshAnchors(current, next, d.paint)) changed.set(id, anchor);
    }
    return replaceById(current, changed);
  }, undo ? {} : { undo: false });
  if (!ok) return null;
  if (!quiet || done.length !== plan.length) env.toast(done.length === plan.length ? `Refreshed ${done.length} clipping${done.length === 1 ? "" : "s"}` : `Refreshed ${done.length} of ${plan.length}: ${missing}`);
  return { refreshed: done.map((d) => d.id) };
}

// Remembers the last selection made in a reader: the command list can take the selection away before a command runs. The
// listener only keeps the page element, a copy of the range and the time; the measuring waits for the command.
export function setup(env) {
  if (typeof env.listen !== "function" || !env.doc) return () => {};
  return env.listen(env.doc, "selectionchange", () => {
    const kept = rememberSelection(env.win);
    if (kept) remembered = kept;
  });
}

export function commands(env, deps = {}) {
  return [
    {
      id: "selection",
      label: "Clip PDF selection",
      keywords: ["pdf", "poster", "excerpt", "passage", "paper", "highlight", "cut", "scissors", "clipping"],
      when: "any",
      hint: "Cuts the selected PDF passage onto the drawing",
      run: () => clipSelection(env, deps),
    },
    {
      id: "refresh",
      label: "Refresh clipping",
      keywords: ["pdf", "poster", "highlights", "update", "redraw", "clipping"],
      when: { min: 1, types: ["image"], match: (el) => !!clipOf(el) },
      hint: "Redraws a clipping with the page's current highlights",
      run: () => refreshClippings(env, deps),
    },
  ];
}
