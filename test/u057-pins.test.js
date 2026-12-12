import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { createRoamHost } from "../src/host/roam.js";
import { createGalleryData } from "../src/host/region-gallery-data.js";
import { selectedElementIds, viewportRectOf } from "../src/host/native.js";
import { COMMAND_ICONS } from "../src/model/command-icons.js";
import {
  formatDailyTitle,
  formatShortDue,
  ownerInitials,
  parseDailyTitle,
  parseDateInput,
  parsePinMeta,
  pinChipState,
  planPinMetaWrite,
} from "../src/model/pin-meta.js";
import { serializeRegion } from "../src/model/region.js";
import {
  REGION_COMMENTS_QUERY,
  commentBadgeText,
  mapCommentCounts,
  selectedRegionForComment,
} from "../src/model/region-comments.js";
import { plexusCanvasItems, installRoamMenus } from "../src/view/context-menus.js";
import { createPinChipsLayer } from "../src/view/pin-chips-layer.js";
import { createRegionGalleryRenderer } from "../src/view/region-gallery.js";
import { createRegionsLayer } from "../src/view/regions-layer.js";

function fakeNode(tag = "div") {
  return {
    tag,
    tagName: tag.toUpperCase(),
    children: [],
    listeners: {},
    className: "",
    style: {},
    textContent: "",
    title: "",
    value: "",
    type: "",
    placeholder: "",
    attrs: {},
    parentNode: null,
    classList: {
      add(c) { this._owner.className = [...new Set([...this._owner.className.split(/\s+/).filter(Boolean), c])].join(" "); },
      remove(c) { this._owner.className = this._owner.className.split(/\s+/).filter((x) => x && x !== c).join(" "); },
      contains(c) { return this._owner.className.split(/\s+/).includes(c); },
    },
    init() { this.classList._owner = this; return this; },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...nodes) { for (const n of nodes) { if (n && typeof n === "object") { n.parentNode = this; this.children.push(n); } } },
    insertBefore(n, ref) { n.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, n); },
    get nextSibling() { if (!this.parentNode) return null; const i = this.parentNode.children.indexOf(this); return this.parentNode.children[i + 1] ?? null; },
    replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...nodes); },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; this._removed = true; },
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n._top === true && !this._removed; },
    contains(node) { if (node === this) return true; return this.children.some((c) => c.contains?.(node)); },
    closest() { return null; },
    focus() {},
    select() {},
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t, e = {}) {
      const ev = { target: this, defaultPrevented: false, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.defaultPrevented = true; }, ...e };
      for (const f of [...(this.listeners[t] || [])]) f(ev);
      return ev;
    },
    find(pred) {
      const out = [];
      const match = typeof pred === "string" ? (n) => n.className.split(/\s+/).includes(pred) : pred;
      const walk = (n) => { if (match(n)) out.push(n); for (const c of n.children || []) walk(c); };
      walk(this);
      return out;
    },
  }.init();
}

function fakeDoc() {
  const body = fakeNode("body");
  body._top = true;
  const doc = Object.assign(fakeNode("doc"), {
    body,
    hidden: false,
    defaultView: {},
    createElement: (t) => fakeNode(t),
    createElementNS: (_ns, t) => fakeNode(t),
  });
  return doc;
}

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

function miniGraph() {
  const blocks = new Map();
  let seq = 0;
  const put = (uid, string, parent = null) => {
    const row = { uid, string, parent, children: [], order: 0 };
    blocks.set(uid, row);
    if (parent && blocks.has(parent)) {
      const p = blocks.get(parent);
      row.order = p.children.length;
      p.children.push(uid);
    }
    return row;
  };
  const pullBlock = (uid) => {
    const row = blocks.get(uid);
    if (!row) return null;
    return {
      uid: row.uid,
      string: row.string,
      children: row.children.map((id, idx) => {
        const c = blocks.get(id);
        return { uid: c.uid, string: c.string, order: idx };
      }),
    };
  };
  const createBlock = async ({ parentUid, string = "" }) => {
    const uid = `b${String(++seq).padStart(8, "0")}`;
    put(uid, string, parentUid);
    return uid;
  };
  const updateBlock = async (uid, string) => {
    const row = blocks.get(uid);
    if (!row) throw new Error(`missing ${uid}`);
    row.string = string;
    return true;
  };
  const deleteBlock = async (uid) => {
    const row = blocks.get(uid);
    if (!row) return false;
    if (row.parent && blocks.has(row.parent)) {
      const p = blocks.get(row.parent);
      p.children = p.children.filter((x) => x !== uid);
    }
    blocks.delete(uid);
    return true;
  };
  return { blocks, put, pullBlock, createBlock, updateBlock, deleteBlock };
}

// ---- B8: Owner and due parsing, chip states, write planning ----

