import assert from "node:assert/strict";
import test from "node:test";

import { installHotkeyGuard } from "../src/view/hotkeys.js";
import { installBackKey } from "../src/view/toolbar.js";
import { installEmbedF2 } from "../src/view/embeds.js";
import { openShortcutsDialog } from "../src/view/shortcuts-dialog.js";
import * as shortcutsPack from "../src/packs/shortcuts.js";
import { parseCustomKeys } from "../src/model/keymap.js";

function target() {
  const listeners = [];
  return {
    listeners,
    addEventListener: (t, f, c) => listeners.push([t, f, c]),
    removeEventListener: (t, f, c) => { const i = listeners.findIndex((l) => l[0] === t && l[1] === f); if (i >= 0) listeners.splice(i, 1); },
    fire(type, e) { for (const [t, f] of [...listeners]) if (t === type) f(e); },
  };
}
function key(extra = {}) {
  const e = { key: "", code: "", altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false, prevented: false, ...extra };
  e.preventDefault = () => { e.prevented = true; };
  e.stopPropagation = () => {};
  e.stopImmediatePropagation = () => {};
  return e;
}

test("the drawing hotkeys follow an override live, and a turned-off key does nothing", () => {
  const el = target();
  const ran = [];
  let overrides = {};
  const off = installHotkeyGuard({ containerEl: el, run: (id) => ran.push(id), getOverrides: () => overrides });
  el.fire("keydown", key({ altKey: true, shiftKey: true, code: "KeyR", key: "R", target: el }));
  assert.deepEqual(ran, ["region"]);
  overrides = parseCustomKeys({ region: "alt-shift-y", note: "" });
  el.fire("keydown", key({ altKey: true, shiftKey: true, code: "KeyR", key: "R", target: el }));
  el.fire("keydown", key({ altKey: true, shiftKey: true, code: "KeyN", key: "N", target: el }));
  assert.deepEqual(ran, ["region"], "old key and turned-off key do nothing");
  el.fire("keydown", key({ altKey: true, shiftKey: true, code: "KeyY", key: "Y", target: el }));
  assert.deepEqual(ran, ["region", "region"]);
  off();
  assert.equal(el.listeners.length, 0);
});

test("Back and Edit embed read their overrides", () => {
  const el = target();
  let overrides = {};
  let backs = 0;
  const app = { state: {}, scene: { getSelectedElements: () => [] } };
  const offBack = installBackKey({ containerEl: el, app, canBack: () => true, onBack: () => { backs++; }, getOverrides: () => overrides });
  overrides = parseCustomKeys({ back: "" });
  el.fire("keydown", key({ altKey: true, key: "ArrowLeft", code: "ArrowLeft", target: el }));
  assert.equal(backs, 0);
  offBack();
  let edits = 0;
  overrides = parseCustomKeys({ "edit-embed": "alt-shift-f2" });
  const offF2 = installEmbedF2({ containerEl: el, app, canEdit: () => true, onEdit: () => { edits++; return true; }, getOverrides: () => overrides });
  el.fire("keydown", key({ key: "F2", code: "F2", target: el }));
  assert.equal(edits, 0, "plain F2 is no longer the key");
  offF2();
  assert.equal(el.listeners.length, 0);
});

function node(tag) {
  const n = {
    tag, children: [], listeners: {}, attrs: {}, className: "", style: {}, value: "", parent: null, disabled: false, textContent: "",
    append(...c) { for (const x of c) { if (typeof x === "object") x.parent = this; this.children.push(x); } },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t, e = {}) { const ev = key(e); for (const f of [...(this.listeners[t] || [])]) f(ev); return ev; },
    setAttribute(k, v) { this.attrs[k] = v; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
    focus() {},
  };
  return n;
}
const flat = (n) => [n, ...(n.children || []).flatMap((c) => (typeof c === "object" ? flat(c) : []))];

function openDialog(stored = {}) {
  const body = node("body");
  const doc = { body, createElement: (tag) => { const n = node(tag); if (tag === "dialog") { n.showModal = () => {}; n.close = () => {}; } return n; } };
  const saves = [];
  const handle = openShortcutsDialog({
    doc, mac: false,
    commands: [{ id: "pack.shapes.star", label: "Star", group: "Shapes" }],
    getOverrides: () => stored,
    onSave: (_map, serialized) => { saves.push(serialized); },
  });
  const dlg = body.children[0];
  const row = (id) => flat(dlg).find((n) => n.attrs["data-key-id"] === id);
  const btn = (id, action) => flat(row(id)).find((n) => n.attrs["data-action"] === action);
  const kbd = (id) => flat(row(id)).find((n) => n.tag === "kbd")?.textContent;
  const any = (action) => flat(dlg).find((n) => n.attrs["data-action"] === action);
  return { doc, dlg, handle, saves, row, btn, kbd, any, last: () => JSON.parse(saves.at(-1)) };
}

