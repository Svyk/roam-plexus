import assert from "node:assert/strict";
import test from "node:test";

import { createClipRoam, createPdfSource, fiberOf, freshSelection, pdfDocumentFromFiber, readerSelection, detectPdfjs, blockUidOfNode } from "../src/host/pdf-source.js";

const FRAC = [0.1, 0.2, 0.5, 0.1];
const HL = [{ uid: "hl0000001", color: "yellow", rects: [{ x: 0.1, y: 0.2, w: 0.25, h: 0.05 }] }];

function fakeCanvasDoc() {
  const made = [];
  return {
    made,
    createElement: () => {
      const log = [];
      const canvas = {
        width: 0, height: 0, log,
        getContext: () => ({
          fillStyle: "", globalAlpha: 1, globalCompositeOperation: "source-over",
          save: () => {}, restore: () => {},
          fillRect(...a) { log.push(["fillRect", this.fillStyle, this.globalCompositeOperation, ...a]); },
          drawImage: (...a) => log.push(["drawImage", ...a.slice(1)]),
        }),
        toDataURL: () => "data:image/png;base64,QUJD",
      };
      made.push(canvas);
      return canvas;
    },
  };
}

function fakePdf(log) {
  return {
    getPage: async (n) => ({
      getViewport: (opts) => { log.viewports.push({ n, ...opts }); return { width: 600, height: 800, ...opts }; },
      render: ({ viewport }) => { log.renders.push(viewport); return { promise: Promise.resolve() }; },
    }),
    destroy: async () => { log.destroyed += 1; },
    numPages: 9,
    marker: "doc",
  };
}

// A reader the way Roam mounts one: a block input holding .PdfHighlighter whose fiber carries the pdf.js document.
function readerDoc(pdf, uid = "pdfblock1") {
  const reader = { "__reactFiber$x": { memoizedProps: {}, return: { memoizedProps: { pdfDocument: pdf }, return: null } } };
  const holder = { id: `block-input-win-${uid}`, querySelector: (sel) => (sel.includes("PdfHighlighter") ? reader : null) };
  return { ...fakeCanvasDoc(), querySelectorAll: () => [holder] };
}

test("renderClip draws only the clip's region from an open reader's document and paints the highlights on top", async () => {
  const log = { viewports: [], renders: [], destroyed: 0 };
  const doc = readerDoc(fakePdf(log));
  const out = await createPdfSource({ api: {}, win: {}, doc }).renderClip({ pdfUid: "pdfblock1", url: "", page: 4, frac: FRAC, highlights: HL, targetWidth: 420 });
  assert.equal(out.via, "reader");
  assert.equal(out.dataURL, "data:image/png;base64,QUJD");
  // 0.5 of a 600 pt page at twice 420 px: scale 2.8, canvas 840 x 224
  assert.equal(out.width, 840);
  assert.equal(out.height, 224);
  const shifted = log.viewports[1];
  assert.equal(Math.round(shifted.scale * 1000), 2800);
  assert.equal(Math.round(shifted.offsetX), -168);
  assert.equal(Math.round(shifted.offsetY), -448);
  const canvas = doc.made[0];
  assert.equal(canvas.width, 840);
  const paints = canvas.log.filter((c) => c[2] === "multiply");
  assert.equal(paints.length, 1);
  assert.deepEqual(paints[0].slice(3).map((n) => Math.round(n)), [0, 0, 420, 112]);
  assert.equal(log.destroyed, 0, "a reader's own document is never destroyed");
});

test("with no reader it opens the bytes with Roam's pdf.js, then destroys the document", async () => {
  const log = { viewports: [], renders: [], destroyed: 0 };
  const pdf = fakePdf(log);
  let opened = null;
  let taskDestroyed = 0;
  const win = { pdfjsLib: { getDocument: (arg) => { opened = arg; return { promise: Promise.resolve(pdf), destroy: async () => { taskDestroyed += 1; } }; }, } };
  const api = { file: { get: async ({ url }) => { assert.equal(url, "https://x/p.pdf.enc"); return { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }; } } };
  const doc = { ...fakeCanvasDoc(), querySelectorAll: () => [] };
  const out = await createPdfSource({ api, win, doc }).renderClip({ pdfUid: "pdfblock1", url: "https://x/p.pdf.enc", page: 2, frac: FRAC, highlights: [] });
  assert.equal(out.via, "pdfjs");
  assert.deepEqual([...opened.data], [1, 2, 3]);
  assert.equal(log.destroyed, 1);
  assert.equal(taskDestroyed, 1);
});