test("B8 parsePinMeta: inline @[[Name]] owner, daily-page due ref, initials and date helpers", () => {
  const now = new Date(2026, 11, 12); // Dec 12, 2026
  const meta = parsePinMeta("Verify flow @[[Jane Doe]] by [[December 14th, 2026]]", { now });
  assert.equal(meta.owner, "Jane Doe");
  assert.equal(meta.ownerInitials, "JD");
  assert.deepEqual(meta.due, { year: 2026, month: 12, day: 14, iso: "2026-12-14", title: "December 14th, 2026" });
  assert.equal(meta.dueShort, "Dec 14");
  assert.equal(meta.done, false);
  assert.equal(meta.overdue, false);

  assert.equal(ownerInitials("People/Mary Ann Smith"), "MS");
  assert.equal(ownerInitials("Alice"), "A");
  assert.equal(formatDailyTitle("2026-12-01"), "December 1st, 2026");
  assert.equal(formatDailyTitle("2026-12-02"), "December 2nd, 2026");
  assert.equal(formatDailyTitle("2026-12-03"), "December 3rd, 2026");
  assert.equal(formatDailyTitle("2026-12-11"), "December 11th, 2026");
  assert.equal(formatShortDue("2026-12-14"), "Dec 14");
  assert.equal(parseDailyTitle("February 30th, 2026"), null);
  assert.equal(parseDateInput("not a date").error, "Enter a valid date");
  assert.equal(parseDateInput("2026-12-14").due.title, "December 14th, 2026");
});

test("B8 parsePinMeta: Roam attribute children (inline and bare single-ref value child) override inline text", () => {
  const now = new Date(2026, 11, 12);
  const inlineAttrs = parsePinMeta({
    uid: "c1",
    string: "Check pump @[[Old Person]] [[December 1st, 2026]]",
    children: [
      { uid: "c1a", string: "Owner:: [[Bob Builder]]", order: 0 },
      { uid: "c1b", string: "Due:: [[December 20th, 2026]]", order: 1 },
    ],
  }, { now });
  assert.equal(inlineAttrs.owner, "Bob Builder");
  assert.equal(inlineAttrs.ownerInitials, "BB");
  assert.equal(inlineAttrs.due.iso, "2026-12-20");
  assert.equal(inlineAttrs.overdue, false);

  // Bare attribute block whose child is a single page ref (Roam attribute model).
  const bareChildAttrs = parsePinMeta({
    uid: "c2",
    string: "Review spec",
    children: [
      { uid: "c2a", string: "Owner::", order: 0, children: [{ uid: "c2a1", string: "[[Alice Chen]]", order: 0 }] },
      { uid: "c2b", string: "Due::", order: 1, children: [{ uid: "c2b1", string: "[[December 10th, 2026]]", order: 0 }] },
    ],
  }, { now });
  assert.equal(bareChildAttrs.owner, "Alice Chen");
  assert.equal(bareChildAttrs.ownerInitials, "AC");
  assert.equal(bareChildAttrs.due.title, "December 10th, 2026");
  assert.equal(bareChildAttrs.overdue, true);

  // Pass-through roam/meta:: proxy block.
  const metaProxy = parsePinMeta({
    uid: "c3",
    string: "Check pressure",
    children: [
      {
        uid: "c3m",
        string: "roam/meta::",
        order: 0,
        children: [
          { uid: "c3o", string: "Owner:: [[Sam Lee]]", order: 0 },
          { uid: "c3d", string: "Due:: [[December 14th, 2026]]", order: 1 },
        ],
      },
    ],
  }, { now });
  assert.equal(metaProxy.owner, "Sam Lee");
  assert.equal(metaProxy.dueShort, "Dec 14");
});

