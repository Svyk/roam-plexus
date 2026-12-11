import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { BUILTIN_SCHEMES, accentSlots, findScheme, nextAccentPatches, schemeSlots } from "../src/model/scheme-tools.js";
import * as style from "../src/packs/style.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 60), ...extra });
const roam = findScheme([], "roam");
const [ink, blue, green] = schemeSlots(roam, false);
const accents = accentSlots(roam, false);

test("accentSlots drops the base ink of a long scheme and keeps a short one whole", () => {
  assert.equal(accents[0], blue);
  assert.equal(accents.length, schemeSlots(roam, false).length - 1);
  assert.deepEqual(accentSlots({ light: ["#111111", "#222222"] }, false), ["#111111", "#222222"]);
  assert.deepEqual(accentSlots(null), []);
});

test("nextAccentPatches moves each accent colour to the next one, wrapping, and leaves the ink and others alone", () => {
  const els = [
    el("a", "rectangle", { strokeColor: blue, backgroundColor: green }),
    el("b", "rectangle", { strokeColor: accents.at(-1) }),
    el("c", "rectangle", { strokeColor: ink }),
    el("d", "rectangle", { strokeColor: "#123456" }),
    el("e", "rectangle", { strokeColor: blue, locked: true }),
    el("f", "image", { strokeColor: blue }),
  ];
  const before = JSON.stringify(els);
  const patches = nextAccentPatches(els, roam);
  assert.equal(JSON.stringify(els), before);
  assert.equal(patches.get("a").strokeColor, green);
  assert.equal(patches.get("a").backgroundColor, accents[2]);
  assert.equal(patches.get("b").strokeColor, accents[0]);
  assert.deepEqual([...patches.keys()].sort(), ["a", "b"]);
});

test("nextAccentPatches recognises the dark list and keeps text readable on its container", () => {
  const dark = accentSlots(roam, true);
  const els = [el("box", "rectangle", { backgroundColor: "#ffffff" }), el("t", "text", { strokeColor: accents[0], containerId: "box" })];
  const patches = nextAccentPatches(els, roam, { all: els });
  assert.ok(patches.get("t").strokeColor);
  const onDark = nextAccentPatches([el("x", "rectangle", { strokeColor: dark[0] })], roam);
  assert.equal(onDark.get("x").strokeColor, dark[1]);
  assert.equal(nextAccentPatches([], roam).size, 0);
  assert.equal(nextAccentPatches([el("x", "rectangle", { strokeColor: blue })], null).size, 0);
});

function setup({ selection = [], scene = selection, editor = true } = {}) {
  const toasts = [];
  const writes = [];
  const env = {
    need: () => (editor ? { app: { state: { viewBackgroundColor: "#ffffff" } }, drawingUid: "uid000001" } : null),
    selected: () => selection,
    live: () => scene,
    toast: (m) => toasts.push(m),
    apply: (_ed, label, next) => { writes.push({ label, out: next(scene) }); return true; },
    form: async () => null, pick: async () => null, newId: () => "n1", measure: () => 1, center: () => ({ x: 0, y: 0 }),
  };
  const rows = Object.fromEntries(style.commands(env, { storage: { getItem: () => null, setItem() {} } }).map((r) => [r.id, r]));
  return { rows, toasts, writes };
}

test("Next accent: row shape, one write, and a toast when nothing uses an accent", async () => {
  const { rows } = setup();
  assert.equal(rows["next-accent"].label, "Next accent");
  assert.deepEqual(rows["next-accent"].when, { min: 1 });
  assert.ok(rows["next-accent"].hint.length <= 60);
  const hit = setup({ selection: [el("a", "rectangle", { strokeColor: blue })] });
  await hit.rows["next-accent"].run({});
  assert.equal(hit.writes.length, 1);
  assert.equal(hit.writes[0].label, "Next accent");
  assert.equal(hit.writes[0].out[0].strokeColor, green);
  const miss = setup({ selection: [el("a", "rectangle", { strokeColor: "#123456" })] });
  await miss.rows["next-accent"].run({});
  assert.deepEqual(miss.writes, []);
  assert.equal(miss.toasts.length, 1);
  const none = setup({ selection: [] });
  await none.rows["next-accent"].run({});
  assert.deepEqual(none.toasts, ["Select something to recolour"]);
  const closed = setup({ editor: false });
  await closed.rows["next-accent"].run({});
  assert.deepEqual(closed.toasts, []);
});

test("the built-in schemes all have accents to cycle", () => {
  for (const s of BUILTIN_SCHEMES) assert.ok(accentSlots(s, false).length >= 2, s.id);
});