test("pdf.js that cannot open the file (no worker) falls through to Plexus Extras, which renders the page and the clip is cropped from it", async () => {
  const calls = [];
  const win = {
    pdfjsLib: { getDocument: () => { throw new Error("No workerSrc specified"); } },
    PlexusExtras: {
      versions: { api: 1, extras: "0.3.0" },
      features: { pdf: { isActive: () => true, mode: () => "always", failed: () => false } },
      renderPdfPages: async (bytes, opts) => { calls.push({ n: bytes.length, ...opts }); return { rendered: [{ dataURL: "data:image/png;base64,QQ==", page: 2 }] }; },
    },
    Image: class { set src(v) { this.width = 1200; this.height = 1600; this.onload(); } },
  };
  const api = { file: { get: async () => ({ arrayBuffer: async () => new Uint8Array([9, 9]).buffer }) } };
  const doc = { ...fakeCanvasDoc(), querySelectorAll: () => [] };
  const out = await createPdfSource({ api, win, doc }).renderClip({ pdfUid: "pdfblock1", url: "https://x/p.pdf", page: 2, frac: FRAC, highlights: HL });
  assert.equal(out.via, "extras");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pages, "2");
  assert.equal(out.width, 600);
  assert.equal(out.height, 160);
  const canvas = doc.made[0];
  assert.deepEqual(canvas.log.find((c) => c[0] === "drawImage").slice(1), [120, 320, 600, 160, 0, 0, 600, 160]);
  assert.equal(canvas.log.filter((c) => c[2] === "multiply").length, 1);
});

test("no reader, no ready pdf.js and no Extras gives a no-renderer error and draws nothing", async () => {
  const doc = { ...fakeCanvasDoc(), querySelectorAll: () => [] };
  const out = await createPdfSource({ api: {}, win: {}, doc }).renderClip({ pdfUid: "pdfblock1", url: "https://x/p.pdf", page: 1, frac: FRAC });
  assert.deepEqual(out, { error: "no-renderer" });
  assert.equal(doc.made.length, 0);
});

test("a render that throws gives a render-failed error", async () => {
  const pdf = { getPage: async () => { throw new Error("boom"); } };
  const doc = readerDoc(pdf);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await createPdfSource({ api: {}, win: {}, doc }).renderClip({ pdfUid: "pdfblock1", page: 1, frac: FRAC }), { error: "render-failed" });
  } finally { console.warn = warn; }
});

test("pdfDocumentFromFiber walks up to a pdfDocument prop, a viewer, or a getViewer() context value", () => {
  const doc = { getPage() {} };
  assert.equal(pdfDocumentFromFiber({ memoizedProps: {}, return: { memoizedProps: { pdfDocument: doc } } }), doc);
  assert.equal(pdfDocumentFromFiber({ stateNode: { viewer: { pdfDocument: doc } } }), doc);
  const viewer = { currentScaleValue: "auto", pdfDocument: doc };
  assert.equal(pdfDocumentFromFiber({ memoizedProps: { value: { getViewer: () => viewer } } }), doc);
  assert.equal(pdfDocumentFromFiber({ memoizedProps: { pdfDocument: {} } }), null);
  assert.equal(pdfDocumentFromFiber(null), null);
  assert.equal(fiberOf({ plain: 1 }), null);
  assert.equal(fiberOf({ "__reactFiber$q": { a: 1 } }).a, 1);
});

test("detectPdfjs finds a global with getDocument", () => {
  assert.equal(detectPdfjs({}), null);
  assert.equal(detectPdfjs({ pdfjsLib: { getDocument() {} } }).key, "pdfjsLib");
  assert.equal(detectPdfjs({ pdfjsLib: {} }), null);
});

// ---- the selection inside a reader --------------------------------------------------------------------------------

