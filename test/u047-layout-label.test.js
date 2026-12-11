import assert from "node:assert/strict";
import test from "node:test";

import { checkLayout } from "../src/model/agent-layout.js";
import { baseElement } from "../src/model/embeds.js";

const arrow = (id, points) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "arrow", 100, 100, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points };
};
const label = (id, owner, width) => ({ ...baseElement(id, "text", 0, 0, width, 20), text: "Yes", containerId: owner });

test("a short label on a straight vertical arrow is not reported (the arrow box has no width)", () => {
  const out = checkLayout([arrow("a", [[0, 0], [0, 80]]), label("t", "a", 30)]);
  assert.deepEqual(out.findings, []);
});

test("a straight horizontal and a bent arrow compare the label with the path length", () => {
  assert.deepEqual(checkLayout([arrow("a", [[0, 0], [100, 0]]), label("t", "a", 90)]).findings, []);
  assert.deepEqual(checkLayout([arrow("a", [[0, 0], [40, 0], [40, 60]]), label("t", "a", 95)]).findings, []);
});

test("a label longer than its arrow reports ARROW_LABEL_LONG, never TEXT_OVERFLOW", () => {
  const out = checkLayout([arrow("a", [[0, 0], [0, 40]]), label("t", "a", 80)]);
  assert.deepEqual(out.findings.map((f) => f.code), ["ARROW_LABEL_LONG"]);
  assert.equal(out.findings[0].message, "The label is longer than its arrow.");
  assert.equal(out.findings[0].fix, "Lengthen the arrow or shorten the label.");
  assert.deepEqual(out.findings[0].ids, ["a", "t"]);
});

test("shapes still report TEXT_OVERFLOW", () => {
  const rect = { ...baseElement("r", "rectangle", 0, 0, 100, 50) };
  const out = checkLayout([rect, { ...label("t", "r", 160), height: 25 }]);
  assert.deepEqual(out.findings.map((f) => f.code), ["TEXT_OVERFLOW"]);
});
