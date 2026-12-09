import assert from "node:assert/strict";
import test from "node:test";

import { createPackEnv } from "../src/packs/env.js";
import { createPublicApi } from "../src/api.js";
import * as svy from "../src/packs/svg.js";
import { chartElements, parseTable } from "../src/model/chart-tools.js";
import { plotFunction } from "../src/model/generate-tools.js";

const measure = (t, s) => t.length * s * 0.6;
const ids = () => { let n = 0; return () => `f${n++}`; };

function absPoints(el) { return el.points.map(([px, py]) => [el.x + px, el.y + py]); }

for (const expression of ["sin(x)*x", "-x*x", "x"]) {
  test(`plot ${expression}: y axis spans the curve and points up`, () => {
    const els = plotFunction({ expression, xFrom: -4, xTo: 4, newId: ids(), measure });
    const arrows = els.filter((e) => e.type === "arrow");
    const axis = arrows.find((a) => a.height > 0 && a.width < 1e-9);
    assert.ok(axis, "y axis arrow");
    const [from, to] = absPoints(axis);
    assert.ok(to[1] < from[1], "points up");
    const curveYs = els.filter((e) => e.type === "line" && e.strokeColor === "#1971c2").flatMap((e) => absPoints(e).map((p) => p[1]));
    assert.ok(from[1] > Math.max(...curveYs), "starts below the lowest point");
    assert.ok(to[1] < Math.min(...curveYs), "ends above the highest point");
  });
}

test("chart header: Month,2025,2026 is a header; plain label rows are not", () => {
  const t = parseTable("Month,2025,2026\nJan,12,18\nFeb,14,20");
  assert.equal(t.header, true);
  assert.deepEqual(t.series.map((s) => s.name), ["2025", "2026"]);
  assert.deepEqual(t.labels, ["Jan", "Feb"]);
  assert.equal(parseTable("Jan,12,18\nFeb,14,20").header, false);
  assert.equal(parseTable("Month,North,South\nJan,12,15").header, true);
  assert.equal(parseTable("Jan,12,18\nFeb,14,20", { header: "yes" }).header, true);
  assert.equal(parseTable("Month,1,2\nJan,12,18", { header: "no" }).header, false);
});

test("radar: scale labels sit right of the first spoke, category label is clear of the outer ring", () => {
  const els = chartElements({ text: "L,A\np,500\nq,1000\nr,300", type: "radar", newId: ids(), measure });
  const spoke = els.find((e) => e.type === "line" && e.points.length === 2 && Math.abs(e.points[1][0]) < 1e-9 && e.points[1][1] < 0);
  assert.ok(spoke, "first spoke");
  const scale = els.filter((e) => e.type === "text" && /^\d+$/.test(e.text));
  assert.ok(scale.length > 0);
  assert.ok(scale.every((e) => e.x >= spoke.x + 4));
  const label = els.find((e) => e.type === "text" && e.text === "p");
  assert.ok(label.y + label.height <= spoke.y - 12 + 1e-6);
});

test("Import SVG file never opens the picker in a scripted run", async () => {
  const toasts = [];
  let picked = 0;
  const env = {
    doc: {}, win: null, need: () => ({ app: {}, drawingUid: "u" }), toast: (m) => toasts.push(m),
    scripted: () => true, pickFile: async () => { picked++; return null; }, newId: () => "n",
  };
  await svy.commands(env).find((r) => r.id === "importSvgFile").run({});
  assert.equal(picked, 0);
  assert.deepEqual(toasts, ["Import SVG file needs a file picker"]);
});

const mkEnv = () => createPackEnv({ doc: { defaultView: "WIN" }, native: {}, guard: {}, toaster: { show() {} }, openForm: () => ({ close() {} }), openList: () => ({ close() {} }) });

test("runScripted: a hung command times out, the next run works, a late settle leaves a newer run alone", async () => {
  const env = mkEnv();
  let release;
  const hung = new Promise((r) => { release = r; });
  await assert.rejects(env.runScripted(() => hung, [], { timeoutMs: 50 }), /Timed out/);
  assert.equal(env.scripted(), false);
  let during = null;
  const next = env.runScripted(async () => { during = env.scripted(); release(); await new Promise((r) => setTimeout(r, 10)); return env.scripted(); }, []);
  assert.equal(await next, true);
  assert.equal(during, true);
  assert.equal(env.scripted(), false);
  assert.equal(await env.runScripted(() => 7, []), 7);
});

test("api run passes timeoutMs and reports Timed out", async () => {
  const seen = [];
  const api = createPublicApi({
    getCommands: () => [{ id: "x", label: "X", run: () => new Promise(() => {}) }],
    runScripted: (fn, answers, opts) => { seen.push(opts); return opts.timeoutMs === 1000 ? Promise.reject(new Error("Timed out")) : fn(); },
  });
  assert.deepEqual(await api.run("x", { answers: [], timeoutMs: 5 }), { ok: false, error: "Timed out" });
  assert.equal(seen[0].timeoutMs, 1000);
  api.run("x", { answers: [], timeoutMs: 999999 });
  assert.equal(seen[1].timeoutMs, 120000);
  api.run("x", { answers: [] });
  assert.equal(seen[2].timeoutMs, 20000);
});
