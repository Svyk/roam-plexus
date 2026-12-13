import assert from "node:assert/strict";
import test from "node:test";

import { monogramSvg, urlCard } from "../src/model/url-card.js";
import * as pack from "../src/packs/linkmarks.js";
import { createEmbedOverlay } from "../src/view/embeds.js";
import { baseElement } from "../src/model/embeds.js";
import { FakeEl, pointer, click } from "./sbar-world.js";

const FILE = "file:///Users/me/pics/My%20Photo.png";
const FTP = "ftp://files.example.org/share/scan.jpg";
const placeholder = (id, url = FILE, extra = {}) => ({ ...baseElement(id, "image", 100, 200, 120, 80), fileId: "old", status: "error", customData: { firebaseUrl: url }, ...extra });

test("urlCard: https, http, ftp, file, mailto", () => {
  const a = urlCard("https://www.example.com/docs/getting-started_guide.html?x=1");
  assert.equal(a.protocol, "https");
  assert.equal(a.domain, "example.com");
  assert.equal(a.host, "www.example.com");
  assert.equal(a.title, "Getting started guide");
  assert.equal(a.path, "/docs/getting-started_guide.html?x=1");
  assert.equal(a.badge, "https");
  assert.equal(a.secure, true);
  assert.equal(a.monogram, "EX");
  assert.equal(urlCard("http://example.com").secure, false);
  assert.equal(urlCard("http://example.com").title, "example.com");
  const f = urlCard(FTP);
  assert.equal(f.badge, "ftp");
  assert.equal(f.title, "Scan");
  const l = urlCard(FILE);
  assert.equal(l.badge, "file");
  assert.equal(l.title, "My Photo");
  assert.equal(l.domain, "");
  assert.equal(l.monogram, "FI");
  const m = urlCard("mailto:ann@corp.org");
  assert.equal(m.badge, "mailto");
  assert.equal(m.domain, "corp.org");
  assert.equal(m.path, "ann@corp.org");
});

test("urlCard: markdown title, invalid input, long path, determinism", () => {
  const md = urlCard("[My site](https://example.com/a)");
  assert.equal(md.title, "My site");
  assert.equal(md.url, "https://example.com/a");
  for (const bad of ["example.com", "not a url", "", null, "javascript:alert(1)", "[x](nope)", "https://a b.com"]) assert.equal(urlCard(bad), null, String(bad));
  const long = urlCard(`https://example.com/${"segment/".repeat(20)}`);
  assert.equal(long.path.length, 48);
  assert.ok(long.path.endsWith("…"));
  assert.equal(urlCard("https://example.com/a").hue, urlCard("https://example.com/b").hue);
  assert.ok(urlCard("https://example.com").hue >= 0 && urlCard("https://example.com").hue < 360);
  assert.notEqual(urlCard("https://example.com").hue, urlCard("https://zebra.org").hue);
});

test("monogramSvg is deterministic and escapes the letters", () => {
  const card = urlCard("https://example.com");
  assert.equal(monogramSvg(card), monogramSvg(card));
  assert.match(monogramSvg(card, 40), /width="40"/);
  assert.match(monogramSvg(card), />EX<\/text>/);
  const svg = monogramSvg({ hue: 10, monogram: '<"&>' });
  assert.ok(!svg.includes('<"'));
  assert.match(svg, /&lt;&quot;&amp;&gt;/);
});

test("localFileInfo", () => {
  assert.deepEqual(pack.localFileInfo(FILE), { protocol: "file", name: "My Photo.png", isImage: true });
  assert.deepEqual(pack.localFileInfo(FTP), { protocol: "ftp", name: "scan.jpg", isImage: true });
  assert.equal(pack.localFileInfo("file:///a/b/report.pdf").isImage, false);
  assert.equal(pack.localFileInfo("ftp://host.example.org").name, "host.example.org");
  assert.equal(pack.localFileInfo("https://example.com/a.png"), null);
  assert.equal(pack.localFileInfo(null), null);
});

test("placeholderPatch: image keeps its box, takes the file, drops the dead address", () => {
  const { patch, add } = pack.placeholderPatch(placeholder("p", FILE, { link: FILE }), "f1", {});
  assert.equal(add, null);
  assert.equal(patch.fileId, "f1");
  assert.equal(patch.status, "saved");
  assert.equal(patch.link, null);
  assert.equal(patch.customData.firebaseUrl, undefined);
  assert.equal(patch.customData.originalLink, FILE);
  assert.deepEqual([patch.x, patch.y, patch.width, patch.height], [100, 200, 120, 80]);
  const fit = pack.placeholderPatch(placeholder("p"), "f1", { width: 400, height: 100 }).patch;
  assert.equal(fit.width, 120);
  assert.equal(fit.height, 30);
  assert.equal(fit.y, 225);
});

