import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  EASINGS, cleanPreset, easeOf, needsPostProcess, parseStored, penHint, postProcessStroke, previewStrokeSvg, serialize,
  mergeCustom, streamlinePoints, strokePressures,
} from "../src/model/pen-tools.js";
import * as pens from "../src/packs/pens.js";

const base = { id: "p1", label: "P", strokeWidth: 2, opacity: 100, color: null };
const variance = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length; };
const second = (pts) => pts.slice(2).map((p, i) => p[1] - 2 * pts[i + 1][1] + pts[i][1]);

test("cleanPreset omits defaults and clamps", () => {
  assert.deepEqual(cleanPreset({ ...base, streamline: 0, easing: "linear" }), base);
  assert.deepEqual(cleanPreset({ ...base, streamline: 5, easing: "easeIn" }), { ...base, streamline: 1, easing: "easeIn" });
  assert.equal(cleanPreset({ ...base, streamline: -2 }).streamline, undefined);
  assert.equal(cleanPreset({ ...base, easing: "bogus" }).easing, undefined);
});

test("round trip through serialize, parseStored and mergeCustom", () => {
  const list = mergeCustom([], { ...base, streamline: 0.4, easing: "easeOutSine" });
  assert.deepEqual(parseStored(serialize(list)), [{ ...base, streamline: 0.4, easing: "easeOutSine" }]);
});

test("easing curves hit 0 and 1 and are monotonic", () => {
  for (const name of EASINGS) {
    const f = easeOf(name);
    assert.ok(Math.abs(f(0)) < 1e-9 && Math.abs(f(1) - 1) < 1e-9, name);
    let prev = -1;
    for (let i = 0; i <= 50; i += 1) { const v = f(i / 50); assert.ok(v >= prev - 1e-12, name); prev = v; }
  }
});

test("streamlinePoints damps jitter, keeps the last point, leaves input alone", () => {
  const raw = Array.from({ length: 30 }, (_, i) => [i * 5, 50 + (i % 2 ? 6 : -6)]);
  const copy = JSON.parse(JSON.stringify(raw));
  const out = streamlinePoints(raw, 0.8);
  assert.deepEqual(raw, copy);
  assert.deepEqual(out[out.length - 1], raw[raw.length - 1]);
  assert.deepEqual(out[0], raw[0]);
  assert.ok(variance(second(out)) < variance(second(raw)));
  assert.equal(streamlinePoints([[0, 0], [1, 1]], 0).length, 2);
});

test("strokePressures: simulated is thinner on fast segments, real kept, clamped", () => {
  const pts = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [24, 0], [44, 0], [64, 0]];
  const pr = strokePressures(pts, { simulate: true });
  assert.ok(pr[2] > pr[6]);
  assert.ok(pr.every((v) => v >= 0 && v <= 1));
  const real = strokePressures([[0, 0], [1, 0]], { base: [0.3, 0.9] });
  assert.deepEqual(real, [0.3, 0.9]);
  const tapered = strokePressures(pts, { taper: "both" });
  assert.ok(tapered[0] < 0.1);
});

const stroke = (points, extra = {}) => ({ ...baseElement("s1", "freedraw", 10, 20, 100, 100), points, ...extra });
const jitter = Array.from({ length: 12 }, (_, i) => [i * 8, i % 2 ? 5 : -5]);

test("postProcessStroke pipeline, marker and idempotency", () => {
  const pen = { ...base, streamline: 0.7, smooth: "light", easing: "easeIn", taper: "both" };
  assert.ok(needsPostProcess({ ...base, streamline: 0.1 }));
  assert.ok(needsPostProcess({ ...base, easing: "easeOut" }));
  assert.ok(!needsPostProcess(base));
  const el = stroke(jitter);
  const patch = postProcessStroke(el, pen);
  assert.equal(patch.simulatePressure, false);
  assert.equal(patch.pressures.length, patch.points.length);
  assert.deepEqual(patch.points[0], [0, 0]);
  assert.ok(patch.points.length > jitter.length, "smoothing ran after streamline");
  assert.ok(patch.pressures[0] < 0.2 && patch.pressures[Math.floor(patch.pressures.length / 2)] > patch.pressures[0]);
  assert.equal(patch.customData.plexusPenPost, 1);
  assert.equal(postProcessStroke({ ...el, ...patch }, pen), null);
});

test("streamline alone changes points and resamples real pressures", () => {
  const el = stroke(jitter, { pressures: jitter.map(() => 0.5), simulatePressure: false });
  const patch = postProcessStroke(el, { ...base, streamline: 0.5 });
  assert.equal(patch.pressures.length, patch.points.length);
});

test("previewStrokeSvg reflects streamline and easing", () => {
  assert.notEqual(previewStrokeSvg(base), previewStrokeSvg({ ...base, streamline: 0.8 }));
  assert.notEqual(previewStrokeSvg(base), previewStrokeSvg({ ...base, easing: "easeIn" }));
  assert.match(penHint({ ...base, streamline: 0.5, easing: "easeIn" }), /steady/);
});

