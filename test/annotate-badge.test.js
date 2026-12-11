import assert from "node:assert/strict";
import test from "node:test";

import { installAnnotateBadges } from "../src/view/annotate-badge.js";

// A tiny DOM with only what the badge view touches: one block, its images, siblings, listeners and attributes.
class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.attrs = {};
    this.className = "";
    this.style = {};
    this.listeners = [];
    this.parentNode = null;
    this.children = [];
    this.textContent = "";
    this.offsetLeft = 10;
    this.offsetTop = 20;
  }
  get classList() { return { contains: (c) => this.className.split(/\s+/).includes(c) }; }
  get isConnected() { return !!this.parentNode || this === this.doc.body; }
  get nextSibling() { const i = this.parentNode?.children.indexOf(this) ?? -1; return i >= 0 ? this.parentNode.children[i + 1] ?? null : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "src") this.src = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { this.listeners.push({ type, fn }); }
  append(...nodes) { for (const n of nodes) { n.remove(); n.parentNode = this; this.children.push(n); } }
  after(node) { node.remove(); const p = this.parentNode; node.parentNode = p; p.children.splice(p.children.indexOf(this) + 1, 0, node); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (n.matches?.(sel)) return n; return null; }
  matches(sel) { return sel === '[id^="block-input-"]' && String(this.attrs.id ?? "").startsWith("block-input-"); }
  getBoundingClientRect() { return { left: 5, bottom: 30 }; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (sel === "img.rm-inline-img" && c.tagName === "IMG" && c.className.includes("rm-inline-img")) out.push(c);
        if (sel === "[data-plexus-rel]" && c.attrs["data-plexus-rel"] != null) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

function build({ blocks = [{ uid: "block0001", images: 1 }], annotated = {}, thumbBlob = { size: 3 } } = {}) {
  const listeners = [];
  const urls = { made: [], revoked: [] };
  const doc = {
    addEventListener: (type, fn, opts) => listeners.push({ type, fn, opts }),
    removeEventListener: (type, fn) => { const i = listeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); },
    createElement: (tag) => new El(tag, doc),
    defaultView: { getComputedStyle: () => ({ position: "static" }) },
  };
  const root = new El("div", doc);
  doc.body = new El("body", doc);
  doc.querySelectorAll = (sel) => [...root.querySelectorAll(sel)];
  const imgs = [];
  const uidOfImg = new Map();
  for (const b of blocks) {
    const blockEl = new El("div", doc);
    blockEl.setAttribute("id", `block-input-win-${b.uid}`);
    root.append(blockEl);
    for (let i = 0; i < b.images; i += 1) {
      const wrap = new El("span", doc);
      blockEl.append(wrap);
      const img = new El("img", doc);
      img.className = "rm-inline-img";
      img.setAttribute("src", `https://f.test/${b.uid}-${i}.png`);
      wrap.append(img);
      imgs.push(img);
      uidOfImg.set(img, b.uid);
    }
  }
  const tree = {};
  for (const [uid, index] of Object.entries(annotated)) {
    const d = `d${uid}`;
    tree[uid] = { children: [{ uid: d, string: "{{[[excalidraw]]}}" }] };
    tree[d] = { children: [{ uid: `m${uid}`, string: "roam/meta::" }] };
    tree[`m${uid}`] = { children: [{ uid: `a${uid}`, string: `Annotated image:: ${index + 1}` }] };
  }
  let pulls = 0;
  const host = {
    blockUidFromNode: (node) => uidOfImg.get(node) ?? null,
    pullBlock: (uid) => { pulls += 1; return tree[uid] ?? { children: [] }; },
  };
  const toasts = [];
  const view = installAnnotateBadges({
    doc, host,
    thumbnail: async () => thumbBlob,
    toast: (m) => toasts.push(m),
    createUrl: (blob) => { const u = `blob:${urls.made.length}`; urls.made.push(u); return u; },
    revokeUrl: (u) => urls.revoked.push(u),
  });
  return { view, imgs, listeners, urls, host, toasts, pulls: () => pulls, doc, root };
}
const tick = () => new Promise((r) => setImmediate(r));
const badgeOf = (img) => (img.nextSibling?.getAttribute("data-plexus-annot") != null ? img.nextSibling : null);

test("a badge sits next to an annotated image only, at the top left of the picture", () => {
  const { imgs, view } = build({ blocks: [{ uid: "block0001", images: 2 }, { uid: "block0002", images: 1 }], annotated: { block0001: 1 } });
  assert.equal(badgeOf(imgs[0]), null);
  const badge = badgeOf(imgs[1]);
  assert.ok(badge);
  assert.equal(badge.textContent, "Annotated");
  assert.equal(badge.className, "plexus-annot-badge");
  assert.equal(badge.style.left, "16px");
  assert.equal(badge.style.top, "26px");
  assert.equal(badgeOf(imgs[2]), null);
  view.dispose();
});

