import assert from "node:assert/strict";
import test from "node:test";

import { createMathCache, mathKey, mathLookup, mathMark, pendingMath, renderMath } from "../src/model/md-math.js";

const fakeExtras = (log = []) => ({
  tex2svg: async (tex, opts) => {
    log.push([tex, opts]);
    if (tex === "bad") throw Object.assign(new Error("TeX error"), { code: "TEX_ERROR" });
    if (tex === "nosize") return "<svg></svg>";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${tex.length * 10}px" height="20px"><path id="g1" d="M0 0"/></svg>`;
  },
});

test("cache keeps at most cap entries, oldest out first", () => {
  const c = createMathCache({ cap: 2 });
  c.set("a", 1);
  c.set("b", 2);
  c.set("a", 3);
  assert.equal(c.get("a"), 3);
  c.set("c", 4);
  assert.equal(c.size, 2);
  assert.equal(c.has("a"), false);
  assert.equal(c.get("b"), 2);
  c.clear();
  assert.equal(c.size, 0);
});

test("renderMath draws each pending formula once, caches failures, never throws", async () => {
  const log = [];
  const cache = createMathCache();
  const formulas = [{ tex: "x^2", display: false, size: 14 }, { tex: "bad", display: false, size: 14 }, { tex: "nosize", display: true, size: 22 }];
  assert.equal(await renderMath(fakeExtras(log), formulas, cache, "#000000"), 3);
  assert.deepEqual(log[0], ["x^2", { display: false, color: "#000000", fontSize: 14 }]);
  const ok = cache.get(mathKey("x^2", false, 14, "#000000"));
  assert.deepEqual([ok.width, ok.height], [30, 20]);
  assert.ok(cache.get(mathKey("bad", false, 14, "#000000")).error);
  assert.ok(cache.get(mathKey("nosize", true, 22, "#000000")).error);
  assert.equal(await renderMath(fakeExtras(log), formulas, cache, "#000000"), 0);
  assert.equal(log.length, 3);
  assert.equal(pendingMath(formulas, cache, "#111111").length, 3);
  const look = mathLookup(cache, "#000000");
  assert.equal(look("x^2", { display: false, size: 14 }).width, 30);
  assert.equal(look("bad", { display: false, size: 14 }), null);
  assert.equal(look("y", { display: false, size: 14 }), null);
});

test("mathMark: empty without formulas, m once all are tried with Extras, - otherwise", async () => {
  const cache = createMathCache();
  const f = [{ tex: "a", display: false, size: 14 }];
  assert.equal(mathMark([], cache, "#000", true), "");
  assert.equal(mathMark(f, cache, "#000", true), "-");
  await renderMath(fakeExtras(), f, cache, "#000");
  assert.equal(mathMark(f, cache, "#000", true), "m");
  assert.equal(mathMark(f, cache, "#000", false), "-");
});