test("B8 pinChipState: open, overdue (red), and done (grey overrides overdue) with full hover tooltip", () => {
  const now = new Date(2026, 11, 12);

  const open = pinChipState(parsePinMeta({
    uid: "p1",
    string: "Note",
    children: [
      { uid: "p1a", string: "Owner:: [[Jane Doe]]", order: 0 },
      { uid: "p1b", string: "Due:: [[December 14th, 2026]]", order: 1 },
    ],
  }, { now }));
  assert.equal(open.status, "open");
  assert.deepEqual(open.ownerChip, { text: "JD", state: "open" });
  assert.deepEqual(open.dueChip, { text: "Dec 14", state: "open" });
  assert.equal(open.tooltip, "Jane Doe · December 14th, 2026");

  const overdue = pinChipState(parsePinMeta({
    uid: "p2",
    string: "Late item @[[Jane Doe]] [[December 10th, 2026]]",
  }, { now }));
  assert.equal(overdue.status, "overdue");
  assert.deepEqual(overdue.dueChip, { text: "Dec 10", state: "overdue" });
  assert.equal(overdue.tooltip, "Jane Doe · December 10th, 2026 (overdue)");

  const doneMacro = pinChipState(parsePinMeta({
    uid: "p3",
    string: "{{[[DONE]]}} Fixed @[[Jane Doe]] [[December 10th, 2026]]",
  }, { now }));
  assert.equal(doneMacro.status, "done");
  assert.equal(doneMacro.ownerChip.state, "done");
  assert.equal(doneMacro.dueChip.state, "done");
  assert.equal(doneMacro.tooltip, "Jane Doe · December 10th, 2026 (done)");

  const doneTag = pinChipState(parsePinMeta({
    uid: "p4",
    string: "Closed #done",
    children: [{ uid: "p4a", string: "Due:: [[December 1st, 2026]]", order: 0 }],
  }, { now }));
  assert.equal(doneTag.status, "done");
  assert.equal(doneTag.dueChip.state, "done");

  const doneStatus = pinChipState(parsePinMeta({
    uid: "p5",
    string: "Wrapped up",
    children: [
      { uid: "p5a", string: "Owner:: [[Jane Doe]]", order: 0 },
      { uid: "p5b", string: "Status:: [[Done]]", order: 1 },
    ],
  }, { now }));
  assert.equal(doneStatus.status, "done");
  assert.equal(doneStatus.ownerChip.state, "done");

  assert.equal(pinChipState(parsePinMeta({ uid: "p6", string: "Plain comment" }, { now })), null);
});

test("B8 planPinMetaWrite: creates, updates inline and bare single-ref children in place, and clears cleanly", () => {
  // 1. Fresh comment block -> creates Owner:: and Due:: children.
  const fresh = planPinMetaWrite({ uid: "c1", string: "Check valve", children: [] }, { owner: "Jane Doe", due: "2026-12-14" });
  assert.equal(fresh.error, null);
  assert.deepEqual(fresh.ops, [
    { op: "create", parentUid: "c1", order: "last", string: "Owner:: [[Jane Doe]]" },
    { op: "create", parentUid: "c1", order: "last", string: "Due:: [[December 14th, 2026]]" },
  ]);

  // 2. Existing bare Owner:: with single page-ref value child -> updates value child in place.
  const bare = planPinMetaWrite({
    uid: "c2",
    string: "Check valve",
    children: [
      { uid: "o1", string: "Owner::", order: 0, children: [{ uid: "ov1", string: "[[Old Name]]", order: 0 }] },
      { uid: "d1", string: "Due:: [[December 10th, 2026]]", order: 1 },
    ],
  }, { owner: "[[Jane Doe]]", due: "December 18th, 2026" });
  assert.deepEqual(bare.ops, [
    { op: "update", uid: "ov1", string: "[[Jane Doe]]" },
    { op: "update", uid: "d1", string: "Due:: [[December 18th, 2026]]" },
  ]);

  // 3. Clearing removes attribute children and strips inline mentions.
  const cleared = planPinMetaWrite({
    uid: "c3",
    string: "Check valve @[[Jane Doe]] [[December 14th, 2026]]",
    children: [{ uid: "o3", string: "Owner:: [[Jane Doe]]", order: 0 }],
  }, { owner: "", due: "" });
  assert.deepEqual(cleared.ops, [
    { op: "delete", uid: "o3" },
    { op: "update", uid: "c3", string: "Check valve" },
  ]);

  // 4. Invalid date returns an error and performs no writes.
  const bad = planPinMetaWrite({ uid: "c4", string: "Check valve", children: [] }, { owner: "Jane", due: "not-a-date" });
  assert.equal(bad.error, "Enter a valid date");
  assert.deepEqual(bad.ops, []);
});

// ---- B8: Pin chips overlay ----