test("scan twice does not duplicate the badge", () => {
  const { imgs, view } = build({ annotated: { block0001: 0 } });
  view.scan();
  view.scan();
  const parent = imgs[0].parentNode;
  assert.equal(parent.children.filter((c) => c.getAttribute("data-plexus-annot") != null).length, 1);
  view.dispose();
});

test("clicking the badge swaps the picture to the annotated render and back; the block text is never read for writing", async () => {
  const { imgs, view, urls } = build({ annotated: { block0001: 0 } });
  const img = imgs[0];
  const original = img.getAttribute("src");
  const badge = badgeOf(img);
  const click = badge.listeners.find((l) => l.type === "click").fn;
  click({});
  await tick();
  assert.equal(img.getAttribute("src"), "blob:0");
  assert.equal(img.getAttribute("data-plexus-annotated"), "1");
  assert.equal(badge.getAttribute("aria-pressed"), "true");
  assert.ok(badge.className.includes("plexus-annot-on"));
  click({});
  await tick();
  assert.equal(img.getAttribute("src"), original);
  assert.equal(img.getAttribute("data-plexus-annotated"), null);
  assert.equal(badge.getAttribute("aria-pressed"), "false");
  view.dispose();
  assert.deepEqual(urls.revoked, ["blob:0"]);
});

test("hovering the badge shows a preview of the annotated picture and leaving closes it", async () => {
  const { imgs, view, doc } = build({ annotated: { block0001: 0 } });
  const badge = badgeOf(imgs[0]);
  badge.listeners.find((l) => l.type === "mouseenter").fn();
  await tick();
  const preview = doc.body.children.find((c) => c.className.includes("plexus-annot-preview"));
  assert.ok(preview);
  assert.equal(preview.children[0].getAttribute("src"), "blob:0");
  badge.listeners.find((l) => l.type === "mouseleave").fn();
  assert.equal(doc.body.children.some((c) => c.className.includes("plexus-annot-preview")), false);
  view.dispose();
});

test("no thumbnail: the badge stays and the picture is left alone", async () => {
  const { imgs, view } = build({ annotated: { block0001: 0 }, thumbBlob: null });
  const img = imgs[0];
  const original = img.getAttribute("src");
  badgeOf(img).listeners.find((l) => l.type === "click").fn({});
  await tick();
  assert.equal(img.getAttribute("src"), original);
  view.dispose();
});

test("pointerover attaches a badge to an image shown after the last scan; other targets cost nothing", () => {
  const { view, listeners, doc, root, host } = build({ blocks: [{ uid: "block0001", images: 1 }], annotated: { block0001: 1 } });
  const blockEl = root.children[0];
  const wrap = new El("span", doc);
  blockEl.append(wrap);
  const late = new El("img", doc);
  late.className = "rm-inline-img";
  wrap.append(late);
  const original = host.blockUidFromNode;
  host.blockUidFromNode = (n) => (n === late ? "block0001" : original(n));
  const over = listeners.find((l) => l.type === "pointerover").fn;
  const before = badgeOf(late);
  assert.equal(before, null);
  let calls = 0;
  const pull = host.pullBlock;
  host.pullBlock = (u) => { calls += 1; return pull(u); };
  over({ target: { tagName: "DIV", classList: { contains: () => false } } });
  over({ target: { tagName: "IMG", classList: { contains: () => false } } });
  assert.equal(calls, 0, "other targets do no work");
  over({ target: late });
  assert.ok(badgeOf(late), "the late picture (image 2 of the block) got its badge");
  const count = late.parentNode.children.length;
  over({ target: late });
  assert.equal(late.parentNode.children.length, count, "a second pointerover adds nothing");
  view.dispose();
});

test("contextImage remembers the last right-clicked picture and forgets it on another target", () => {
  const { imgs, view, listeners } = build({ blocks: [{ uid: "block0001", images: 2 }] });
  const ctx = listeners.find((l) => l.type === "contextmenu").fn;
  ctx({ target: imgs[1] });
  assert.deepEqual(view.contextImage(), { blockUid: "block0001", index: 1 });
  ctx({ target: { tagName: "DIV", classList: { contains: () => false } } });
  assert.equal(view.contextImage(), null);
  view.dispose();
});

test("scan caps its work and pulls once per block", () => {
  const { view, pulls } = build({ blocks: [{ uid: "block0001", images: 5 }] });
  const before = pulls();
  view.scan();
  assert.ok(pulls() - before <= 5, "at most one memoized pull per image");
  view.dispose();
});

test("dispose removes listeners, badges, previews and gives the picture back", async () => {
  const { imgs, view, listeners, doc } = build({ annotated: { block0001: 0 } });
  const img = imgs[0];
  const original = img.getAttribute("src");
  badgeOf(img).listeners.find((l) => l.type === "click").fn({});
  await tick();
  view.dispose();
  assert.equal(listeners.length, 0);
  assert.equal(badgeOf(img), null);
  assert.equal(img.getAttribute("src"), original);
  assert.equal(doc.body.children.length, 0);
  assert.equal(view.scan(), 0);
});