function harness({ streamline = 0.6, settings = {}, tool = "freedraw" } = {}) {
  const listeners = [];
  const appended = [];
  const mk = (tag) => ({
    tag, attrs: {}, style: {}, children: [], removed: false,
    setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); appended.push(c); }, remove() { this.removed = true; },
  });
  const host = { ...mk("div"), getBoundingClientRect: () => ({ left: 5, top: 5 }) };
  const app = { state: { activeTool: { type: tool }, currentItemStrokeWidth: 2 }, setActiveTool() {} };
  const frames = [];
  const store = { "plexus-pens": JSON.stringify([{ ...base, id: "custom-steady", label: "Steady", streamline }]) };
  const env = {
    win: { requestAnimationFrame: (fn) => frames.push(fn), cancelAnimationFrame: () => {}, setTimeout: () => 1, clearTimeout: () => {}, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } },
    doc: { createElement: mk, createElementNS: (_n, t) => mk(t), body: host },
    settings: () => settings,
    editor: () => ({ app, drawingUid: "uid000001", el: host }),
    need: () => ({ app, drawingUid: "uid000001", el: host }),
    listen: (_t, type, handler, opts) => { const l = { type, handler, opts }; listeners.push(l); return () => { listeners.splice(listeners.indexOf(l), 1); }; },
    setAppState: () => true, toast() {}, apply: () => true, pick: async () => null, form: async () => null,
  };
  const rows = Object.fromEntries(pens.commands(env, {}).map((r) => [r.id, r]));
  const dispose = pens.setup(env);
  const ctl = pens.penControls(env, {});
  ctl.apply({ app, drawingUid: "uid000001" }, "custom-steady");
  const fire = (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.handler(ev); };
  return { fire, listeners, appended, host, frames, dispose, rows, env, ctl };
}

const canvasTarget = { matches: () => true };

test("stabilizer overlay mounts on pointerdown, is removed on pointerup, never blocks events", () => {
  const h = harness();
  let blocked = 0;
  const ev = (x, y) => ({ target: canvasTarget, clientX: x, clientY: y, buttons: 1, pointerType: "pen", preventDefault: () => { blocked += 1; }, stopPropagation: () => { blocked += 1; } });
  const stabs = h.listeners.filter((l) => l.opts?.passive);
  assert.ok(stabs.length >= 3 && stabs.every((l) => l.opts.capture === true && l.opts.passive === true));
  h.fire("pointerdown", ev(10, 10));
  const svg = h.appended.find((c) => c.attrs.class === "plexus-pen-stabilizer");
  assert.ok(svg && !svg.removed);
  h.fire("pointermove", ev(20, 12));
  h.fire("pointermove", ev(30, 18));
  h.frames.splice(0).forEach((f) => f());
  assert.match(svg.children[0].attrs.d, /^M/);
  h.fire("pointerup", ev(30, 18));
  assert.ok(svg.removed);
  assert.equal(blocked, 0);
  h.fire("pointerdown", ev(10, 10));
  const again = h.appended.filter((c) => c.attrs.class === "plexus-pen-stabilizer").pop();
  h.dispose();
  assert.ok(again.removed);
  assert.equal(h.listeners.filter((l) => l.opts?.passive).length, 0);
});

test("stabilizer stays off for a plain pen, a disabled setting or another tool", () => {
  const off = harness({ settings: { penStabilizerPreview: false } });
  off.fire("pointerdown", { target: canvasTarget, clientX: 1, clientY: 1 });
  assert.equal(off.appended.length, 0);
  const plain = harness({ streamline: 0 });
  assert.equal(plain.listeners.filter((l) => l.opts?.passive).length, 0);
  const tool = harness({ tool: "selection" });
  tool.fire("pointerdown", { target: canvasTarget, clientX: 1, clientY: 1 });
  assert.equal(tool.appended.length, 0);
});

test("edit pen form lists Steadiness and Pressure curve and saves them", async () => {
  const h = harness();
  let seen = null;
  h.env.scripted = () => true;
  h.env.form = async (spec) => {
    seen = spec;
    const v = Object.fromEntries(spec.fields.map((f) => [f.key, f.value]));
    return { ...v, streamline: 0.35, easing: "easeOutSine" };
  };
  await h.ctl.editPen({ app: { state: {} }, drawingUid: "uid000001" }, "custom-steady");
  const labels = seen.fields.map((f) => f.label);
  assert.ok(labels.includes("Steadiness") && labels.includes("Pressure curve"));
  const saved = h.ctl.pens().find((p) => p.id === "custom-steady");
  assert.equal(saved.streamline, 0.35);
  assert.equal(saved.easing, "easeOutSine");
});
