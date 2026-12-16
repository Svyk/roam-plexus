import assert from "node:assert/strict";
import test from "node:test";

import { clipElementSpec, paintList } from "../src/model/clip.js";
import { baseElement } from "../src/model/embeds.js";
import { replaceById } from "../src/model/elements.js";
import {
  ANCHOR_PAD, anchorBox, anchorFrac, anchorOf, anchorsOfClip, clipForAnchor, followPlan, makeAnchor, planAnchors, refreshAnchors,
} from "../src/model/margin.js";

// A clip of page fraction [0.1, 0.2, 0.5, 0.25] shown 400 x 200 at (100, 50). Two highlights on it: "tea" on one line, "bridges"
// across two lines.
const FRAC = [0.1, 0.2, 0.5, 0.25];
const clipEl = (extra = {}) => ({
  ...clipElementSpec({ elementId: "clipA", fileId: "f1", url: "https://x/c.png", center: { x: 300, y: 150 }, width: 400, size: { width: 400, height: 200 }, pin: "pin000001", pdf: "pdfblock1", page: 2, frac: FRAC, made: 1 }),
  ...extra,
});
const HIGHLIGHTS = [
  { uid: "hltea0001", color: "yellow", text: "Green tea is steeped for two minutes", rects: [{ x: 0.2, y: 0.25, w: 0.2, h: 0.05 }] },
  { uid: "hlbrid001", color: "blue", text: "Old bridges carry more than their design load", rects: [{ x: 0.3, y: 0.32, w: 0.25, h: 0.04 }, { x: 0.1, y: 0.37, w: 0.1, h: 0.04 }] },
  { uid: "hlaway001", color: "green", text: "Off the clip", rects: [{ x: 0.7, y: 0.8, w: 0.1, h: 0.03 }] },
];
const PAINT = paintList(HIGHLIGHTS, FRAC);
let n = 0;
const newId = () => `nid${++n}`;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test("anchorFrac unions a highlight's painted parts and pads them a few pixels, inside the clip", () => {
  const clip = clipEl();
  // "bridges" parts in clip-local fractions: x 0..0.9 of [0.1..0.6], y 0.48..0.84 of [0.2..0.45].
  const r = anchorFrac(PAINT, "hlbrid001", clip);
  near(r[0], 0);
  near(r[1], 0.48 - ANCHOR_PAD / 200, 1e-5);
  near(r[0] + r[2], 0.9 + ANCHOR_PAD / 400, 1e-5);
  near(r[1] + r[3], 0.84 + ANCHOR_PAD / 200, 1e-5);
  assert.equal(anchorFrac(PAINT, "hlaway001", clip), null, "a highlight not painted on the clip has no anchor");
  assert.equal(anchorFrac(PAINT, "nothere01", clip), null);
});

test("planAnchors makes one unlocked, transparent rectangle per new highlight, in the clip's group, linked to the highlight", () => {
  const clip = clipEl();
  const plan = planAnchors([clip], clip, PAINT, ["hltea0001", "hlbrid001", "hlaway001"], newId);
  assert.equal(plan.added.length, 2);
  assert.deepEqual(plan.missing, ["hlaway001"]);
  const group = plan.patches.get("clipA").groupIds;
  assert.equal(group.length, 1, "a clip with no group gets one");
  for (const a of plan.added) {
    assert.equal(a.type, "rectangle");
    assert.equal(a.locked, false, "Excalidraw leaves locked group members behind on a drag");
    assert.equal(a.strokeColor, "transparent");
    assert.equal(a.backgroundColor, "transparent");
    assert.deepEqual(a.groupIds, group);
    const hl = anchorOf(a);
    assert.equal(a.link, `((${hl.uid}))`);
    assert.equal(hl.clip, "clipA");
  }
  const tea = plan.byUid.get("hltea0001");
  // tea: local x 0.2..0.6, y 0.2..0.4 on the 400 x 200 clip at (100, 50), padded 3 px.
  near(tea.x, 100 + 0.2 * 400 - 3, 1e-3);
  near(tea.y, 50 + 0.2 * 200 - 3, 1e-3);
  near(tea.width, 0.4 * 400 + 6, 1e-3);
  near(tea.height, 0.2 * 200 + 6, 1e-3);
});

test("planAnchors reuses an anchor that is already there and keeps an existing clip group", () => {
  const clip = clipEl({ groupIds: ["g1", "outer"] });
  const first = planAnchors([clip], clip, PAINT, ["hltea0001"], newId);
  assert.equal(first.patches.size, 0);
  assert.deepEqual(first.added[0].groupIds, ["g1", "outer"]);
  const scene = [clip, ...first.added];
  const again = planAnchors(scene, clip, PAINT, ["hltea0001", "hlbrid001"], newId);
  assert.equal(again.added.length, 1, "only the new highlight gets an anchor");
  assert.equal(again.byUid.get("hltea0001").id, first.added[0].id);
});

