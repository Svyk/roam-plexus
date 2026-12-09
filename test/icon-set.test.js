import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, statSync } from "node:fs";

import { DEFAULT_ICONS, ICONS, ICON_LICENSE, iconLabel, iconSvg, searchIcons } from "../src/model/icon-set.js";
import { parseXml } from "../src/model/svg-parse.js";
import { svgToElements } from "../src/model/svg-to-elements.js";

const finite = (v) => {
  if (Array.isArray(v)) return v.every(finite);
  if (typeof v === "number") return Number.isFinite(v);
  return true;
};

test("the set is a few hundred named icons, unique, and under 70 KB", () => {
  assert.ok(ICONS.length >= 200, `${ICONS.length} icons`);
  assert.equal(new Set(ICONS.map((i) => i.n)).size, ICONS.length);
  assert.ok(statSync(new URL("../src/model/icon-set.js", import.meta.url)).size <= 70 * 1024);
  for (const name of DEFAULT_ICONS) assert.ok(ICONS.some((i) => i.n === name), `default ${name} missing`);
});

test("the licence ships with the data and in the notices file", () => {
  assert.match(ICON_LICENSE, /ISC License/);
  assert.match(ICON_LICENSE, /Lucide/);
  assert.match(ICON_LICENSE, /Cole Bemis/);
  const notices = readFileSync(new URL("../THIRD_PARTY_NOTICES.md", import.meta.url), "utf8");
  assert.ok(notices.includes(ICON_LICENSE.split("\n").slice(2, 6).join("\n")));
});

test("every icon parses and converts to finite, grouped elements", () => {
  let k = 0;
  const newId = () => `i${++k}`;
  for (const icon of ICONS) {
    const src = iconSvg(icon, { color: "#ff0000" });
    assert.equal(parseXml(src).error, undefined, icon.n);
    for (const size of [24, 96]) {
      const r = svgToElements(src, { size, center: [0, 0], newId, groupId: "g" });
      assert.equal(r.error, undefined, `${icon.n}: ${r.error}`);
      assert.ok(r.elements.length >= 1, icon.n);
      assert.equal(r.skipped, 0, icon.n);
      for (const el of r.elements) {
        assert.ok(["x", "y", "width", "height", "strokeWidth", "opacity"].every((p) => Number.isFinite(el[p])), icon.n);
        if (el.points) assert.ok(finite(el.points), icon.n);
        assert.deepEqual(el.groupIds, ["g"]);
        assert.ok(el.strokeColor === "#ff0000" || el.strokeColor === "transparent", icon.n);
      }
      // The 24 unit viewBox is fitted to the size, so nothing reaches far outside it.
      for (const el of r.elements) assert.ok(Math.abs(el.x) <= size && Math.abs(el.y) <= size, icon.n);
    }
  }
});

test("stroke width scales with size", () => {
  const icon = ICONS.find((i) => i.n === "check");
  const at = (size) => svgToElements(iconSvg(icon), { size, center: [0, 0] }).elements[0].strokeWidth;
  assert.equal(at(24), 2);
  assert.equal(at(48), 4);
  assert.equal(at(96), 8);
});

test("search matches name words and tags, best names first", () => {
  const arrows = searchIcons("arrow");
  assert.ok(arrows.length > 5);
  assert.ok(arrows[0].n.startsWith("arrow"));
  assert.ok(searchIcons("home").some((i) => i.n === "house"));
  assert.deepEqual(searchIcons("arrow right").map((i) => i.n).slice(0, 1), ["arrow-right"]);
  assert.equal(searchIcons("zzzzqq").length, 0);
  assert.ok(searchIcons("a", { limit: 60 }).length <= 60);
  assert.deepEqual(searchIcons("").map((i) => i.n), DEFAULT_ICONS);
  assert.equal(iconLabel({ n: "arrow-up-right" }), "arrow up right");
});

test("iconSvg escapes the colour and keeps filled parts filled", () => {
  const dot = ICONS.find((i) => (i.e ?? []).some((e) => e[0] === "circle" && e[4]));
  if (dot) assert.match(iconSvg(dot, { color: "#00ff00" }), /fill="#00ff00"/);
  assert.match(iconSvg({ n: "x", d: ["M0 0"] }, { color: "\"><x" }), /stroke="&quot;>&lt;x"/);
});