test("B8 createPinChipsLayer: draws owner/due chips, overdue red and done grey, full hover tooltip, zero pan writes", () => {
  const doc = fakeDoc();
  const frames = [];
  const raf = (cb) => { frames.push(cb); return frames.length; };
  const flushFrames = () => { while (frames.length) frames.shift()(); };

  const blocks = {
    pinOpen: { uid: "pinOpen", string: "Open note", children: [{ uid: "a1", string: "Owner:: [[Jane Doe]]", order: 0 }, { uid: "a2", string: "Due:: [[December 14th, 2026]]", order: 1 }] },
    pinLate: { uid: "pinLate", string: "Late @[[Bob Ross]] [[December 10th, 2026]]", children: [] },
    pinDone: { uid: "pinDone", string: "{{[[DONE]]}} Done @[[Alice]] [[December 10th, 2026]]", children: [] },
    pinPlain: { uid: "pinPlain", string: "No owner or due", children: [] },
  };
  const elements = [
    { id: "e1", type: "text", x: 100, y: 50, width: 80, height: 20, version: 1, isDeleted: false, customData: { plexus: { comment: "pinOpen" } } },
    { id: "e2", type: "text", x: 200, y: 120, width: 60, height: 20, version: 1, isDeleted: false, customData: { plexus: { comment: "pinLate" } } },
    { id: "e3", type: "text", x: 300, y: 180, width: 70, height: 20, version: 1, isDeleted: false, customData: { plexus: { comment: "pinDone" } } },
    { id: "e4", type: "text", x: 400, y: 220, width: 50, height: 20, version: 1, isDeleted: false, customData: { plexus: { comment: "pinPlain" } } },
  ];
  let sceneWrites = 0;
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene() { sceneWrites += 1; },
  };
  let subCb = null;
  const native = { viewportRectOf, subscribeViewport: (_a, cb) => { subCb = cb; return () => { subCb = null; }; } };
  const host = { pullBlock: (uid) => blocks[uid] ?? null };
  const opened = [];
  const edited = [];
  const dec12 = new Date(2026, 11, 12).getTime();

  const layer = createPinChipsLayer({
    doc,
    app,
    containerEl: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }) },
    host,
    native,
    zIndex: 42,
    onOpenThread: (uid) => opened.push(uid),
    onEditMeta: (uid) => edited.push(uid),
    raf,
    caf() {},
    now: () => dec12,
  });

  assert.equal(layer.count(), 3);
  assert.equal(sceneWrites, 0);
  const groups = doc.body.find("plexus-pin-chips");
  assert.equal(groups.length, 3);

  const openGroup = groups.find((g) => g.attrs["data-uid"] === "pinOpen");
  assert.equal(openGroup.style.left, "180px");
  assert.equal(openGroup.style.top, "50px");
  assert.equal(openGroup.title, "Jane Doe · December 14th, 2026");
  assert.deepEqual(openGroup.children.map((c) => c.textContent), ["JD", "Dec 14"]);
  assert.equal(openGroup.children[1].className.includes("plexus-pin-chip--overdue"), false);

  const lateGroup = groups.find((g) => g.attrs["data-uid"] === "pinLate");
  assert.equal(lateGroup.attrs["data-status"], "overdue");
  assert.equal(lateGroup.children[1].className.includes("plexus-pin-chip--overdue"), true);
  assert.match(lateGroup.title, /Bob Ross.*December 10th, 2026/);

  const doneGroup = groups.find((g) => g.attrs["data-uid"] === "pinDone");
  assert.equal(doneGroup.attrs["data-status"], "done");
  assert.equal(doneGroup.children[0].className.includes("plexus-pin-chip--done"), true);
  assert.equal(doneGroup.children[1].className.includes("plexus-pin-chip--done"), true);
  assert.equal(doneGroup.children[1].className.includes("plexus-pin-chip--overdue"), false);

  // Interactions: click opens thread, Shift+click & right-click open owner/due form.
  openGroup.fire("click");
  openGroup.fire("click", { shiftKey: true });
  lateGroup.fire("contextmenu");
  assert.deepEqual(opened, ["pinOpen"]);
  assert.deepEqual(edited, ["pinOpen", "pinLate"]);

  // Pan frame updates only the stage transform, never individual chips.
  let chipStyleWrites = 0;
  openGroup.style = new Proxy(openGroup.style, { set(t, k, v) { chipStyleWrites++; t[k] = v; return true; } });
  app.state.scrollX = -25;
  subCb();
  flushFrames();
  assert.equal(chipStyleWrites, 0);
  const stage = doc.body.find("plexus-pin-chips-stage")[0];
  assert.equal(stage.style.transform, "translate(-25px, 0px) scale(1)");

  layer.dispose();
  assert.equal(doc.body.find("plexus-pin-chips-layer").length, 0);
});

// ---- B8: Interactive "Pin owner and due…" form + writes ----

