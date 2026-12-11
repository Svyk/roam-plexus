import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_KEYS, applyHotkeysToCommands, applyKeyOverride, buildKeymapEntries, extraCommandBindings, findConflicts,
  formatKeySpec, matchesSpec, normalizeSpec, parseCustomKeys, resetAllOverrides, resetKeyOverride, resolveKey,
  serializeCustomKeys, specFromEvent,
} from "../src/model/keymap.js";
import { HOTKEYS, hotkeyFor } from "../src/settings.js";
import { plexusCanvasItems } from "../src/view/context-menus.js";

const ev = (o = {}) => ({ key: "", code: "", altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...o });

// The key tests each handler used before 0.45, copied from the old code.
const OLD = {
  altShift: (code) => (e) => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === code,
  fill: (e) => e.key === "g" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey,
  find: (e) => (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "f" || e.key === "F"),
  wrap: (e) => !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && (e.key === "w" || e.key === "W"),
  // The old Alt+W also took a typed "w" on another physical key; every Alt key now follows the physical key, like the rest.
  autoresize: (e) => !e.ctrlKey && !e.metaKey && !e.shiftKey && e.altKey && e.code === "KeyW",
  back: (e) => e.key === "ArrowLeft" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey,
  editEmbed: (e) => e.key === "F2" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey,
};

const LETTER_CODES = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const MODS = [];
for (const altKey of [false, true]) for (const shiftKey of [false, true]) for (const ctrlKey of [false, true]) for (const metaKey of [false, true]) MODS.push({ altKey, shiftKey, ctrlKey, metaKey });
const EVENTS = [];
for (const m of MODS) {
  for (const L of LETTER_CODES) {
    EVENTS.push(ev({ ...m, code: `Key${L}`, key: m.shiftKey ? L : L.toLowerCase() }));
    // Alt on a Mac types a symbol; a Dvorak layout types another letter on the same physical key.
    EVENTS.push(ev({ ...m, code: `Key${L}`, key: "®" }));
    EVENTS.push(ev({ ...m, code: "KeyJ", key: m.shiftKey ? L : L.toLowerCase() }));
  }
  for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", "Tab", "Backspace", "F2"]) EVENTS.push(ev({ ...m, key: k, code: k }));
  for (const d of "0123456789") EVENTS.push(ev({ ...m, key: d, code: `Digit${d}` }));
}

test("every default key matches exactly the events the old handlers took", () => {
  const cases = [
    ...HOTKEYS.map((h) => [h.id, OLD.altShift(`Key${h.spec.slice(-1).toUpperCase()}`)]),
    ["browse", OLD.altShift("KeyB")], ["snip", OLD.altShift("KeyS")], ["pick", OLD.altShift("KeyD")], ["mm-hull", OLD.altShift("KeyB")],
    ["fill", OLD.fill], ["find", OLD.find], ["wrap", OLD.wrap], ["autoresize", OLD.autoresize], ["back", OLD.back], ["edit-embed", OLD.editEmbed],
  ];
  for (const [id, old] of cases) {
    const spec = resolveKey(id, {});
    for (const e of EVENTS) assert.equal(matchesSpec(e, spec), !!old(e), `${id} ${JSON.stringify(e)}`);
  }
});