function selectionWin({ pageNumber = "3", uid = "pdfblock1", rects, collapsed = false, inReader = true, text = "  Water   crosses " } = {}) {
  const block = { id: `block-input-w-${uid}`, closest: () => null };
  const page = {
    getAttribute: (k) => (k === "data-page-number" ? pageNumber : null),
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 600, height: 800 }),
    closest(sel) {
      if (sel.includes(".page")) return this;
      if (sel.includes("rm-pdf-container")) return inReader ? {} : null;
      if (sel.includes("block-input")) return block;
      return null;
    },
  };
  const textNode = { nodeType: 3, parentElement: page, parentNode: page };
  const range = { startContainer: textNode, getClientRects: () => rects ?? [{ left: 160, top: 130, width: 300, height: 20 }] };
  return { getSelection: () => ({ isCollapsed: collapsed, rangeCount: 1, getRangeAt: () => range, toString: () => text }) };
}

test("readerSelection returns the pdf block, page, fractions and tidy text of a selection inside a reader", () => {
  const got = readerSelection(selectionWin());
  assert.equal(got.pdfUid, "pdfblock1");
  assert.equal(got.page, 3);
  assert.deepEqual(got.frac, [0.096, 0.0913, 0.508, 0.0425]);
  assert.equal(got.text, "Water crosses");
});

test("readerSelection is null for a collapsed selection, one outside a reader, or a missing selection", () => {
  assert.equal(readerSelection(selectionWin({ collapsed: true })), null);
  assert.equal(readerSelection(selectionWin({ inReader: false })), null);
  assert.equal(readerSelection(selectionWin({ rects: [{ left: 900, top: 10, width: 5, height: 5 }] })), null);
  assert.equal(readerSelection({ getSelection: () => null }), null);
  assert.equal(readerSelection({}), null);
});

test("blockUidOfNode and freshSelection", () => {
  assert.equal(blockUidOfNode({ closest: () => ({ id: "block-input-abc-xyz123456" }) }), "xyz123456");
  assert.equal(blockUidOfNode({ closest: () => ({ id: "short" }) }), "");
  assert.equal(blockUidOfNode(null), "");
  const kept = { at: 1000, pdfUid: "p" };
  assert.equal(freshSelection(kept, 1500, 1000), kept);
  assert.equal(freshSelection(kept, 5000, 1000), null);
  assert.equal(freshSelection(null, 1, 1), null);
});

// ---- Roam reads and writes -----------------------------------------------------------------------------------------

test("createClipRoam reads pins, the PDF url and the page's highlights, and writes blocks with plain props", async () => {
  const created = [];
  const api = {
    util: { generateUID: () => "gen000001" },
    data: {
      pull: (pattern, [, uid]) => {
        if (pattern.includes("{:block/page")) return { ":block/page": { ":block/uid": "page00001" } };
        if (pattern.includes(":block/children")) {
          return { ":block/uid": uid, ":block/string": "{{[[pdf]]: https://x/p.pdf}}", ":block/children": [{ ":block/uid": "c1", ":block/string": "{{[[plexus-pins]]}}", ":block/children": [{ ":block/uid": "p1", ":block/string": "{{[[plexus-pin]]: d=pdfblock1 pg=2 f=0.1,0.2,0.3,0.4}} q" }] }] };
        }
        return { ":block/uid": uid, ":block/string": "{{[[pdf]]: https://x/p.pdf}}", ":block/props": null };
      },
      q: (query) => (query.includes(":block/props")
        ? [["hl0000001", "text #h/pink", { ":pdf-highlight": { ":position": { ":boundingRect": { ":x1": 0, ":y1": 0, ":x2": 60, ":y2": 80, ":width": 600, ":height": 800, ":pageNumber": 2 }, ":pageNumber": 2 } } }]]
        : [["pdfblock1", "{{[[pdf]]: https://x/p.pdf}}"], ["n1", "note"]]),
      block: { create: async (a) => { created.push(a); } },
    },
  };
  const roam = createClipRoam(api);
  assert.equal(roam.pdfUrl("pdfblock1"), "https://x/p.pdf");
  const { containerUid, pins } = roam.pinsOn("pdfblock1");
  assert.equal(containerUid, "c1");
  assert.equal(pins[0].uid, "p1");
  assert.equal(roam.highlightsFor("pdfblock1", 2)[0].color, "pink");
  assert.deepEqual(roam.pdfBlocksOnPageOf("hl0000001").map((b) => b.uid), ["pdfblock1"]);
  const id = await roam.io.createBlock({ parentUid: "pdfblock1", string: "{{[[plexus-pins]]}}", open: false, props: { plexus: { type: "regions" } } });
  assert.equal(id, "gen000001");
  assert.deepEqual(created[0], { location: { "parent-uid": "pdfblock1", order: "last" }, block: { uid: "gen000001", string: "{{[[plexus-pins]]}}", open: false, props: { plexus: { type: "regions" } } } });
  await assert.rejects(roam.io.createBlock({ string: "x" }), /parentUid/);
});

