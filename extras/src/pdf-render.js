// PDF pages to images, with pdf.js (pdfjs-dist, bundled). The worker code runs on the main thread from the bundle, so
// nothing is fetched from the network and no worker file is needed. Loaded on the first PDF call, not at startup.
export const PDF_MAX_BYTES = 50 * 1024 * 1024;
export const PDF_MAX_PAGES = 30;

const fail = (code, message) => Object.assign(new Error(message), { code });

// "", "all", "3", "1-5", "1, 3-5, 8" -> page numbers in the order given, each once. A reversed range ("5-3") counts
// down. Throws PDF_BAD_RANGE for anything else, a page past the end, no pages, or more than maxPages.
export function parsePageRange(spec, totalPages, { maxPages = PDF_MAX_PAGES } = {}) {
  const total = Math.floor(Number(totalPages));
  if (!Number.isFinite(total) || total < 1) throw fail("PDF_BAD_RANGE", "The PDF has no pages");
  const text = String(spec ?? "").trim().toLowerCase();
  if (!text || text === "all") {
    const out = [];
    for (let p = 1; p <= Math.min(total, maxPages); p += 1) out.push(p);
    return out;
  }
  const seen = new Set();
  const out = [];
  const add = (p) => {
    if (p < 1 || p > total) throw fail("PDF_BAD_RANGE", `Page ${p} is not in this PDF (it has ${total} page${total === 1 ? "" : "s"})`);
    if (seen.has(p)) return;
    seen.add(p);
    out.push(p);
    if (out.length > maxPages) throw fail("PDF_BAD_RANGE", `Pick up to ${maxPages} pages at a time`);
  };
  for (const raw of text.split(",")) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!m) throw fail("PDF_BAD_RANGE", `"${part}" is not a page or a range like 1-5`);
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    const step = a <= b ? 1 : -1;
    for (let p = a; ; p += step) {
      add(p);
      if (p === b) break;
    }
  }
  if (!out.length) throw fail("PDF_BAD_RANGE", "Pick at least one page");
  return out;
}

const toBytes = (bytes) => {
  let data = null;
  if (bytes instanceof Uint8Array) data = bytes;
  else if (bytes instanceof ArrayBuffer) data = new Uint8Array(bytes);
  else if (ArrayBuffer.isView(bytes)) data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!data) throw fail("PDF_BAD_INPUT", "PDF bytes must be a Uint8Array or an ArrayBuffer");
  if (!data.byteLength) throw fail("PDF_BAD_INPUT", "The PDF is empty");
  if (data.byteLength > PDF_MAX_BYTES) throw fail("PDF_TOO_LARGE", `The PDF is over ${PDF_MAX_BYTES / (1024 * 1024)} MB`);
  // pdf.js may transfer the buffer it is given; a copy keeps the caller's bytes usable.
  return new Uint8Array(data);
};

async function defaultLoadPdfjs() {
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  if (!globalThis.pdfjsWorker) globalThis.pdfjsWorker = worker;
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

export function createPdfRenderer({ loadPdfjs = defaultLoadPdfjs } = {}) {
  let pdfjs = null;
  const lib = async () => (pdfjs ??= await loadPdfjs());

  const open = async (bytes) => {
    const data = toBytes(bytes);
    const { getDocument } = await lib();
    try {
      return await getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise;
    } catch (error) {
      throw fail("PDF_OPEN_FAILED", `Could not open that PDF: ${error?.message ?? error}`);
    }
  };

  async function inspect(bytes, { pages: wantPages = true, maxPages = PDF_MAX_PAGES } = {}) {
    const doc = await open(bytes);
    try {
      const pages = [];
      if (wantPages !== false) {
        const cap = Math.min(doc.numPages, Math.max(0, Math.floor(Number(maxPages) || 0)));
        for (let n = 1; n <= cap; n += 1) {
          const page = await doc.getPage(n);
          const vp = page.getViewport({ scale: 1 });
          pages.push({ page: n, width: Math.round(vp.width), height: Math.round(vp.height) });
          page.cleanup?.();
        }
      }
      return { numPages: doc.numPages, pages };
    } finally {
      await doc.destroy?.();
    }
  }

  async function renderPages(bytes, {
    pages = "all", scale = 2, format = "image/png", quality = 0.92, maxDim = 2400, maxPages = PDF_MAX_PAGES, createCanvas,
  } = {}) {
    const s = Number(scale);
    if (!(Number.isFinite(s) && s > 0 && s <= 8)) throw fail("PDF_BAD_INPUT", "scale must be a number above 0 and at most 8");
    const doc = await open(bytes);
    try {
      const list = parsePageRange(pages, doc.numPages, { maxPages });
      const make = typeof createCanvas === "function" ? createCanvas : (w, h) => {
        const c = globalThis.document.createElement("canvas");
        c.width = w;
        c.height = h;
        return c;
      };
      const rendered = [];
      for (const n of list) {
        const page = await doc.getPage(n);
        try {
          let effectiveScale = s;
          let vp = page.getViewport({ scale: s });
          const big = Math.max(vp.width, vp.height);
          if (big > maxDim) {
            effectiveScale = s * (maxDim / big);
            vp = page.getViewport({ scale: effectiveScale });
          }
          const w = Math.max(1, Math.floor(vp.width));
          const h = Math.max(1, Math.floor(vp.height));
          const canvas = make(w, h);
          if (canvas.width !== w) canvas.width = w;
          if (canvas.height !== h) canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw fail("RENDER_FAILED", "Could not get a 2D canvas context to draw the PDF page");
          // White first: a transparent PDF page stays readable on a dark drawing.
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const dataURL = canvas.toDataURL(format, quality);
          canvas.width = 0;
          canvas.height = 0;
          rendered.push({
            page: n,
            width: Math.round(vp.width / effectiveScale),
            height: Math.round(vp.height / effectiveScale),
            pixelWidth: w,
            pixelHeight: h,
            dataURL,
            mimeType: format,
          });
        } finally {
          page.cleanup?.();
        }
      }
      return { numPages: doc.numPages, rendered };
    } finally {
      await doc.destroy?.();
    }
  }

  return { inspect, renderPages };
}
