// Host side of lifting a photo back: decoding the photo, drawing the sheet as it was printed, the page text under a
// highlight, and the Roam reads and writes (sheet records, the Notes block of a PDF page, the kept photo).
// Pure parts: model/lift-lookup.js, model/lift-apply.js, model/pdf-highlight-write.js.
import { frameRenderingFor, framesShownIn } from "../packs/print.js";
import { plainKeys } from "../model/clip.js";
import { parseSheetRows, planOriginal, probeSize } from "../model/lift-lookup.js";
import { sheetIdsQuery } from "../model/lift-sheet.js";
import { formatDailyTitle } from "../model/sketch-log.js";
import { parseUploadResult } from "../model/file-tools.js";
import { createClipRoam, createPdfSource, detectPdfjs } from "./pdf-source.js";
import { sharedWriteLimiter } from "./write-limiter.js";

export const DECODE_SIDE = 4800;
export const SHEET_NOT_DRAWN = "Could not draw the printed sheet";

// A failure with words for the dialog.
export class LiftError extends Error {}
const AUTHOR_QUERY = "[:find ?title :in $ ?uid :where [?u :user/uid ?uid] [?u :user/display-page ?p] [?p :node/title ?title]]";
const HOME_QUERY = "[:find ?pg :in $ ?url :where [?p :pdf/url ?url] [?p :block/uid ?pg]]";
const TREE = "[:block/uid :block/string :block/props {:block/children [:block/uid :block/string :block/props {:block/children [:block/uid :block/string :block/props {:block/children [:block/uid :block/string :block/props]}]}]}]";

const many = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const nodeOf = (raw) => ({
  uid: raw?.[":block/uid"] ?? "",
  string: raw?.[":block/string"] ?? "",
  props: raw?.[":block/props"] ?? null,
  children: many(raw?.[":block/children"]).map(nodeOf),
});

// The photo as { data, width, height } (RGBA). maxSide shrinks the long side; 0 keeps the size up to DECODE_SIDE. With maxSide the
// decoder itself scales the photo down (resizeWidth, low quality; the height follows the aspect ratio), so a 48 MP photo is never
// held at full size for a quick look; the canvas then brings the long side to maxSide.
export async function decodePhoto(win, doc, file, { maxSide = 0 } = {}) {
  const make = win?.createImageBitmap ?? globalThis.createImageBitmap;
  if (typeof make !== "function") throw new Error("No image decoder");
  const bitmap = await (maxSide > 0
    ? make.call(win ?? globalThis, file, { resizeWidth: maxSide, resizeQuality: "low" })
    : make.call(win ?? globalThis, file));
  try {
    const size = probeSize(bitmap.width, bitmap.height, maxSide > 0 ? maxSide : DECODE_SIDE);
    const canvas = doc.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    const image = ctx.getImageData(0, 0, size.width, size.height);
    return { data: image.data, width: size.width, height: size.height };
  } finally {
    try { bitmap.close?.(); } catch { /* already closed */ }
  }
}

export const photoUrl = (win, file) => { try { return win?.URL?.createObjectURL?.(file) ?? ""; } catch { return ""; } };

// Everything a lift reads from or writes to Roam. api is roamAlphaAPI.
export function createLiftRoam(api) {
  const clip = createClipRoam(api);
  const pull = (pattern, uid) => { try { return api.data.pull(pattern, [":block/uid", uid]); } catch { return null; } };
  const q = (query, ...args) => { try { return api.data.q(query, ...args) || []; } catch { return []; } };
  const create = (parentUid, string, extra = {}) => api.data.block.create({
    location: { "parent-uid": parentUid, order: "last" },
    block: { uid: extra.uid || api.util.generateUID(), string, ...(extra.props ? { props: plainKeys(extra.props) } : {}) },
  });
  return {
    clip,
    generateUid: () => api.util.generateUID(),
    // Every plexus-sheet record in the graph, from this plugin or Plexus Diagram.
    records: () => parseSheetRows(q(sheetIdsQuery)),
    // One sheet record by its block uid (null when it is gone), without reading every record in the graph.
    record: (uid) => parseSheetRows([[uid, pull("[:block/string]", uid)?.[":block/string"] ?? "", pull("[:block/props]", uid)?.[":block/props"] ?? null]])[0] ?? null,
    authorTitle() {
      const uid = String(api.user?.uid?.() ?? "");
      return uid ? String(q(AUTHOR_QUERY, uid)[0]?.[0] ?? "") : "";
    },
    // The page that holds the PDF's highlights (`:pdf/url` equals the PDF's URL; else the block's own page): { pageUid, tree, pageAttrs }.
    homePage(pdfUid) {
      const url = clip.pdfUrl(pdfUid);
      const homes = url ? q(HOME_QUERY, url).map((r) => r[0]).filter(Boolean) : [];
      const pageUid = homes[0] || clip.pageUidOf(pdfUid);
      if (!pageUid) return null;
      const raw = pull(TREE, pageUid);
      const attrs = pull("[:pdf/content-hash :pdf/fingerprints]", pageUid) ?? {};
      return {
        pageUid,
        url,
        tree: many(raw?.[":block/children"]).map(nodeOf),
        pageAttrs: { contentHash: attrs[":pdf/content-hash"] ?? "", fingerprints: attrs[":pdf/fingerprints"] ?? [] },
      };
    },
    // The planned creates, one after the other through the shared write limiter.
    async writeOps(ops) {
      const limiter = sharedWriteLimiter(api);
      for (const op of ops) await limiter.run(() => create(op.parentUid, op.string, { uid: op.uid, props: op.props }));
    },
    async addChild(parentUid, string) {
      await sharedWriteLimiter(api).run(() => create(parentUid, string));
    },
    blockExists: (uid) => !!pull("[:block/uid]", uid)?.[":block/uid"],
    // Merges `lifted` into the sheet record's props and keeps every other prop.
    async writeLifted(uid, lifted) {
      const raw = pull("[:block/props]", uid);
      const props = plainKeys(raw?.[":block/props"] ?? {}) || {};
      const plexus = { ...(props.plexus ?? {}) };
      plexus.sheet = { ...(plexus.sheet ?? {}), lifted };
      await sharedWriteLimiter(api).run(() => api.data.block.update({ block: { uid, props: { ...props, plexus } } }));
    },
    async upload(file) {
      const send = api.file?.upload;
      if (typeof send !== "function") return "";
      try { return parseUploadResult(await send.call(api.file, { file, toast: { hide: true } }))?.url ?? ""; } catch (error) {
        console.warn("[plexus] lift photo upload failed", error);
        return "";
      }
    },
    today: (now = Date.now()) => formatDailyTitle(new Date(now)),
  };
}

