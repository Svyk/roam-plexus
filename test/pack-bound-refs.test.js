import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as lines from "../src/packs/lines.js";
import * as style from "../src/packs/style.js";
import * as text from "../src/packs/text.js";

// Layer 1: the commands' own output must not leave stale references, with no healer in the fake env.

let n = 0;
const shape = (type, x, y, w, h, extra = {}) => ({ ...baseElement(`s${++n}`, type, x, y, w, h), ...extra });
const linear = (type, x, y, points, extra = {}) => ({
  ...baseElement(`l${++n}`, type, x, y, 10, 10), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: type === "arrow" ? "arrow" : null, ...extra,
});

const boundScene = () => {
  const r1 = shape("rectangle", 0, 0, 50, 50);
  const e1 = shape("ellipse", 200, 0, 50, 50);
  const a1 = linear("arrow", 50, 25, [[0, 0], [150, 0]], { startBinding: { elementId: r1.id, focus: 0, gap: 1 }, endBinding: { elementId: e1.id, focus: 0, gap: 1 } });
  r1.boundElements = [{ id: a1.id, type: "arrow" }];
  e1.boundElements = [{ id: a1.id, type: "arrow" }, { id: "keep", type: "text" }];
  return { r1, e1, a1 };
};

function fakeEnv({ scene, selection, form, pick }) {
  const writes = [];
  let counter = 0;
  const env = {
    need: () => ({ app: {}, drawingUid: "uid000001" }),
    selected: () => selection,
    live: () => scene.filter((el) => !el.isDeleted),
    toast: () => {},
    apply: (ed, label, next) => { writes.push(next(scene)); return true; },
    insert: () => true,
    form: async () => form ?? null,
    pick: async () => pick ?? null,
    measure: (t, s) => String(t).length * s,
    newId: () => `n${++counter}`,
  };
  return { env, writes };
}

const runRow = async (pack, env, id) => { await pack.commands(env).find((r) => r.id === id).run({}); };

test("join lines with a bound arrow drops it from the shapes' boundElements", async () => {
  const { r1, e1, a1 } = boundScene();
  const tail = linear("line", 250, 25, [[0, 0], [40, 0]]);
  const { env, writes } = fakeEnv({ scene: [r1, e1, a1, tail], selection: [a1, tail] });
  await runRow(lines, env, "join-lines");
  const out = writes[0];
  assert.equal(out.find((e) => e.id === r1.id).boundElements, null);
  assert.deepEqual(out.find((e) => e.id === e1.id).boundElements, [{ id: "keep", type: "text" }]);
  assert.equal(r1.boundElements.length, 1);
});

test("taper stroke on a bound arrow clears the shapes' boundElements", async () => {
  const { r1, e1, a1 } = boundScene();
  const { env, writes } = fakeEnv({ scene: [r1, e1, a1], selection: [a1], form: { profile: "thick-thin" } });
  await runRow(lines, env, "taper-stroke");
  const out = writes[0];
  assert.equal(out.find((e) => e.id === a1.id).isDeleted, true);
  assert.equal(out.find((e) => e.id === r1.id).boundElements, null);
  assert.deepEqual(out.find((e) => e.id === e1.id).boundElements, [{ id: "keep", type: "text" }]);
});

test("change shape arrow to line clears its bindings and the shapes' boundElements", async () => {
  const { r1, e1, a1 } = boundScene();
  const { env, writes } = fakeEnv({ scene: [r1, e1, a1], selection: [a1], pick: { id: "line", label: "Line" } });
  await runRow(style, env, "change-shape");
  const out = writes[0];
  const line = out.find((e) => e.id === a1.id);
  assert.equal(line.type, "line");
  assert.equal(line.startBinding, null);
  assert.equal(line.endBinding, null);
  assert.equal(out.find((e) => e.id === r1.id).boundElements, null);
  assert.deepEqual(out.find((e) => e.id === e1.id).boundElements, [{ id: "keep", type: "text" }]);
});

test("text to sticky notes unbinds arrows tied to the removed text", async () => {
  const t = { ...baseElement("tx", "text", 0, 0, 40, 20), text: "hello", originalText: "hello", containerId: null, boundElements: [{ id: "ar", type: "arrow" }] };
  const ar = linear("arrow", 40, 10, [[0, 0], [50, 0]], { id: "ar", endBinding: null, startBinding: { elementId: "tx", focus: 0, gap: 1 } });
  ar.id = "ar";
  const { env, writes } = fakeEnv({ scene: [t, ar], selection: [t] });
  await runRow(text, env, "text-to-sticky");
  const out = writes[0];
  assert.equal(out.find((e) => e.id === "tx").isDeleted, true);
  assert.equal(out.find((e) => e.id === "ar").startBinding, null);
});
