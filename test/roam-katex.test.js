import assert from "node:assert/strict";
import test from "node:test";

import { KATEX_CSS, clearFontCache, colorMapper, createRoamTex, fontUrlFor, roamTexOf, traceKatex } from "../src/host/roam-katex.js";
import { svgSize } from "../src/model/extras-tex.js";

// A tiny laid-out DOM: every element carries its own box and computed style; text nodes carry a box and a baseline.
const STYLE = { display: "inline", visibility: "visible", color: "rgb(30, 30, 30)", backgroundColor: "rgba(0, 0, 0, 0)", fontFamily: "KaTeX_Main, serif", fontStyle: "normal", fontWeight: "400", fontSize: "24px", overflow: "visible", overflowX: "visible" };
class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.childNodes = [];
    this.parentElement = null;
    this.style = { cssText: "" };
    this.className = "";
    this.attrs = {};
    this.cs = { ...STYLE };
    this.rect = { left: 0, top: 0, width: 0, height: 0 };
    this.innerHTML = "";
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get nodeType() { return 1; }
  get classList() { return { contains: (c) => this.className.split(" ").includes(c) }; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getBoundingClientRect() { return this.rect; }
  appendChild(n) { n.parentElement = this; n.parentNode = this; this.childNodes.push(n); return n; }
  insertBefore(n, ref) {
    n.parentElement = this;
    const i = this.childNodes.indexOf(ref);
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, n);
    if (ref?.nodeType === 3) n.rect = { left: ref.rect.left, top: ref.baseline, width: 0, height: 0 };
    return n;
  }
  remove() {
    const p = this.parentElement;
    if (p) p.childNodes = p.childNodes.filter((c) => c !== this);
    this.parentElement = null;
    this.removed = true;
  }
  matches(sel) {
    return sel.split(",").map((x) => x.trim()).some((one) => {
      if (one.startsWith(".")) return this.className.split(" ").includes(one.slice(1));
      const m = /^\[(\w+)\^="([^"]*)"\]$/.exec(one);
      return !!m && String(this.attrs[m[1]] ?? "").startsWith(m[2]);
    });
  }
  querySelector(sel) {
    for (const c of this.children) {
      if (c.matches(sel)) return c;
      const deep = c.querySelector(sel);
      if (deep) return deep;
    }
    return null;
  }
}
const textNode = (data, rect, baseline) => ({ nodeType: 3, data, rect, baseline, parentElement: null });

function fakeWorld({ katex = "ok", log = { strings: [], unmounted: 0, fonts: [], fetched: [], boxesAtRender: [] }, fetchOk = true } = {}) {
  const doc = {
    body: null,
    styleSheets: [],
    querySelector: () => null,
    fonts: { load: async (spec) => { log.fonts.push(spec); return []; } },
    createElement: (tag) => new El(tag, doc),
    createRange: () => {
      let node = null;
      return { selectNodeContents(n) { node = n; }, getBoundingClientRect: () => node.rect, detach() {} };
    },
  };
  doc.body = new El("body", doc);
  const win = { getComputedStyle: (el) => el.cs, setTimeout, clearTimeout, setInterval, clearInterval, btoa: globalThis.btoa };
  doc.defaultView = win;
  const el = (tag, cls, rect, cs = {}, parent = null) => {
    const n = new El(tag, doc);
    n.className = cls;
    n.rect = rect;
    Object.assign(n.cs, cs);
    parent?.appendChild(n);
    return n;
  };
  const api = {
    ui: {
      components: {
        renderString: async ({ el: box, string }) => {
          log.strings.push(string);
          log.boxesAtRender.push(doc.body.children.filter((c) => c.className === "plexus-tex-measure").length);
          if (katex === "none") return;
          if (katex === "error") { const e = el("span", "", { left: 0, top: 0, width: 10, height: 10 }, {}, box); e.attrs.title = "Katex Error: KaTeX parse error: Expected '}'"; return; }
          if (katex === "error-class") { const e = el("span", "katex-error", { left: 0, top: 0, width: 10, height: 10 }, {}, box); e.attrs.title = "ParseError: KaTeX parse error: Expected '}'"; return; }
          const k = el("span", "katex", { left: 100, top: 50, width: 60, height: 40 }, {}, box);
          el("span", "katex-mathml", { left: 0, top: 0, width: 1, height: 1 }, {}, k).appendChild(textNode("x", { left: 0, top: 0, width: 1, height: 1 }, 1));
          const html = el("span", "katex-html", { left: 100, top: 50, width: 60, height: 40 }, {}, k);
          const ord = el("span", "mord mathnormal", { left: 100, top: 52, width: 12, height: 24 }, { fontFamily: "KaTeX_Math", fontStyle: "italic" }, html);
          ord.appendChild(textNode("x", { left: 100, top: 52, width: 12, height: 24 }, 70));
          const red = el("span", "mord", { left: 115, top: 52, width: 12, height: 24 }, { color: "rgb(255, 0, 0)" }, html);
          red.appendChild(textNode("c", { left: 115, top: 52, width: 12, height: 24 }, 70));
          el("span", "vlist-s", { left: 0, top: 0, width: 1, height: 1 }, {}, html).appendChild(textNode("​", { left: 0, top: 0, width: 1, height: 1 }, 0));
          el("span", "frac-line", { left: 100, top: 76, width: 30, height: 1 }, { borderBottomWidth: "1px", borderBottomStyle: "solid", borderBottomColor: "rgb(30, 30, 30)" }, html);
          const tail = el("span", "hide-tail", { left: 130, top: 50, width: 20, height: 10 }, { overflow: "hidden", overflowX: "hidden" }, html);
          const svg = el("svg", "", { left: 130, top: 50, width: 400, height: 10 }, {}, tail);
          svg.attrs = { viewBox: "0 0 400000 1080", preserveAspectRatio: "xMinYMin slice" };
          svg.innerHTML = '<path d="M0 0h1"/>';
        },
        unmountNode: ({ el: box }) => { log.unmounted += 1; box.childNodes = []; },
      },
    },
  };
  const fetchFn = async (url) => { log.fetched.push(url); return fetchOk ? { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } : { ok: false }; };
  return { doc, win, api, log, fetchFn, tex: createRoamTex({ doc, api, fetchFn, waitMs: 40 }) };
}