test("placeholderPatch: a shape carrying the link becomes an image of the same box", () => {
  const rect = { ...baseElement("r", "rectangle", 10, 20, 90, 60), link: FILE, angle: 0.5 };
  const { patch, add } = pack.placeholderPatch(rect, "f1", { newId: "n1" });
  assert.equal(patch.isDeleted, true);
  assert.equal(add.type, "image");
  assert.equal(add.id, "n1");
  assert.equal(add.fileId, "f1");
  assert.equal(add.link, null);
  assert.equal(add.angle, 0.5);
  assert.deepEqual([add.x, add.y, add.width, add.height], [10, 20, 90, 60]);
  assert.equal(add.customData.originalLink, FILE);
});

function world({ elements, selected = [] }) {
  const body = new FakeEl("body");
  const doc = { body, createElement: (t) => new FakeEl(t) };
  const frames = [];
  const written = [];
  const toasts = [];
  const writes = [];
  const files = [];
  const win = { requestAnimationFrame: (f) => { frames.push(f); return frames.length; }, cancelAnimationFrame() {}, navigator: { clipboard: { writeText: async (t) => { written.push(t); } } } };
  const opens = [];
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 }, scene: { getSceneNonce: () => 1 }, onChangeEmitter: { on: () => () => {} }, onScrollChangeEmitter: { on: () => () => {} } };
  const w = { elements, written, toasts, writes, files, body };
  const editor = { app, drawingUid: "u1", el: new FakeEl("div") };
  w.env = {
    doc, win,
    onEditorOpen: (fn) => { opens.push(fn); return () => {}; },
    onEditorClose: () => () => {}, onSettingChange: () => () => {},
    settings: () => ({}), all: () => w.elements, scripted: () => false,
    toast: (m) => toasts.push(m),
    need: () => editor, editor: () => editor,
    selected: () => w.elements.filter((e) => selected.includes(e.id)),
    newId: (() => { let n = 0; return () => `plxid${++n}`; })(),
    addFiles: (_ed, list) => { files.push(...list); return true; },
    apply: (_ed, label, next, opts) => { const out = next(w.elements); writes.push({ label, out, opts }); w.elements = out; return true; },
  };
  w.open = () => {
    const off = pack.setup(w.env);
    for (const fn of opens) fn(editor);
    for (const f of frames.splice(0)) f?.();
    w.node = () => body.children.find((c) => c.classes.has("plexus-linkmarks")).children[0];
    return off;
  };
  return w;
}

const flush = () => new Promise((r) => setTimeout(r, 5));
const goodFile = { name: "pic.png", type: "image/png", size: 100 };
const deps = (file = goodFile) => ({ pickFile: async () => file, readDataURL: async () => "data:image/png;base64,AAAA", loadSize: async () => ({ width: 240, height: 80 }) });

test("attach flow: one write, addFiles with the data URL, placeholder updated in place", async () => {
  const w = world({ elements: [placeholder("p")] });
  assert.equal(await pack.attachLocalFile(w.env, w.elements[0], deps()), true);
  assert.equal(w.files.length, 1);
  assert.equal(w.files[0].dataURL, "data:image/png;base64,AAAA");
  assert.equal(w.files[0].mimeType, "image/png");
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].label, "Attach local file");
  const el = w.elements[0];
  assert.equal(el.fileId, w.files[0].id);
  assert.equal(el.status, "saved");
  assert.equal(el.width, 120);
  assert.equal(el.height, 40);
  assert.equal(el.customData.originalLink, FILE);
  assert.deepEqual(w.toasts, ["File attached"]);
});

test("attach flow: cancel changes nothing; a non-image or oversized file is refused", async () => {
  const w = world({ elements: [placeholder("p")] });
  assert.equal(await pack.attachLocalFile(w.env, w.elements[0], deps(null)), false);
  assert.equal(await pack.attachLocalFile(w.env, w.elements[0], deps({ name: "a.txt", type: "text/plain", size: 5 })), false);
  assert.equal(await pack.attachLocalFile(w.env, w.elements[0], deps({ name: "a.png", type: "image/png", size: 99e6 })), false);
  assert.equal(w.writes.length, 0);
  assert.equal(w.files.length, 0);
  assert.equal(w.elements[0].fileId, "old");
});

test("attach command works on the selected placeholder; a plain shape is told what to select", async () => {
  const w = world({ elements: [placeholder("p"), baseElement("q", "rectangle", 0, 0, 10, 10)], selected: ["p"] });
  const cmd = pack.commands(w.env).find((c) => c.id === "attachLocalFile");
  assert.ok(cmd);
  assert.equal(w.env.selected()[0].id, "p");
  await pack.attachLocalFile(w.env, w.env.selected()[0], deps());
  assert.equal(w.writes.length, 1);
  const none = world({ elements: [baseElement("q", "rectangle", 0, 0, 10, 10)], selected: ["q"] });
  await pack.commands(none.env).find((c) => c.id === "attachLocalFile").run();
  assert.deepEqual(none.toasts, ["Select a picture linked to a local file"]);
});