test("the dialog lists keys by scope with change, turn off and reset", () => {
  const d = openDialog();
  const heads = flat(d.dlg).filter((n) => n.className === "plexus-sc-sechead").map((n) => n.textContent);
  assert.deepEqual(heads, ["Anywhere in Roam", "Open drawing", "Mind map"]);
  assert.equal(d.kbd("region"), "Shift+Alt+R");
  assert.equal(d.kbd("pack.shapes.star"), "None");
  d.btn("region", "change").fire("click");
  d.dlg.fire("keydown", { key: "Shift", code: "ShiftLeft", shiftKey: true });
  assert.ok(d.row("region").className.includes("recording"), "a bare modifier keeps recording");
  d.dlg.fire("keydown", { key: "Y", code: "KeyY", altKey: true, shiftKey: true });
  assert.deepEqual(d.last(), { region: "alt-shift-y" });
  assert.equal(d.kbd("region"), "Shift+Alt+Y");
  d.btn("region", "change").fire("click");
  d.dlg.fire("keydown", { key: "Escape", code: "Escape" });
  assert.equal(d.saves.length, 1, "Escape cancels");
  d.btn("region", "change").fire("click");
  d.dlg.fire("keydown", { key: "Backspace", code: "Backspace" });
  assert.deepEqual(d.last(), { region: "" }, "Backspace clears");
  assert.equal(d.kbd("region"), "Off");
  d.btn("region", "reset").fire("click");
  assert.deepEqual(d.last(), {});
  d.btn("snip", "disable").fire("click");
  assert.deepEqual(d.last(), { snip: "" });
  d.any("reset-all").fire("click");
  assert.deepEqual(d.last(), {});
  d.handle.close();
  assert.equal(d.doc.body.children.length, 0);
});

test("a conflicting key warns and Use anyway takes it from the other key", () => {
  const d = openDialog();
  d.btn("region", "change").fire("click");
  d.dlg.fire("keydown", { key: "S", code: "KeyS", altKey: true, shiftKey: true });
  const alert = flat(d.row("region")).find((n) => n.className === "plexus-sc-conflict");
  assert.ok(alert, "conflict box shows");
  assert.match(flat(alert).find((n) => n.attrs["data-action"] === "use-anyway").textContent, /removes it from Snip part of drawing/);
  assert.equal(d.saves.length, 0);
  flat(alert).find((n) => n.attrs["data-action"] === "use-anyway").fire("click");
  assert.deepEqual(d.last(), { region: "alt-shift-s", snip: "" });
  d.btn("fill", "change").fire("click");
  d.dlg.fire("keydown", { key: "r", code: "KeyR" });
  const host = flat(d.row("fill")).find((n) => n.className === "plexus-sc-conflict-msg");
  assert.match(host.textContent, /Excalidraw Rectangle tool/);
  flat(d.row("fill")).find((n) => n.attrs["data-action"] === "cancel-conflict").fire("click");
  assert.equal(d.saves.length, 1);
  d.handle.close();
});

test("the shortcuts pack runs a command given a key and removes its listener on unload", async () => {
  const doc = target();
  doc.body = {};
  doc.documentElement = {};
  doc.querySelector = () => null;
  let custom = "{}";
  const ran = [];
  const settingCbs = new Set();
  const env = {
    doc,
    settings: () => ({ customKeys: custom }),
    editor: () => null,
    commands: () => [{ id: "pack.browser.drawings", label: "Browse drawings", run: () => ran.push("drawings") }],
    listen: (t, type, fn, opts) => { t.addEventListener(type, fn, opts); return () => t.removeEventListener(type, fn, opts); },
    onSettingChange: (cb) => { settingCbs.add(cb); return () => settingCbs.delete(cb); },
  };
  const dispose = shortcutsPack.setup(env);
  doc.fire("keydown", key({ altKey: true, shiftKey: true, code: "KeyK", key: "K", target: doc.body }));
  assert.deepEqual(ran, []);
  custom = JSON.stringify({ "pack.browser.drawings": "alt-shift-k" });
  doc.fire("keydown", key({ altKey: true, shiftKey: true, code: "KeyK", key: "K", target: doc.body }));
  await Promise.resolve();
  assert.deepEqual(ran, ["drawings"]);
  dispose();
  assert.equal(doc.listeners.length, 0);
  assert.equal(settingCbs.size, 0);
  assert.ok(shortcutsPack.commands(env).some((c) => c.label === "Keyboard shortcuts…"));
});

test("toolbar tooltips read the user's key and follow a change on refresh", async () => {
  const { createEditorToolbar } = await import("../src/view/toolbar.js");
  const { makeToolbarWorld } = await import("./helpers-toolbar.js");
  const w = makeToolbarWorld();
  let custom = JSON.stringify({ region: "alt-shift-y", fill: "" });
  const bar = createEditorToolbar({
    doc: w.doc, onAreaRegion() {}, onImageRegion() {}, runCommand() {}, hasCommand: () => true,
    settings: () => ({ customKeys: custom }),
  });
  bar.show(w.outer);
  assert.equal(w.button("region").attrs["aria-label"], "Region (Shift+Option+Y)");
  assert.equal(w.button("fill").attrs["aria-label"], "Fill");
  custom = "{}";
  bar.refresh();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(w.button("region").attrs["aria-label"], "Region (Shift+Option+R)");
  assert.equal(w.button("fill").attrs["aria-label"], "Fill (G)");
  bar.dispose();
});

test("Change keeps focus inside the dialog so the next key is recorded", () => {
  const focused = [];
  const body = node("body");
  const doc = { body, createElement: (tag) => { const n = node(tag); n.focus = () => focused.push(n); if (tag === "dialog") { n.showModal = () => {}; n.close = () => {}; } return n; } };
  openShortcutsDialog({ doc, mac: false, commands: [], getOverrides: () => ({}), onSave: () => {} });
  const dlg = body.children[0];
  dlg.querySelector = (sel) => (sel === ".plexus-sc-recording" ? flat(dlg).find((n) => n.className === "plexus-sc-recording") ?? null : null);
  const row = () => flat(dlg).find((n) => n.attrs["data-key-id"] === "region");
  focused.length = 0;
  flat(row()).find((n) => n.attrs["data-action"] === "change").fire("click");
  const prompt = flat(row()).find((n) => n.className === "plexus-sc-recording");
  assert.ok(prompt, "the row shows the recording prompt");
  assert.equal(prompt.attrs.tabindex, "-1");
  assert.ok(focused.includes(prompt), "focus moves to the recording prompt, inside the dialog");
});