// ---- highlights live on the PDF's home page ------------------------------------------------------------------------

const hlProps = (page) => ({ ":pdf-highlight": { ":position": { ":boundingRect": { ":x1": 0, ":y1": 0, ":x2": 60, ":y2": 80, ":width": 600, ":height": 800, ":pageNumber": page }, ":pageNumber": page } } });

function homeApi({ homes, byPage }) {
  const asked = [];
  return {
    asked,
    data: {
      pull: (pattern, [, uid]) => {
        if (pattern.includes("{:block/page")) return { ":block/page": { ":block/uid": "scratch01", ":pdf/url": "https://x/p.pdf" } };
        return { ":block/uid": uid, ":block/string": "{{[[pdf]]: https://x/p.pdf}}" };
      },
      q: (query, arg) => {
        asked.push([query, arg]);
        if (query.includes(":pdf/url")) return homes.map((u) => [u]);
        return byPage[arg] ?? [];
      },
    },
  };
}

test("highlightsFor reads the PDF's home page (found by :pdf/url), not the page of the block that reads it", () => {
  const api = homeApi({ homes: ["home00001"], byPage: { home00001: [["hl0000001", "a #h/pink", hlProps(2)]], scratch01: [] } });
  const out = createClipRoam(api).highlightsFor("pdfblock1", 2);
  assert.deepEqual(out.map((h) => h.uid), ["hl0000001"]);
  assert.deepEqual(api.asked[0], ["[:find ?pg :in $ ?url :where [?p :pdf/url ?url] [?p :block/uid ?pg]]", "https://x/p.pdf"]);
});

test("annotationsFor reads the same home pages as highlightsFor: pen notes written on the PDF's home page are found", () => {
  const withInk = (uid) => ({ ":block/uid": uid, ":block/string": "Pen #h/red", ":block/props": hlProps(2), ":block/children": [{ ":block/uid": "ink000001", ":block/string": "ink", ":block/props": { ":plexus-ink": { ":paths": ["M10 10L20 20"] } } }] });
  const asked = [];
  const make = (homes) => ({
    data: {
      pull: (pattern, [, uid]) => {
        if (pattern.includes("{:block/page [:block/uid]}")) return { ":block/page": { ":block/uid": "scratch01" } };
        if (pattern.includes(":block/children")) return withInk(uid);
        return { ":block/uid": uid, ":block/string": "{{[[pdf]]: https://x/p.pdf}}" };
      },
      q: (query, arg) => {
        asked.push(arg);
        if (query.includes(":pdf/url")) return homes.map((u) => [u]);
        return arg === "home00001" ? [["pen000001", "Pen #h/red", hlProps(2)]] : [];
      },
    },
  });
  const out = createClipRoam(make(["home00001"])).annotationsFor("pdfblock1", 2);
  assert.deepEqual(out.map((a) => [a.kind, a.paths]), [["ink", ["M10 10L20 20"]]], "found on the home page, not the PDF block's own page");
  assert.ok(asked.includes("home00001") && !asked.includes("scratch01"));
  const twice = createClipRoam(make(["home00001", "home00001"])).annotationsFor("pdfblock1", 2);
  assert.equal(twice.length, 1, "a block seen on two lookups counts once");
  const own = createClipRoam(make([])).annotationsFor("pdfblock1", 2);
  assert.deepEqual(own, [], "no home page: the PDF block's own page, which holds nothing here");
});

test("highlightsFor merges several home pages and drops a block seen twice", () => {
  const same = ["hl0000001", "a #h/pink", hlProps(2)];
  const api = homeApi({ homes: ["home00001", "home00002"], byPage: { home00001: [same], home00002: [same, ["hl0000002", "b #h/blue", hlProps(2)]] } });
  assert.deepEqual(createClipRoam(api).highlightsFor("pdfblock1", 2).map((h) => h.uid), ["hl0000001", "hl0000002"]);
});

