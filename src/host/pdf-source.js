// Host side of clippings: the pdf.js document behind a PDF block, the selection inside Roam's reader, the Roam reads and
// writes a clipping needs (pins, highlights on the page), and the render of one page region to a PNG.
// Reader fibers and pdf.js detection follow Plexus Diagram (src/model/pdf-drag.js, read-pane-model.js, view/pdf-first-page.js).
import { CLIP_ALPHA, CLIP_PAD, clipScale, fracFromSelection, highlightsOnPage, isHighlightProps, paintList, paintMarks, paintOnto, pdfUrlOf, plainKeys } from "../model/clip.js";
import { pdfAnnotationsOnPage } from "../model/pdf-annotations.js";
import { checkExtras, pdfGate } from "../model/extras-compat.js";
import { PDF_SCALES } from "../model/extras-pdf.js";
import { pinsOf } from "../model/pdf-pin.js";

const UID = /^[A-Za-z0-9_-]{9}$/;
const FIBER_LIMIT = 40;
const GLOBAL_KEYS = ["pdfjsLib", "pdfjs", "PDFJS"];
const PDF_BLOCK = /^\s*\{\{(?:\[\[pdf\]\]|pdf):/i;
const SELECTION_FRESH_MS = 90000;

export function fiberOf(node) {
  if (!node || typeof node !== "object") return null;
  let keys = [];
  try { keys = Object.keys(node); } catch { return null; }
  for (const key of keys) {
    if (!key.startsWith("__reactFiber")) continue;
    const fiber = node[key];
    if (fiber && typeof fiber === "object") return fiber;
  }
  return null;
}

// The loaded pdf.js document of an open Roam reader. Older builds keep it on the viewer instance; newer ones pass a
// `pdfDocument` prop (or a getViewer() on the highlighter's context value) a few fibers above `.PdfHighlighter`.
export function pdfDocumentFromFiber(fiber) {
  const isDoc = (value) => Boolean(value) && typeof value === "object" && typeof value.getPage === "function";
  const isViewer = (v) => Boolean(v) && typeof v === "object" && "currentScaleValue" in v;
  let current = fiber;
  const seen = new Set();
  for (let depth = 0; depth < FIBER_LIMIT && current && typeof current === "object" && !seen.has(current); depth += 1) {
    seen.add(current);
    const node = current.stateNode && typeof current.stateNode === "object" ? current.stateNode : null;
    const props = current.memoizedProps && typeof current.memoizedProps === "object" ? current.memoizedProps : null;
    const value = props?.value;
    let viewer = null;
    if (value && typeof value === "object" && typeof value.getViewer === "function") {
      try { viewer = value.getViewer(); } catch { viewer = null; }
    }
    const candidates = [node?.viewer?.pdfDocument, props?.pdfDocument, node?.props?.pdfDocument, props?.pdf, isViewer(viewer) ? viewer.pdfDocument : null];
    for (const candidate of candidates) if (isDoc(candidate)) return candidate;
    current = current.return;
  }
  return null;
}

// Roam's own pdf.js (a global), when one is exposed. Whether its worker is set up shows when a document is opened.
export function detectPdfjs(win) {
  if (!win || typeof win !== "object") return null;
  for (const key of GLOBAL_KEYS) {
    let lib = null;
    try { lib = win[key]; } catch { lib = null; }
    if (!lib || (typeof lib !== "object" && typeof lib !== "function") || typeof lib.getDocument !== "function") continue;
    return { lib, key };
  }
  return null;
}

const closest = (node, selector) => {
  let el = node;
  if (el && el.nodeType === 3) el = el.parentElement ?? el.parentNode;
  return el && typeof el.closest === "function" ? el.closest(selector) : null;
};

// The uid of the block a reader sits in: the last nine characters of the nearest block input's id.
export function blockUidOfNode(node) {
  const holder = closest(node, '[id^="block-input-"], .roam-block');
  const id = String(holder?.id ?? "");
  const uid = id.slice(-9);
  return UID.test(uid) ? uid : "";
}

// The text selected inside a Roam PDF reader, as { pdfUid, page, frac, text }. Null when nothing readable is selected.
export function readerSelection(win) {
  let sel = null;
  try { sel = win?.getSelection?.() ?? null; } catch { sel = null; }
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const start = range.startContainer;
  const pageEl = closest(start, ".page[data-page-number]");
  if (!pageEl || !closest(pageEl, ".rm-pdf-container, .PdfHighlighter")) return null;
  const page = Number(pageEl.getAttribute?.("data-page-number") ?? pageEl.dataset?.pageNumber);
  const pdfUid = blockUidOfNode(pageEl);
  if (!Number.isInteger(page) || page < 1 || !pdfUid) return null;
  const spans = pageEl.querySelectorAll?.(".textLayer span") ?? [];
  const lineRects = Array.from(spans, (el) => el.getBoundingClientRect());
  const frac = fracFromSelection({ selRects: range.getClientRects?.() ?? [], lineRects, pageRect: pageEl.getBoundingClientRect(), pad: CLIP_PAD });
  if (!frac) return null;
  const text = String(sel.toString?.() ?? "").replace(/\s+/g, " ").trim();
  return { pdfUid, page, frac, text };
}

// The newest remembered selection when it is recent enough (the command list takes focus, which can clear the live one).
export function freshSelection(remembered, now = Date.now(), maxMs = SELECTION_FRESH_MS) {
  if (!remembered || !(now - remembered.at <= maxMs)) return null;
  return remembered;
}

const one = (v) => (Array.isArray(v) ? v[0] : v);
const many = (v) => (Array.isArray(v) ? v : v ? [v] : []);

function nodeOf(raw) {
  return {
    uid: raw?.[":block/uid"] ?? null,
    string: raw?.[":block/string"] ?? "",
    children: many(raw?.[":block/children"]).map(nodeOf),
  };
}

// Everything a clipping reads from or writes to Roam. `api` is roamAlphaAPI.
export function createClipRoam(api) {
  const pull = (pattern, uid) => {
    try { return api.data.pull(pattern, [":block/uid", uid]); } catch { return null; }
  };
  const stringOf = (uid) => pull("[:block/string]", uid)?.[":block/string"] ?? null;
  const pageUidOf = (uid) => one(pull("[{:block/page [:block/uid]}]", uid)?.[":block/page"])?.[":block/uid"] ?? "";
  // { uid, string, props } of one block; null when it is missing.
  const block = (uid) => {
    const raw = pull("[:block/uid :block/string :block/props]", uid);
    if (!raw?.[":block/uid"]) return null;
    return { uid: raw[":block/uid"], string: raw[":block/string"] ?? "", props: raw[":block/props"] ?? null };
  };
  return {
    stringOf,
    pageUidOf,
    pdfUrl: (pdfUid) => pdfUrlOf(stringOf(pdfUid)),
    block,
    // The PDF block with its pins container and pins: { containerUid, pins }.
    pinsOn(pdfUid) {
      const raw = pull("[:block/uid :block/string {:block/children [:block/uid :block/string {:block/children [:block/uid :block/string]}]}]", pdfUid);
      return raw ? pinsOf(nodeOf(raw)) : { containerUid: "", pins: [] };
    },
    // Blocks of the PDF block's page that are PDF blocks: [{ uid, string, props }].
    pdfBlocksOnPageOf(blockUid) {
      const pageUid = pageUidOf(blockUid);
      if (!pageUid) return [];
      let rows = [];
      try { rows = api.data.q('[:find ?u ?s :in $ ?pg :where [?p :block/uid ?pg] [?b :block/page ?p] [?b :block/uid ?u] [?b :block/string ?s]]', pageUid) || []; } catch { rows = []; }
      return rows
        .filter((r) => PDF_BLOCK.test(String(r[1] ?? "")))
        .map((r) => ({ uid: r[0], string: String(r[1] ?? ""), props: block(r[0])?.props ?? null }));
    },
    // The `:pdf/url` of the page a block sits on ("" when the page has none).
    pageUrlOf(blockUid) {
      const raw = one(pull("[{:block/page [:pdf/url]}]", blockUid)?.[":block/page"]);
      return String(raw?.[":pdf/url"] ?? "");
    },
    // Every highlight on `page` of the PDF. Roam writes a highlight on the PDF's home page (the page that holds `:pdf/url`),
    // which need not be the page of the block being read; with no home page the block's own page is used.
    highlightsFor(pdfUid, page) {
      const url = pdfUrlOf(stringOf(pdfUid));
      let homes = [];
      if (url) { try { homes = (api.data.q("[:find ?pg :in $ ?url :where [?p :pdf/url ?url] [?p :block/uid ?pg]]", url) || []).map((r) => r[0]).filter(Boolean); } catch { homes = []; } }
      if (!homes.length) { const own = pageUidOf(pdfUid); if (own) homes = [own]; }
      const seen = new Set();
      const blocks = [];
      for (const pageUid of homes) {
        let rows = [];
        try { rows = api.data.q('[:find ?u ?s ?pr :in $ ?pg :where [?p :block/uid ?pg] [?b :block/page ?p] [?b :block/props ?pr] [?b :block/uid ?u] [?b :block/string ?s]]', pageUid) || []; } catch { rows = []; }
        for (const r of rows) {
          if (seen.has(r[0])) continue;
          seen.add(r[0]);
          blocks.push({ uid: r[0], string: String(r[1] ?? ""), props: r[2] });
        }
      }
      return highlightsOnPage(blocks, page);
    },
    // Pen notes and typed notes on `page` of the PDF: pdfAnnotationsOnPage items (children of the page's highlight blocks).
    annotationsFor(pdfUid, page) {
      const pageUid = pageUidOf(pdfUid);
      if (!pageUid) return [];
      let rows = [];
      try { rows = api.data.q('[:find ?u ?s ?pr :in $ ?pg :where [?p :block/uid ?pg] [?b :block/page ?p] [?b :block/props ?pr] [?b :block/uid ?u] [?b :block/string ?s]]', pageUid) || []; } catch { rows = []; }
      const tree = [];
      for (const r of rows) {
        if (!isHighlightProps(r[2])) continue;
        const raw = pull("[:block/uid :block/string :block/props {:block/children [:block/uid :block/string :block/props]}]", r[0]);
        if (!raw) continue;
        tree.push({
          uid: r[0], string: String(r[1] ?? ""), props: r[2],
          children: many(raw[":block/children"]).map((c) => ({ uid: c[":block/uid"] ?? "", string: c[":block/string"] ?? "", props: c[":block/props"] ?? null })),
        });
      }
      return pdfAnnotationsOnPage(tree, page);
    },
    generateUid: () => api.util.generateUID(),
    // createBlock for commitClipPin; props are written as plain keys.
    io: {
      async createBlock({ parentUid, order = "last", uid, string = "", open, props } = {}) {
        if (!parentUid) throw new Error("[plexus] createBlock needs parentUid");
        const id = uid || api.util.generateUID();
        await api.data.block.create({
          location: { "parent-uid": parentUid, order },
          block: { uid: id, string, ...(open === undefined ? {} : { open }), ...(props ? { props: plainKeys(props) } : {}) },
        });
        return id;
      },
    },
  };
}

const loadImage = (win, src) => new Promise((resolve, reject) => {
  const img = new win.Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error("[plexus] clip image failed"));
  img.src = src;
});

const pickScale = (needed) => PDF_SCALES.find((s) => s >= needed) ?? PDF_SCALES[PDF_SCALES.length - 1];

// createPdfSource({ api, win, doc }) -> { renderClip }.
export function createPdfSource({ api, win, doc } = {}) {
  const root = doc ?? win?.document;

  const readerDocument = (pdfUid) => {
    const holders = [...(root?.querySelectorAll?.('[id^="block-input-"]') ?? [])].filter((n) => String(n.id).endsWith(`-${pdfUid}`));
    for (const holder of holders) {
      const reader = holder.querySelector?.(".PdfHighlighter, .rm-pdf-container");
      const found = pdfDocumentFromFiber(fiberOf(reader)) ?? pdfDocumentFromFiber(fiberOf(holder.querySelector?.(".rm-pdf-container")));
      if (found) return found;
    }
    return null;
  };

  const fileBytes = async (url) => {
    if (!url || typeof api?.file?.get !== "function") return null;
    const file = await api.file.get({ url });
    if (!file) return null;
    if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
    return file instanceof ArrayBuffer ? new Uint8Array(file) : null;
  };

  const canvasFor = (width, height) => {
    const canvas = root.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };

  const finish = (canvas, list, via, frac) => {
    const ctx = canvas.getContext("2d");
    paintOnto(ctx, list, canvas.width, canvas.height, CLIP_ALPHA);
    paintMarks(ctx, list, canvas.width, canvas.height, canvas.width / Math.max(1e-6, frac[2]));
    return { dataURL: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height, via };
  };

  // Draws only the clip's region of the page: a viewport shifted by the clip's corner, so the canvas is the clip's size.
  async function drawFromDocument(pdf, { page, frac, list, targetWidth }, via) {
    const p = await pdf.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const size = clipScale({ frac, pageWidth: base.width, pageHeight: base.height, targetWidth });
    if (!size) return null;
    const viewport = p.getViewport({
      scale: size.scale,
      offsetX: -frac[0] * base.width * size.scale,
      offsetY: -frac[1] * base.height * size.scale,
    });
    const canvas = canvasFor(size.width, size.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size.width, size.height);
    await p.render({ canvasContext: ctx, viewport }).promise;
    return finish(canvas, list, via, frac);
  }

  async function drawFromExtras(bytes, { page, frac, list, targetWidth }) {
    const extras = win?.PlexusExtras;
    const needed = (2 * targetWidth) / Math.max(0.05, frac[2] * 612);
    const out = await extras.renderPdfPages(bytes, { pages: String(page), scale: pickScale(needed) });
    const rendered = (out?.rendered ?? []).find((r) => typeof r?.dataURL === "string" && r.dataURL.startsWith("data:image/"));
    if (!rendered) return null;
    const img = await loadImage(win, rendered.dataURL);
    const sx = Math.round(frac[0] * img.width);
    const sy = Math.round(frac[1] * img.height);
    const sw = Math.max(1, Math.round(frac[2] * img.width));
    const sh = Math.max(1, Math.round(frac[3] * img.height));
    const canvas = canvasFor(sw, sh);
    canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return finish(canvas, list, "extras", frac);
  }

  // renderClip({ pdfUid, url, page, frac, highlights, annotations, targetWidth }) -> { dataURL, width, height, via } or { error }.
  async function renderClip({ pdfUid, url = "", page, frac, highlights = [], annotations = [], targetWidth = 420 } = {}) {
    const spec = { page, frac, list: paintList(highlights, frac, annotations), targetWidth };
    try {
      const open = readerDocument(pdfUid);
      if (open) {
        const got = await drawFromDocument(open, spec, "reader");
        if (got) return got;
      }
      const pdfjs = detectPdfjs(win);
      let bytes = null;
      if (pdfjs) {
        bytes = await fileBytes(url);
        if (bytes) {
          let task = null;
          let pdf = null;
          try {
            task = pdfjs.lib.getDocument({ data: bytes.slice() });
            pdf = await (task?.promise ?? task);
            const got = await drawFromDocument(pdf, spec, "pdfjs");
            if (got) return got;
          } catch (error) {
            // No worker set up, or the file would not open: the next renderer gets its turn.
            console.warn("[plexus] clip pdf.js failed", error);
          } finally {
            try { await pdf?.destroy?.(); } catch { /* gone */ }
            try { await task?.destroy?.(); } catch { /* gone */ }
          }
        }
      }
      if (checkExtras(win, { feature: "pdf" }).ok && pdfGate(win).active) {
        bytes = bytes ?? await fileBytes(url);
        if (bytes) {
          const got = await drawFromExtras(bytes, spec);
          if (got) return got;
        }
      }
    } catch (error) {
      console.warn("[plexus] clip render failed", error);
      return { error: "render-failed" };
    }
    return { error: "no-renderer" };
  }

  return { renderClip, readerDocument };
}