// The sheet as printed, on a w x h canvas: the elements that overlap the paper, exported the way the print drew them.
// ed: the open editor; scene: the drawing's scene api (exportPng); env: the pack env (live, setAppState). Returns { data, width, height }.
export async function renderPrintedSheet({ env, ed, scene, record, w, h }) {
  const doc = env.doc;
  const canvas = doc.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  let restore = null;
  try {
    const print = record.print ?? { theme: "light", background: "white", includeFrames: framesShownIn(ed.app?.state?.frameRendering) };
    const state = (() => { try { return ed.app?.state; } catch { return undefined; } })();
    const shown = state?.frameRendering;
    const patch = frameRenderingFor(shown, print.includeFrames);
    let planState = state;
    if (patch && env.setAppState?.(ed, { frameRendering: patch })) {
      // The patched state is built here, not read back: Roam may not have applied the switch yet when the bounds are measured.
      planState = { ...state, frameRendering: patch };
      restore = () => { try { env.setAppState(ed, { frameRendering: shown ?? undefined }); } catch (error) { console.warn("[plexus] lift frame restore failed", error); } };
    }
    const plan = planOriginal({ sheet: record, w, h, elements: env.live(ed.app), appState: planState });
    if (plan?.ids.length && typeof scene?.exportPng === "function") {
      const blob = await scene.exportPng(plan.ids, { scale: plan.scale, padding: 0, background: "#ffffff", theme: print.theme === "dark" ? "dark" : "light" });
      if (!blob) throw new LiftError(SHEET_NOT_DRAWN);
      const make = env.win?.createImageBitmap ?? globalThis.createImageBitmap;
      const bitmap = await make.call(env.win ?? globalThis, blob);
      try { ctx.drawImage(bitmap, plan.draw.x, plan.draw.y, plan.draw.w, plan.draw.h); } finally { try { bitmap.close?.(); } catch { /* closed */ } }
    }
  } finally {
    restore?.();
  }
  const image = ctx.getImageData(0, 0, w, h);
  return { data: image.data, width: w, height: h };
}

// A PDF document for text reading: an open reader's, else Roam's pdf.js over the file bytes. Returns { pdf, close } or null.
export async function openPdfDocument({ api, win, doc, pdfUid, url }) {
  const reader = createPdfSource({ api, win, doc }).readerDocument(pdfUid);
  if (reader) return { pdf: reader, close: async () => {} };
  const lib = detectPdfjs(win);
  if (!lib || !url || typeof api?.file?.get !== "function") return null;
  try {
    const file = await api.file.get({ url });
    const bytes = typeof file?.arrayBuffer === "function" ? new Uint8Array(await file.arrayBuffer()) : null;
    if (!bytes) return null;
    const task = lib.lib.getDocument({ data: bytes });
    const pdf = await (task?.promise ?? task);
    return { pdf, close: async () => { try { await pdf?.destroy?.(); } catch { /* gone */ } try { await task?.destroy?.(); } catch { /* gone */ } } };
  } catch (error) {
    console.warn("[plexus] lift pdf open failed", error);
    return null;
  }
}

// Page size and text items of one page, for model/lift-lookup.js textInBox: { view, items } or null.
export async function readPageText(pdf, pageNumber) {
  try {
    const page = await pdf.getPage(pageNumber);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    return { view: { width: view.width, height: view.height, transform: view.transform }, items: content.items ?? [] };
  } catch (error) {
    console.warn("[plexus] lift page text failed", error);
    return null;
  }
}

export function photoFile(win, bytes, name, type = "image/jpeg") {
  const FileCtor = win?.File ?? globalThis.File;
  return typeof FileCtor === "function" ? new FileCtor([bytes], name, { type }) : null;
}