test("B8 actions.pinOwnerDue: interactive form with page autocomplete and date writes Roam attributes", async () => {
  const doc = fakeDoc();
  const graph = miniGraph();
  graph.put("draw00001", "{{[[excalidraw]]}}");
  graph.put("c00000001", "Check manifold", "draw00001");

  const pinEl = { id: "pin1", type: "text", text: "Check manifold", isDeleted: false, customData: { plexus: { comment: "c00000001" } } };
  const app = {
    state: { selectedElementIds: { pin1: true } },
    getSceneElements: () => [pinEl],
    getSceneElementsIncludingDeleted: () => [pinEl],
    updateScene() { throw new Error("scene should not be modified"); },
  };
  const emitted = [];
  const toasts = [];
  const searches = [];
  const host = {
    pullBlock: graph.pullBlock,
    createBlock: graph.createBlock,
    updateBlock: graph.updateBlock,
    deleteBlock: graph.deleteBlock,
    searchPages: async (q) => { searches.push(q); return ["Jane Doe", "Janet Jackson"].filter((p) => p.toLowerCase().includes(q.toLowerCase())); },
  };
  const actions = createActions({
    host,
    native: { activeEditor: () => ({ app, drawingUid: "draw00001" }), selectedElementIds },
    cache: {},
    cold: {},
    toaster: { show: (m) => toasts.push(m) },
    spotlight: () => () => {},
    getSettings: () => ({}),
    doc,
    emit: (d) => emitted.push(d),
  });

  const pending = actions.pinOwnerDue();
  await flush();

  const dialog = doc.body.find("plexus-form-prompt")[0];
  assert.ok(dialog, "form prompt opened");
  const inputs = dialog.find((n) => n.tag === "input");
  assert.equal(inputs.length, 2);
  const [ownerInput, dueInput] = inputs;
  assert.equal(dueInput.type, "date");

  // Type into owner field and verify page autocomplete fires.
  ownerInput.value = "Jane";
  ownerInput.fire("input");
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(searches, ["Jane"]);
  const rows = dialog.find("plexus-form-suggest-row");
  assert.deepEqual(rows.map((r) => r.textContent), ["Jane Doe", "Janet Jackson"]);
  rows[0].fire("mousedown");
  assert.equal(ownerInput.value, "Jane Doe");

  dueInput.value = "2026-12-14";
  const saveBtn = dialog.find((n) => n.tag === "button" && n.textContent === "Save")[0];
  saveBtn.fire("click");
  const res = await pending;

  assert.equal(res.uid, "c00000001");
  assert.equal(res.owner, "Jane Doe");
  assert.equal(res.due.title, "December 14th, 2026");
  const after = graph.pullBlock("c00000001");
  assert.deepEqual(after.children.map((c) => c.string), [
    "Owner:: [[Jane Doe]]",
    "Due:: [[December 14th, 2026]]",
  ]);
  assert.deepEqual(emitted, [{ uid: "c00000001", kind: "pin" }]);
  assert.equal(toasts.at(-1), "Pin updated");

  // Re-running updates existing attributes in place without creating duplicates.
  const second = await actions.pinOwnerDue("c00000001", { owner: "Bob Smith", due: "2026-12-20" });
  assert.equal(second.owner, "Bob Smith");
  const after2 = graph.pullBlock("c00000001");
  assert.equal(after2.children.length, 2);
  assert.deepEqual(after2.children.map((c) => c.string), [
    "Owner:: [[Bob Smith]]",
    "Due:: [[December 20th, 2026]]",
  ]);
  actions.dispose();
});

// ---- B10: Region comment count mapping, host API, command, and badges ----

test("B10 mapCommentCounts, commentBadgeText, and selectedRegionForComment", () => {
  assert.match(REGION_COMMENTS_QUERY, /\[\[roam\/comments\]\]/);
  const counts = mapCommentCounts([
    ["reg1", "thr1", "rep1"],
    ["reg1", "thr1", "rep2"],
    ["reg1", "thr1", "rep2"], // duplicate reply ignored
    ["reg2", "thr2", "rep3"],
    ["reg2", "thr3", "rep4"],
    ["reg2", "thr3", "rep5"],
    ["bad"],
  ]);
  assert.deepEqual(counts.get("reg1"), { count: 2, threadUids: ["thr1"] });
  assert.deepEqual(counts.get("reg2"), { count: 3, threadUids: ["thr2", "thr3"] });
  assert.equal(counts.has("bad"), false);

  assert.equal(commentBadgeText(0), "");
  assert.equal(commentBadgeText(1), "1 comment");
  assert.equal(commentBadgeText(2), "2 comments");

  const regions = [
    { uid: "rArea", region: { kind: "area", ids: ["a", "b"], supported: true } },
    { uid: "rExact", region: { kind: "area", ids: ["a"], supported: true } },
    { uid: "rFrame", region: { kind: "frame", frameId: "f1", supported: true } },
  ];
  assert.equal(selectedRegionForComment([{ id: "a", isDeleted: false }], { regions }).uid, "rExact");
  assert.equal(selectedRegionForComment([{ id: "b", isDeleted: false }], { regions }).uid, "rArea");
  assert.equal(selectedRegionForComment([{ id: "f1", isDeleted: false }], { regions }).uid, "rFrame");
  assert.equal(selectedRegionForComment([{ id: "other", isDeleted: false }], { regions }), null);
});