test("highlightsFor falls back to the PDF block's own page when no page holds :pdf/url", () => {
  const api = homeApi({ homes: [], byPage: { scratch01: [["hl0000009", "own #h/yellow", hlProps(3)]] } });
  assert.deepEqual(createClipRoam(api).highlightsFor("pdfblock1", 3).map((h) => h.uid), ["hl0000009"]);
});

test("pdfBlocksByUrl finds the PDF blocks of the whole graph whose URL equals the page's, and no look-alike", () => {
  const asked = [];
  const api = {
    data: {
      pull: (_p, [, uid]) => ({ ":block/uid": uid, ":block/string": "", ":block/props": null }),
      q: (query, arg) => {
        asked.push([query, arg]);
        return [
          ["pdfhome01", "{{[[pdf]]: https://x/p.pdf}}"],
          ["pdfhome02", "{{pdf: https://x/p.pdf}}"],
          ["like00001", "{{[[pdf]]: https://x/p.pdf2}}"],
          ["quote0001", "a note about {{[[pdf]]: https://x/p.pdf}}"],
        ];
      },
    },
  };
  const out = createClipRoam(api).pdfBlocksByUrl("https://x/p.pdf");
  assert.deepEqual(out.map((b) => b.uid), ["pdfhome01", "pdfhome02"]);
  assert.equal(asked[0][1], "https://x/p.pdf");
  assert.deepEqual(createClipRoam(api).pdfBlocksByUrl(""), []);
});

test("pageUrlOf gives the :pdf/url of the block's page, empty when it has none", () => {
  assert.equal(createClipRoam(homeApi({ homes: [], byPage: {} })).pageUrlOf("hl0000001"), "https://x/p.pdf");
  const bare = { data: { pull: () => ({ ":block/page": { ":block/uid": "p" } }), q: () => [] } };
  assert.equal(createClipRoam(bare).pageUrlOf("hl0000001"), "");
});

// A canvas doc whose pixels are white except for ink rows chosen by `inkRows(height)`; crops are recorded.
function pixelDoc(inkRows) {
  const base = readerDoc;
  return (pdf) => {
    const doc = base(pdf);
    const create = doc.createElement;
    doc.createElement = () => {
      const canvas = create();
      const ctx = canvas.getContext();
      canvas.getContext = () => ({
        ...ctx,
        fillStyle: "", globalAlpha: 1, globalCompositeOperation: "source-over", save: () => {}, restore: () => {},
        fillRect: () => {},
        drawImage: (...a) => canvas.log.push(["drawImage", ...a.slice(1)]),
        getImageData: (_x, _y, w, h) => {
          const data = new Uint8ClampedArray(w * h * 4).fill(255);
          for (const y of inkRows(h)) for (let x = 0; x < w; x += 1) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
          return { data };
        },
      });
      return canvas;
    };
    return doc;
  };
}

test("renderClip with settle draws extra page above and below, then crops each edge to white space", async () => {
  const log = { viewports: [], renders: [], destroyed: 0 };
  // line 0.02 of the page: band 0.012, grown to y 0.188..0.312 (278 px at scale 2.8, 2242 px per page height)
  // the top edge sits at row 27 inside an ink bar rows 20..30; the bottom edge at row 251 is already in white
  const doc = pixelDoc(() => [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])(fakePdf(log));
  const out = await createPdfSource({ api: {}, win: {}, doc }).renderClip({ pdfUid: "pdfblock1", page: 4, frac: FRAC, highlights: [], targetWidth: 420, settle: { lineFrac: 0.02 } });
  assert.equal(Math.round(log.viewports[1].offsetY), Math.round(-0.188 * 800 * 2.8));
  assert.equal(out.height, 220);
  const crop = doc.made[1].log.find((c) => c[0] === "drawImage");
  assert.deepEqual(crop.slice(1, 5), [0, 31, 840, 220]);
  assert.deepEqual(out.frac, [0.1, 0.2018, 0.5, 0.0981]);
});

test("renderClip without settle renders the frac as given and reports it", async () => {
  const log = { viewports: [], renders: [], destroyed: 0 };
  const doc = readerDoc(fakePdf(log));
  const out = await createPdfSource({ api: {}, win: {}, doc }).renderClip({ pdfUid: "pdfblock1", page: 4, frac: FRAC, highlights: [], targetWidth: 420 });
  assert.deepEqual(out.frac, FRAC);
  assert.equal(out.height, 224);
});