test("the mind map defaults match the old node keys", () => {
  const plainAlt = (e) => e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey;
  const old = {
    "mm-child": (e) => !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === "Tab",
    "mm-sibling": (e) => !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === "Enter",
    "mm-parent": (e) => e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === "Tab",
    "mm-sibling-before": (e) => e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === "Enter",
    "mm-edit": (e) => !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === "F2",
    "mm-task": (e) => plainAlt(e) && e.key === "Enter",
    "mm-delete-branch": (e) => plainAlt(e) && e.key === "Backspace",
    "mm-nav-left": (e) => plainAlt(e) && e.key === "ArrowLeft",
    "mm-reorder-up": (e) => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowUp",
    "mm-fold-2": (e) => plainAlt(e) && e.code === "Digit2",
    "mm-zoom": (e) => plainAlt(e) && e.code === "KeyZ",
    "mm-paste": (e) => plainAlt(e) && e.code === "KeyV",
    "mm-child-follow": (e) => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === "Enter",
    "mm-sibling-follow": (e) => (e.metaKey || e.ctrlKey) && !e.altKey && e.shiftKey && e.key === "Enter",
    "mm-center-up": (e) => (e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.key === "ArrowUp",
  };
  for (const [id, fn] of Object.entries(old)) {
    const spec = resolveKey(id, null);
    for (const e of EVENTS) assert.equal(matchesSpec(e, spec), !!fn(e), `${id} ${JSON.stringify(e)}`);
  }
});

test("the built-in Alt+Shift hotkeys keep their specs and wording", () => {
  for (const h of HOTKEYS) {
    assert.equal(resolveKey(h.id, {}), h.spec);
    assert.equal(hotkeyFor(h.id, { mac: false }), formatKeySpec(h.spec));
  }
  assert.equal(hotkeyFor("region", { mac: true }), "Shift+Option+R");
  assert.equal(hotkeyFor("region", { mac: false }), "Shift+Alt+R");
  assert.equal(new Set(DEFAULT_KEYS.map((k) => k.id)).size, DEFAULT_KEYS.length, "ids are unique");
});

test("an override applies, a turned-off key matches nothing, and reset restores the default", () => {
  const ov = parseCustomKeys(JSON.stringify({ region: "Ctrl+Shift+X", snip: "", "pack.colourtools.fill-tool": "alt-g" }));
  assert.equal(resolveKey("region", ov), "ctrl-shift-x");
  assert.equal(resolveKey("snip", ov), "");
  assert.equal(resolveKey("fill", ov), "alt-g", "a command id is accepted for a built-in key");
  assert.ok(matchesSpec(ev({ ctrlKey: true, shiftKey: true, code: "KeyX", key: "X" }), resolveKey("region", ov)));
  assert.ok(!matchesSpec(ev({ altKey: true, shiftKey: true, code: "KeyS" }), resolveKey("snip", ov)));
  assert.equal(hotkeyFor("snip", { overrides: ov }), "");
  assert.equal(hotkeyFor("region", { overrides: ov, mac: true }), "Ctrl+Shift+X");
  const back = resetKeyOverride(ov, "fill");
  assert.equal(resolveKey("fill", back), "g");
  assert.deepEqual(resetAllOverrides(), {});
  assert.equal(serializeCustomKeys({ region: "alt-shift-r", snip: "" }), JSON.stringify({ snip: "" }), "a default value is not stored");
  assert.deepEqual(parseCustomKeys("not json"), {});
});

test("any registry command can get a key, and command rows show the user's key", () => {
  const commands = [
    { id: "region", label: "Create region from selection", hotkey: "Shift+Alt+R" },
    { id: "pack.shapes.star", label: "Star", group: "Shapes" },
  ];
  const ov = parseCustomKeys({ "pack.shapes.star": "alt-shift-y", region: "" });
  assert.deepEqual(extraCommandBindings(commands, ov), [{ id: "pack.shapes.star", command: "pack.shapes.star", spec: "alt-shift-y", scope: "canvas" }]);
  const rows = applyHotkeysToCommands(commands, ov, { mac: false });
  assert.equal(rows[0].hotkey, undefined);
  assert.equal(rows[1].hotkey, "Shift+Alt+Y");
  assert.equal(applyHotkeysToCommands(commands, {}, {}), commands, "no overrides leaves the list alone");
  const entries = buildKeymapEntries(commands, ov);
  const star = entries.find((e) => e.id === "pack.shapes.star");
  assert.equal(star.spec, "alt-shift-y");
  assert.equal(star.defaultSpec, "");
  assert.equal(entries.find((e) => e.id === "region").disabled, true);
});

test("context-menu shortcut text reads the override", () => {
  const items = plexusCanvasItems({ actions: {}, snip: () => {}, noteAt: () => {}, customKeys: JSON.stringify({ snip: "alt-shift-k", note: "" }), mac: false });
  assert.equal(items.find((i) => i.id === "snip").kbd, "Shift+Alt+K");
  assert.equal(items.find((i) => i.id === "note").kbd, "");
  const plain = plexusCanvasItems({ actions: {}, snip: () => {}, mac: true });
  assert.equal(plain.find((i) => i.id === "snip").kbd, "Shift+Option+S");
});

test("conflicts within a scope and against Excalidraw and Roam keys", () => {
  const entries = buildKeymapEntries([], {});
  const same = findConflicts({ id: "region", spec: "alt-shift-s", scope: "canvas", entries });
  assert.deepEqual(same.plexus.map((e) => e.id), ["snip"]);
  assert.equal(findConflicts({ id: "region", spec: "alt-shift-s", scope: "mindmap", entries }).plexus.length, 0, "another scope is no conflict");
  assert.equal(findConflicts({ id: "region", spec: "r", scope: "canvas", entries }).host.kind, "excalidraw");
  assert.equal(findConflicts({ id: "region", spec: "7", scope: "canvas", entries }).host.kind, "excalidraw");
  assert.equal(findConflicts({ id: "region", spec: "meta-z", scope: "canvas", entries }).host.kind, "excalidraw", "Cmd+Z collides with Mod+Z");
  assert.equal(findConflicts({ id: "capture", spec: "mod-u", scope: "palette", entries }).host.kind, "roam");
  assert.equal(findConflicts({ id: "capture", spec: "alt-shift-o", scope: "palette", entries }).host.kind, "roam");
  assert.equal(findConflicts({ id: "region", spec: "alt-shift-y", scope: "canvas", entries }).host, null);
  const next = applyKeyOverride({}, "region", "alt-shift-s", { entries, removeConflicts: true });
  assert.deepEqual(next, { region: "alt-shift-s", snip: "" }, "Use anyway turns the other key off");
});

test("recording ignores bare modifiers and stores the main modifier as mod", () => {
  for (const key of ["Shift", "Control", "Alt", "Meta"]) assert.equal(specFromEvent(ev({ key, code: `${key}Left`, shiftKey: key === "Shift" })), null);
  assert.equal(specFromEvent(ev({ key: "r", code: "KeyR", isComposing: true })), null);
  assert.equal(specFromEvent(ev({ key: "®", code: "KeyR", altKey: true, shiftKey: true })), "alt-shift-r");
  assert.equal(specFromEvent(ev({ key: "k", code: "KeyK", metaKey: true }), { mac: true }), "mod-k");
  assert.equal(specFromEvent(ev({ key: "k", code: "KeyK", ctrlKey: true }), { mac: true }), "ctrl-k");
  assert.equal(specFromEvent(ev({ key: "k", code: "KeyK", ctrlKey: true }), { mac: false }), "mod-k");
  assert.equal(specFromEvent(ev({ key: "ArrowUp", code: "ArrowUp", altKey: true })), "alt-arrowup");
  assert.equal(normalizeSpec("Shift+Alt+R"), "alt-shift-r");
  assert.equal(normalizeSpec("Ctrl+Alt+Shift"), null);
});