test("anchorBox turns the anchor with a rotated clip", () => {
  const clip = clipEl({ angle: Math.PI / 2 });
  const box = anchorBox(clip, [0, 0, 0.5, 0.5]);
  // Local centre (200, 100) turns a quarter about the clip centre (300, 150) to (350, 50).
  near(box.x + box.width / 2, 350, 1e-6);
  near(box.y + box.height / 2, 50, 1e-6);
  near(box.angle, Math.PI / 2);
});

test("refreshAnchors re-places an anchor whose highlight moved and deletes one whose highlight is gone", () => {
  const clip = clipEl({ groupIds: ["g1"] });
  const plan = planAnchors([clip], clip, PAINT, ["hltea0001", "hlbrid001"], newId);
  const scene = [clip, ...plan.added];
  const moved = paintList([{ ...HIGHLIGHTS[0], rects: [{ x: 0.15, y: 0.4, w: 0.1, h: 0.03 }] }], FRAC);
  const out = refreshAnchors(scene, clip, moved);
  const tea = out.get(plan.byUid.get("hltea0001").id);
  near(tea.x, 100 + 0.1 * 400 - 3, 1e-3);
  near(tea.y, 50 + 0.8 * 200 - 3, 1e-3);
  assert.equal(tea.isDeleted, false);
  assert.equal(tea.id, plan.byUid.get("hltea0001").id, "the same element, so bound arrows stay bound");
  assert.equal(out.get(plan.byUid.get("hlbrid001").id).isDeleted, true);
  assert.equal(refreshAnchors(scene, clip, PAINT).size, 0, "nothing changes when the paint is the same");
});

test("a duplicated clip's anchors point at the copy; the originals keep the original", () => {
  const clip = clipEl({ groupIds: ["g1"] });
  const plan = planAnchors([clip], clip, PAINT, ["hltea0001"], newId);
  const anchor = plan.added[0];
  // Excalidraw copies the group: new ids, new group id, records copied as they were.
  const copyClip = { ...clip, id: "clipB", groupIds: ["g2"], x: clip.x + 500 };
  const copyAnchor = { ...anchor, id: "anchorB", groupIds: ["g2"], x: anchor.x + 500 };
  const scene = [clip, anchor, copyClip, copyAnchor];
  assert.equal(clipForAnchor(scene, anchor).id, "clipA");
  assert.equal(clipForAnchor(scene, copyAnchor).id, "clipB");
  assert.deepEqual(anchorsOfClip(scene, copyClip).map((a) => a.el.id), ["anchorB"]);
  const follow = followPlan(scene);
  assert.equal(follow.size, 1);
  assert.equal(anchorOf(follow.get("anchorB")).clip, "clipB", "the copy's record is pointed at the copy");
});

test("followPlan moves an anchor whose clip moved without it and deletes an anchor whose clip is gone", () => {
  const clip = clipEl({ groupIds: ["g1"] });
  const plan = planAnchors([clip], clip, PAINT, ["hltea0001"], newId);
  const anchor = plan.added[0];
  const moved = { ...clip, x: clip.x + 40, y: clip.y - 10, groupIds: [] };
  const out = followPlan([moved, anchor]);
  near(out.get(anchor.id).x, anchor.x + 40, 1e-6);
  near(out.get(anchor.id).y, anchor.y - 10, 1e-6);
  assert.equal(followPlan([clip, anchor]).size, 0, "an anchor in place is left alone");
  const gone = followPlan([{ ...clip, isDeleted: true }, anchor]);
  assert.equal(gone.get(anchor.id).isDeleted, true);
});

test("an anchor that Excalidraw moved with its group stays where it is", () => {
  const clip = clipEl({ groupIds: ["g1"] });
  const anchor = planAnchors([clip], clip, PAINT, ["hlbrid001"], newId).added[0];
  const scene = replaceById([clip, anchor], new Map([[clip.id, { ...clip, x: clip.x + 7, y: clip.y + 9 }], [anchor.id, { ...anchor, x: anchor.x + 7, y: anchor.y + 9 }]]));
  assert.equal(followPlan(scene).size, 0);
});

test("makeAnchor keeps the clip's frame and ignores a deleted clip in the scene", () => {
  const clip = clipEl({ frameId: "frame1", groupIds: ["g1"] });
  const a = makeAnchor(clip, "hltea0001", [0.1, 0.1, 0.2, 0.2], { newId });
  assert.equal(a.frameId, "frame1");
  const other = { ...baseElement("r1", "rectangle", 0, 0, 10, 10) };
  assert.equal(anchorOf(other), null);
  assert.equal(clipForAnchor([{ ...clip, isDeleted: true }, a], a), null);
});