test("local mark: label has protocol and file name; plain click copies, Alt-click attaches", async () => {
  const w = world({ elements: [placeholder("p", FTP)] });
  const off = w.open();
  const node = w.node();
  assert.match(node.title, /^ftp: scan\.jpg — click to copy the link/);
  assert.match(node.attrs["aria-label"], /^ftp: scan\.jpg/);
  click(node);
  await flush();
  assert.deepEqual(w.written, [FTP]);
  assert.equal(w.files.length, 0);
  off();
});

test("Alt-click on a local mark routes to attach (picker called), not copy", async () => {
  const w = world({ elements: [placeholder("p", FILE)] });
  const off = w.open();
  const node = w.node();
  const input = new FakeEl("input");
  input.click = () => {};
  w.env.doc.createElement = (t) => (t === "input" ? input : new FakeEl(t));
  w.env.toast = (m) => w.toasts.push(m);
  pointer(node, "pointerdown", { altKey: true });
  click(node, { altKey: true });
  await flush();
  assert.deepEqual(w.written, []);
  assert.ok(w.body.children.includes(input), "file input was added for the picker");
  input.remove();
  off();
});

function embedWorld(ref) {
  const mk = () => ({
    style: {}, children: [], className: "", textContent: "", attrs: {}, listeners: {}, hidden: false, offsetHeight: 0,
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute() {},
    removeEventListener(t) { delete this.listeners[t]; }, addEventListener(t, fn) { this.listeners[t] = fn; },
    append(...c) { for (const x of c) x.parentNode = this; this.children.push(...c); },
    querySelectorAll: () => [], remove() { this.removed = true; },
  });
  const body = mk();
  const frames = [];
  const written = [];
  const opened = [];
  const doc = {
    body,
    defaultView: {
      requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {},
      addEventListener() {}, removeEventListener() {}, navigator: { clipboard: { writeText: async (t) => { written.push(t); } } },
      open: (...a) => opened.push(a),
    },
    createElement: mk, addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null,
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, selectedElementIds: {}, selectedGroupIds: {} },
    getSceneElementsIncludingDeleted: () => [{ id: "e1", type: "rectangle", x: 0, y: 0, width: 200, height: 80, angle: 0, isDeleted: false, customData: { plexus: { embed: ref } } }],
    updateScene() {},
  };
  const containerEl = Object.assign(mk(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }) });
  const toasts = [];
  const pulls = [];
  const overlay = createEmbedOverlay({
    doc, api: { ui: { components: { renderString() {}, unmountNode() {} } } }, host: { pullEmbedContent: async (r) => { pulls.push(r); return null; }, watchEmbed: () => () => {} },
    app, containerEl, subscribe: () => () => {}, sleep: async () => {}, waitQuiet: () => Promise.resolve(), toast: (m) => toasts.push(m),
  });
  const flush2 = async () => { while (frames.length) frames.shift()(); await new Promise((r) => setTimeout(r, 0)); };
  return { body, overlay, written, opened, toasts, pulls, flush: flush2 };
}

const find = (node, cls) => { for (const c of node.children ?? []) { if (c.className.split(" ").includes(cls)) return c; const d = find(c, cls); if (d) return d; } return null; };

test("embed card for a web address shows monogram, title, domain and path, badge; copy and open work", async () => {
  const t = embedWorld("[Getting started](https://www.example.com/docs/intro)");
  await t.flush();
  const root = t.body.children[0];
  assert.ok(root.className.includes("plexus-embed--url"));
  assert.equal(root.children[0].textContent, "Getting started");
  assert.match(find(root, "plexus-urlcard-mono").innerHTML, /<svg/);
  assert.equal(find(root, "plexus-urlcard-title").textContent, "Getting started");
  assert.equal(find(root, "plexus-urlcard-line").textContent, "example.com/docs/intro");
  assert.equal(find(root, "plexus-urlcard-badge").textContent, "https");
  assert.ok(find(root, "plexus-urlcard-badge").className.includes("--secure"));
  assert.deepEqual(t.pulls, []);
  const ev = { stopPropagation() {} };
  find(root, "plexus-urlcard-copy").listeners.click(ev);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(t.written, ["https://www.example.com/docs/intro"]);
  assert.deepEqual(t.toasts, ["Link copied"]);
  find(root, "plexus-urlcard-open").listeners.click(ev);
  assert.deepEqual(t.opened, [["https://www.example.com/docs/intro", "_blank", "noopener,noreferrer"]]);
  t.overlay.dispose();
});

test("embed card for a file:// address has copy but no open button", async () => {
  const t = embedWorld(FILE);
  await t.flush();
  const root = t.body.children[0];
  assert.ok(find(root, "plexus-urlcard-copy"));
  assert.equal(find(root, "plexus-urlcard-open"), null);
  assert.equal(find(root, "plexus-urlcard-badge").textContent, "file");
  t.overlay.dispose();
});