test("B10 createRoamHost comment helpers: addBlockComment, commentCountsOf, openBlockComments", async () => {
  const added = [];
  const queries = [];
  const sidebarWins = [];
  const api = {
    graph: { name: "g", isEncrypted: false },
    util: { generateUID: () => "u00000001" },
    data: {
      pull: () => null,
      q: (query, input) => {
        queries.push({ query, input });
        return [["reg1", "thr1", "rep1"], ["reg1", "thr1", "rep2"], ["reg2", "thr2", "rep3"], ["reg2", "thr3", "rep4"]];
      },
      block: {
        addComment: async (args) => { added.push(args); return { uids: ["rep9"], parentUid: "thr9" }; },
      },
    },
    ui: {
      rightSidebar: {
        addWindow: async (args) => { sidebarWins.push(args); },
      },
    },
  };
  const host = createRoamHost({ api });

  const out = await host.addBlockComment("reg1", "Needs review", { openComment: true });
  assert.deepEqual(out, { uids: ["rep9"], parentUid: "thr9" });
  assert.deepEqual(added, [{ "block-uid": "reg1", "reply-string": "Needs review", "open-comment": true }]);

  // Empty list runs zero queries.
  assert.equal(host.commentCountsOf([]).size, 0);
  assert.equal(queries.length, 0);

  // Non-empty list runs one batched query.
  const map = host.commentCountsOf(["reg1", "reg2", "reg1"]);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].input, ["reg1", "reg2"]);
  assert.equal(map.get("reg1").count, 2);
  assert.equal(map.get("reg2").count, 2);

  // Opening comments: single thread opens the thread block; multiple threads open mentions of the region.
  await host.openBlockComments("reg1", map.get("reg1"));
  await host.openBlockComments("reg2", map.get("reg2"));
  assert.deepEqual(sidebarWins, [
    { window: { type: "block", "block-uid": "thr1" } },
    { window: { type: "mentions", "block-uid": "reg2" } },
  ]);
});

test("B10 actions.commentOnRegion: form with one text field calls addComment with open-comment: true", async () => {
  const doc = fakeDoc();
  const rectEl = { id: "r1", type: "rectangle", isDeleted: false };
  const regionStr = serializeRegion({ kind: "area", drawingUid: "draw00001", ids: ["r1"], pad: 10, caption: "Valve" });
  const app = {
    state: { selectedElementIds: { r1: true } },
    getSceneElements: () => [rectEl],
    getSceneElementsIncludingDeleted: () => [rectEl],
  };
  const added = [];
  const emitted = [];
  const toasts = [];
  const host = {
    regionsOf: () => [{ uid: "reg000001", string: regionStr, region: { kind: "area", drawingUid: "draw00001", ids: ["r1"], supported: true } }],
    addBlockComment: async (uid, text, opts) => { added.push({ uid, text, opts }); return { uids: ["rep1"], parentUid: "thr1" }; },
  };
  const actions = createActions({
    host,
    native: { activeEditor: () => ({ app, drawingUid: "draw00001" }), selectedElementIds },
    cache: {},
    cold: {},
    toaster: { show: (m) => toasts.push(m) },
    spotlight: () => () => {},
    getSettings: () => ({}),
    doc,
    emit: (d) => emitted.push(d),
  });

  const pending = actions.commentOnRegion();
  await flush();

  const dialog = doc.body.find("plexus-form-prompt")[0];
  assert.ok(dialog, "comment form opened");
  const inputs = dialog.find((n) => n.tag === "input");
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].type, "text");
  inputs[0].value = "Check gasket seal";
  const submitBtn = dialog.find((n) => n.tag === "button" && n.textContent === "Comment")[0];
  submitBtn.fire("click");

  const result = await pending;
  assert.deepEqual(result, { uids: ["rep1"], parentUid: "thr1" });
  assert.deepEqual(added, [{ uid: "reg000001", text: "Check gasket seal", opts: { openComment: true } }]);
  assert.deepEqual(emitted, [{ uid: "reg000001", kind: "region" }]);
  assert.equal(toasts.at(-1), "Comment added");
  actions.dispose();
});