test("available: needs Roam's renderString, a document and getComputedStyle", () => {
  assert.equal(fakeWorld().tex.available(), true);
  assert.equal(createRoamTex({ doc: null }).available(), false);
  const w = fakeWorld();
  assert.equal(createRoamTex({ doc: w.doc, api: { ui: {} } }).available(), false);
  assert.equal(roamTexOf(null).available(), false);
  const win = { document: w.doc, roamAlphaAPI: w.api };
  w.doc.defaultView = { ...w.win, ...win };
  assert.equal(roamTexOf(win), roamTexOf(win), "one renderer per window");
});

test("tex2svg: Roam's KaTeX output becomes one plain SVG with text, rules, clipped pieces and embedded fonts", async () => {
  clearFontCache();
  const w = fakeWorld();
  const svg = await w.tex.tex2svg("x", { display: true, color: "#1e1e1e", fontSize: 24 });
  assert.deepEqual(w.log.strings, ["$$\\displaystyle x$$"]);
  assert.deepEqual(svgSize(svg), { width: 62, height: 42 });
  assert.doesNotMatch(svg, /foreignObject|​/);
  assert.match(svg, /<text x="1" y="21" font-family="KaTeX_Math" font-size="24" font-style="italic" fill="#1e1e1e" xml:space="preserve">x<\/text>/);
  assert.match(svg, /<text x="16" y="21" font-family="KaTeX_Main"[^>]*fill="#ff0000"[^>]*>c<\/text>/, "\\color survives");
  assert.match(svg, /<rect x="1" y="27" width="30" height="1" fill="#1e1e1e"\/>/, "the fraction line");
  assert.match(svg, /<svg x="31" y="1" width="20" height="10" overflow="hidden"><svg x="0" y="0" width="400" height="10" viewBox="0 0 400000 1080" preserveAspectRatio="xMinYMin slice" fill="#1e1e1e"/);
  assert.match(svg, /@font-face\{font-family:"KaTeX_Math";src:url\(data:font\/woff2;base64,AQID\)/);
  assert.match(svg, /@font-face\{font-family:"KaTeX_Main";/);
  assert.deepEqual(w.log.fetched.sort(), [
    new URL("fonts/KaTeX_Main-Regular.woff2", KATEX_CSS).href,
    new URL("fonts/KaTeX_Math-Italic.woff2", KATEX_CSS).href,
  ]);
  assert.ok(w.log.fonts.some((f) => /italic 400 24px "KaTeX_Math"/.test(f)), "faces load before measuring");
  assert.equal(w.log.unmounted, 1);
  assert.equal(w.doc.body.children.length, 0, "the measuring box is gone");
  await w.tex.tex2svg("y", { display: false });
  assert.equal(w.log.strings[1], "$$y$$");
  assert.equal(w.log.fetched.length, 2, "fonts are fetched once per session");
});

test("tex2svg: dark theme puts every colour through the canvas filter; ink sets the base colour", async () => {
  const w = fakeWorld();
  const dark = await w.tex.tex2svg("x", { color: "#1e1e1e", theme: "dark" });
  assert.match(dark, /fill="#d3d3d3" xml:space="preserve">x</);
  assert.match(dark, /fill="#ff9090" xml:space="preserve">c</);
  assert.doesNotMatch(dark, /#1e1e1e/);
  const ink = await w.tex.tex2svg("x", { color: "#1e1e1e", theme: "dark", ink: "#e9ecef" });
  assert.match(ink, /fill="#e9ecef" xml:space="preserve">x</);
  assert.match(ink, /fill="#ff9090" xml:space="preserve">c</);
});

test("tex2svg: a KaTeX error is TEX_ERROR with KaTeX's message, and the box is still removed", async () => {
  const w = fakeWorld({ katex: "error" });
  await assert.rejects(w.tex.tex2svg("\\frac{a"), (e) => e.code === "TEX_ERROR" && e.message === "Expected '}'");
  assert.equal(w.log.unmounted, 1);
  assert.equal(w.doc.body.children.length, 0);
  await assert.rejects(w.tex.tex2svg("a $$ b"), (e) => e.code === "TEX_ERROR");
  const k = fakeWorld({ katex: "error-class" });
  await assert.rejects(k.tex.tex2svg("\\frac{a"), (e) => e.code === "TEX_ERROR" && e.message === "Expected '}'");
});

test("tex2svg: nothing drawn within the wait is RENDER_FAILED; a font that cannot load too", async () => {
  const w = fakeWorld({ katex: "none" });
  await assert.rejects(w.tex.tex2svg("x"), (e) => e.code === "RENDER_FAILED");
  assert.equal(w.doc.body.children.length, 0);
  clearFontCache();
  const f = fakeWorld({ fetchOk: false });
  await assert.rejects(f.tex.tex2svg("x"), (e) => e.code === "RENDER_FAILED" && /fonts/.test(e.message));
  assert.equal(f.doc.body.children.length, 0);
  clearFontCache();
});

test("tex2svg: renders run one at a time; a preamble string goes in front", async () => {
  const w = fakeWorld();
  const all = await Promise.all([w.tex.tex2svg("a"), w.tex.tex2svg("b", { preamble: "\\def\\R{x}" }), w.tex.tex2svg("c")]);
  assert.equal(all.length, 3);
  assert.deepEqual(w.log.boxesAtRender, [1, 1, 1], "never two measuring boxes at once");
  assert.equal(w.log.strings[1], "$$\\def\\R{x} \\displaystyle b$$");
});

test("colorMapper: base colour to ink, the rest through the theme", () => {
  const light = colorMapper({ color: "#1e1e1e" });
  assert.equal(light("rgb(30, 30, 30)"), "#1e1e1e");
  assert.equal(light("odd"), "odd");
  const dark = colorMapper({ color: "#1e1e1e", theme: "dark", ink: "#e9ecef" });
  assert.equal(dark("rgb(30, 30, 30)"), "#e9ecef");
  assert.equal(dark("rgb(255, 0, 0)"), "#ff9090");
});

test("traceKatex skips hidden spans and blank text; fontUrlFor reads the stylesheet's own rules", () => {
  const w = fakeWorld();
  const html = new El("span", w.doc);
  html.rect = { left: 0, top: 0, width: 10, height: 10 };
  const hidden = new El("span", w.doc);
  hidden.cs.visibility = "hidden";
  hidden.appendChild(textNode("z", { left: 0, top: 0, width: 5, height: 5 }, 4));
  html.appendChild(hidden);
  assert.deepEqual(traceKatex(html, { doc: w.doc, win: w.win }).items, []);
  const sheet = {
    href: "https://roamresearch.com/assets/css/npm/katex/dist/katex.min.css",
    cssRules: [{ style: { getPropertyValue: (k) => ({ "font-family": "KaTeX_Main", "font-weight": "700", "font-style": "normal", src: 'url(fonts/KaTeX_Main-Bold.woff2) format("woff2"), url(x.woff)' })[k] ?? "" } }],
  };
  const doc = { styleSheets: [sheet] };
  assert.equal(fontUrlFor(doc, { family: "KaTeX_Main", weight: 700, style: "normal" }), "https://roamresearch.com/assets/css/npm/katex/dist/fonts/KaTeX_Main-Bold.woff2");
  assert.equal(fontUrlFor(doc, { family: "KaTeX_Size1", weight: 400, style: "normal" }), "https://roamresearch.com/assets/css/npm/katex/dist/fonts/KaTeX_Size1-Regular.woff2");
  const locked = { styleSheets: [{ href: sheet.href, get cssRules() { throw new Error("SecurityError"); } }] };
  assert.match(fontUrlFor(locked, { family: "KaTeX_AMS", weight: 400, style: "normal" }), /fonts\/KaTeX_AMS-Regular\.woff2$/);
});
