import assert from "node:assert/strict";
import test from "node:test";

import { carryPatch, findByHead, fullPatch, keepCaption, keptRegion, regionHead, swapRef } from "../src/model/keep-region.js";
import { parseRegion, serializeRegion } from "../src/model/region.js";

const area = { kind: "area", drawingUid: "drw000001", ids: ["a", "b"], pad: 10, caption: "Cap", extra: [["z", "100"]] };

test("regionHead is the component part of a region block, or null", () => {
  assert.equal(regionHead("{{[[plexus-region]]: k=area  d=drw000001 ids=a pad=10}} Cap"), "{{[[plexus-region]]: k=area d=drw000001 ids=a pad=10}}");
  assert.equal(regionHead("see ((reg000001))"), null);
  assert.equal(regionHead(null), null);
});

test("keepCaption adds the padding, starts one when there is no caption, and does not stack", () => {
  assert.equal(keepCaption("Cap", 30), "Cap (padding 30)");
  assert.equal(keepCaption("", 30), "Padding 30");
  assert.equal(keepCaption(undefined, 30), "Padding 30");
  assert.equal(keepCaption("Cap (padding 20)", 30), "Cap (padding 30)");
  assert.equal(keepCaption("Padding 20", 30), "Padding 30");
});

test("keptRegion keeps the shown tokens, swaps the padding and keeps extra tokens", () => {
  const kept = keptRegion({ shown: area, vpad: 42 });
  const parsed = parseRegion(kept.string);
  assert.equal(parsed.kind, "area");
  assert.deepEqual(parsed.ids, ["a", "b"]);
  assert.equal(parsed.pad, 42);
  assert.equal(parsed.zoom, 100);
  assert.equal(parsed.caption, "Cap (padding 42)");
  assert.equal(kept.head, regionHead(kept.string));
  assert.equal(kept.caption, "Cap (padding 42)");
});

test("keptRegion turns a frame chosen through Show into k=frame with its pad", () => {
  const shown = { kind: "frame", drawingUid: "drw000001", frameId: "fr1", pad: 10, caption: "" };
  const kept = keptRegion({ shown, vpad: 25 });
  assert.match(kept.string, /^\{\{\[\[plexus-region\]\]: k=frame d=drw000001 fr=fr1 pad=25\}\} Padding 25$/);
});

test("keptRegion gives a group region and refuses shapes it cannot write", () => {
  const group = keptRegion({ shown: { kind: "group", drawingUid: "drw000001", groupId: "g1", pad: 10, caption: "G" }, vpad: 0 });
  assert.equal(parseRegion(group.string).pad, 0);
  assert.equal(keptRegion({ shown: null, vpad: 10 }), null);
  assert.equal(keptRegion({ shown: area, vpad: 1.5 }), null);
  assert.equal(keptRegion({ shown: { kind: "area", drawingUid: "drw000001", ids: [] }, vpad: 10 }), null);
});

test("findByHead finds a sibling with the same head whatever its caption", () => {
  const kept = keptRegion({ shown: area, vpad: 30 });
  const other = serializeRegion({ ...area, pad: 12 });
  const children = [{ uid: "reg000001", string: other }, { uid: "reg000002", string: `${kept.head} My own words` }];
  assert.equal(findByHead(children, kept.head).uid, "reg000002");
  assert.equal(findByHead(children, regionHead(serializeRegion({ ...area, pad: 99 }))), null);
  assert.equal(findByHead(children, null), null);
  assert.equal(findByHead(null, kept.head), null);
});

test("swapRef rewrites every ((old)) in the string, also inside an embed, and nothing else", () => {
  assert.equal(swapRef("see ((reg000001))", "reg000001", "new000001"), "see ((new000001))");
  assert.equal(swapRef("{{embed: ((reg000001))}} and ((reg000001)) and ((reg000002))", "reg000001", "new000001"), "{{embed: ((new000001))}} and ((new000001)) and ((reg000002))");
  assert.equal(swapRef("no ref here", "reg000001", "new000001"), null);
  assert.equal(swapRef("((reg000001))", "bad uid", "new000001"), null);
  assert.equal(swapRef(undefined, "reg000001", "new000001"), null);
});

test("carryPatch moves the display choices but not show, frame or vpad", () => {
  assert.deepEqual(carryPatch({ mode: "thumbnail", size: "l", w: 400, show: "whole", vpad: 30, frame: "f" }), { mode: "thumbnail", size: "l", w: 400 });
  assert.equal(carryPatch({ show: "whole", vpad: 30 }), null);
  assert.equal(carryPatch(undefined), null);
});

test("fullPatch sets what an entry has and clears the rest; no entry clears the key", () => {
  assert.deepEqual(fullPatch({ size: "l", vpad: 30 }), { mode: null, caption: null, size: "l", align: null, bare: null, pad: null, show: null, frame: null, vpad: 30, w: null });
  assert.ok(Object.values(fullPatch(null)).every((v) => v === null));
});