test("B10 regions-layer: comment count badge opens comments in sidebar; chip right-click triggers Comment on region", () => {
  const doc = fakeDoc();
  const frames = [];
  const raf = (cb) => { frames.push(cb); return frames.length; };
  const flushFrames = () => { while (frames.length) frames.shift()(); };

  const rectA = { id: "a", type: "rectangle", x: 100, y: 100, width: 50, height: 40, angle: 0, version: 1, isDeleted: false };
  const rectB = { id: "b", type: "rectangle", x: 300, y: 300, width: 50, height: 40, angle: 0, version: 1, isDeleted: false };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 },
    getSceneElementsIncludingDeleted: () => [rectA, rectB],
  };
  let subCb = null;
  const native = { viewportRectOf, subscribeViewport: (_a, cb) => { subCb = cb; return () => { subCb = null; }; } };
  let countQueries = 0;
  const host = {
    regionsOf: () => [
      { uid: "R1", string: "s1", region: { kind: "area", ids: ["a"], pad: 0, caption: "First" } },
      { uid: "R2", string: "s2", region: { kind: "area", ids: ["b"], pad: 0, caption: "Second" } },
    ],
    labelSource: () => null,
    commentCountsOf: () => {
      countQueries += 1;
      return new Map([["R1", { count: 2, threadUids: ["T1"] }]]);
    },
  };
  const selected = [];
  const openedComments = [];
  const commentedRegions = [];
  const clock = { t: 1000 };

  const layer = createRegionsLayer({
    doc,
    app,
    containerEl: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }) },
    host,
    drawingUid: "DRAW",
    native,
    raf,
    caf() {},
    now: () => clock.t,
    onSelect: (u) => selected.push(u),
    onOpenComments: (u, info) => openedComments.push([u, info]),
    onCommentRegion: (u) => commentedRegions.push(u),
  });

  layer.show();
  assert.equal(countQueries, 1);

  const chips = doc.body.find("plexus-region-chip");
  assert.equal(chips.length, 2);
  const badge1 = chips[0].find("plexus-region-comment-badge")[0];
  const badge2 = chips[1].find("plexus-region-comment-badge")[0];
  assert.ok(badge1, "R1 has a comment badge");
  assert.equal(badge1.textContent, "2 comments");
  assert.equal(badge2, undefined, "R2 has no badge when count is 0");

  // Clicking badge opens comments in sidebar without selecting the region.
  badge1.fire("click");
  assert.deepEqual(openedComments, [["R1", { count: 2, threadUids: ["T1"] }]]);
  assert.deepEqual(selected, []);

  // Panning does not re-query comment counts.
  app.state.scrollX = -20;
  subCb();
  flushFrames();
  assert.equal(countQueries, 1);

  // Chip right-click opens menu with "Comment on region…" and runs callback.
  const ctxEv = chips[1].fire("contextmenu", { clientX: 120, clientY: 80 });
  assert.equal(ctxEv.defaultPrevented, true);
  const menu = doc.body.find("plexus-region-chip-menu")[0];
  assert.ok(menu, "chip context menu opened");
  const commentItem = menu.find((n) => n.tag === "button" && n.textContent === "Comment on region…")[0];
  assert.ok(commentItem);
  commentItem.fire("click");
  assert.deepEqual(commentedRegions, ["R2"]);
  assert.equal(doc.body.find("plexus-region-chip-menu").length, 0);

  layer.dispose();
});

test("B10 region-gallery: shows comment count badge on tiles, clicks open comments, updates counts lazily without reloading crops", async () => {
  const doc = fakeDoc();
  const top = fakeNode("div");
  top._top = true;
  const btn = fakeNode("button");
  top.append(btn);

  const reg1 = serializeRegion({ kind: "area", drawingUid: "drw000001", ids: ["a"], pad: 10, caption: "A" });
  const reg2 = serializeRegion({ kind: "area", drawingUid: "drw000001", ids: ["b"], pad: 10, caption: "B" });
  const rows = [
    { uid: "reg000001", string: reg1, containerUid: "c1" },
    { uid: "reg000002", string: reg2, containerUid: "c1" },
  ];
  let currentCounts = new Map([["reg000001", { count: 2, threadUids: ["T1"] }]]);
  let nowMs = 0;
  const opened = [];
  const openedComments = [];
  const crops = [];
  const timers = [];
  const listeners = [];

  const host = {
    blockUidFromNode: () => "gal000001",
    pullBlock: (uid) => (uid === "gal000001" ? { uid, string: "{{[[plexus-gallery]]: #finding}}" } : (rows.find((r) => r.uid === uid) ?? null)),
    blockInfo: () => ({ pageTitle: "Plant 4" }),
    commentCountsOf: () => currentCounts,
  };
  const data = createGalleryData({
    host,
    api: {
      data: {
        pull: () => ({ ":block/uid": "reg000001", ":block/string": "#finding" }),
        q: () => [],
      },
    },
  });
  const scanData = {
    scan: () => {
      const s = data.scan();
      return { ...s, rows: () => rows, refsOf: () => new Set(["finding"]), attrsOf: () => [], pageOf: () => "pg", timeOf: () => 0, herePage: async () => "pg" };
    },
  };

  const renderer = createRegionGalleryRenderer({
    host,
    doc,
    data: scanData,
    cropOf: async (uid) => { crops.push(uid); return { label: `label ${uid}`, url: `blob:${uid}`, w: 10, h: 10 }; },
    onOpen: (uid) => opened.push(uid),
    onOpenComments: (uid, info) => openedComments.push([uid, info]),
    subscribeChange: (fn) => { listeners.push(fn); return () => {}; },
    refreshMs: 10000,
    now: () => nowMs,
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimer() {},
  });

  renderer.claim(btn);
  await flush();

  const root = top.children[1];
  const tiles = root.find("plexus-gallery-tile");
  assert.equal(tiles.length, 2);
  assert.equal(crops.length, 2);

  const tile1 = tiles.find((t) => t.attrs["data-uid"] === "reg000001");
  const tile2 = tiles.find((t) => t.attrs["data-uid"] === "reg000002");
  const badge1 = tile1.find("plexus-gallery-comments")[0];
  const badge2 = tile2.find("plexus-gallery-comments")[0];
  assert.ok(badge1, "tile 1 has comment badge");
  assert.equal(badge1.textContent, "2 comments");
  assert.equal(badge2, undefined, "tile 2 has no badge");

  // Clicking badge opens comments in sidebar without opening the drawing.
  badge1.fire("click");
  assert.deepEqual(openedComments, [["reg000001", { count: 2, threadUids: ["T1"] }]]);
  assert.deepEqual(opened, []);

  // Change event inside refreshMs window does not poll faster; after refreshMs it updates the badge in place without reloading crops.
  currentCounts = new Map([
    ["reg000001", { count: 3, threadUids: ["T1"] }],
    ["reg000002", { count: 1, threadUids: ["T2"] }],
  ]);
  nowMs = 5000;
  listeners[0]({ kind: "region", uid: "reg000001" });
  await flush();
  assert.equal(badge1.textContent, "2 comments", "throttled inside refreshMs");

  nowMs = 10000;
  timers.at(-1).fn();
  await flush();
  assert.equal(tile1.find("plexus-gallery-comments")[0].textContent, "3 comments");
  assert.equal(tile2.find("plexus-gallery-comments")[0].textContent, "1 comment");
  assert.equal(crops.length, 2, "crops were not reloaded for comment count update");

  renderer.dispose();
});

test("B8 & B10 wiring: commands, icons, canvas menu and block menu are registered", () => {
  const extSource = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
  const start = extSource.indexOf("const coreCommands = [");
  const block = extSource.slice(start, extSource.indexOf("const packEnv = createPackEnv(", start));

  const pinRow = block.split("\n").find((line) => line.includes('id: "pinOwnerDue"'));
  assert.ok(pinRow, "pinOwnerDue in coreCommands");
  assert.match(pinRow, /group: "Cards"/);
  assert.match(pinRow, /label: "Pin owner and due/);
  assert.match(pinRow, /interactive: true/);

  const regRow = block.split("\n").find((line) => line.includes('id: "commentRegion"'));
  assert.ok(regRow, "commentRegion in coreCommands");
  assert.match(regRow, /group: "Regions"/);
  assert.match(regRow, /label: "Comment on region/);
  assert.match(regRow, /interactive: true/);

  assert.ok(COMMAND_ICONS.pinOwnerDue, "icon for pinOwnerDue");
  assert.ok(COMMAND_ICONS.commentRegion, "icon for commentRegion");

  const pinEl = { id: "p", type: "text", isDeleted: false, customData: { plexus: { comment: "c00000001" } } };
  const called = [];
  const items = plexusCanvasItems({
    app: { state: { selectedElementIds: { p: true } }, getSceneElements: () => [pinEl], getSceneElementsIncludingDeleted: () => [pinEl] },
    native: { selectedElementIds },
    actions: {
      pinOwnerDue: (u) => called.push(["pin", u]),
      selectedRegionUid: () => "reg000001",
      commentOnRegion: () => called.push(["region"]),
    },
    openSettings() {},
    drawingUid: "draw00001",
    mac: false,
  });
  const pinItem = items.find((i) => i.id === "pin-owner-due");
  const regItem = items.find((i) => i.id === "comment-region");
  assert.equal(pinItem.enabled, true);
  assert.equal(regItem.enabled, true);
  pinItem.run();
  regItem.run();
  assert.deepEqual(called, [["pin", "c00000001"], ["region"]]);

  const registered = new Map();
  const dispose = installRoamMenus({
    api: {
      data: { pull: () => null },
      ui: {
        blockRefContextMenu: { addCommand() {}, removeCommand() {} },
        blockContextMenu: { addCommand(c) { registered.set(c.label, c); }, removeCommand(c) { registered.delete(c.label); } },
        pageContextMenu: { addCommand() {}, removeCommand() {} },
      },
    },
    actions: { commentOnRegion: (u) => called.push(["block-comment", u]) },
    regionref: {},
    setRefOverride() {},
    openSettings() {},
  });
  assert.ok(registered.has("Plexus: Comment on region…"));
  registered.get("Plexus: Comment on region…").callback({ "block-uid": "reg000009" });
  assert.deepEqual(called.at(-1), ["block-comment", "reg000009"]);
  dispose();
});
