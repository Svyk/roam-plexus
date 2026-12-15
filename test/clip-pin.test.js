import assert from "node:assert/strict";
import test from "node:test";

import { parseRegion } from "../src/model/region.js";
import { PIN_CONTAINER_STRING, commitClipPin, findDuplicatePin, parsePin, pinString, pinsOf, planClipPin, rectIou } from "../src/model/pdf-pin.js";

// Literal pin strings copied from Plexus Diagram's tests (test/pdf-pin.test.js, test/levels-fullscreen.test.js).
const PIN = "{{[[plexus-pin]]: d=pdfblock1 pg=6 f=0.12,0.41,0.76,0.09}} Osmotic water flow";
const LEGACY = "{{[[plexus-region]]: k=pdf d=pdfblock1 pg=6 f=0.12,0.41,0.76,0.09}} Osmotic water flow";
const ROUNDED = "{{[[plexus-pin]]: d=pdfblock1 pg=6 f=0.5142,0.4425,0.1533,0.0103}} 4.2. Food data";
const FRAC = [0.12, 0.41, 0.76, 0.09];

test("a pin string round-trips with Diagram's literal and parses back to the same fields", () => {
  assert.equal(pinString({ pdfUid: "pdfblock1", page: 6, frac: FRAC, caption: "Osmotic water flow" }), PIN);
  const pin = parsePin(PIN);
  assert.equal(pin.supported, true);
  assert.equal(pin.drawingUid, "pdfblock1");
  assert.equal(pin.pg, 6);
  assert.deepEqual(pin.f, FRAC);
  assert.equal(pin.caption, "Osmotic water flow");
  assert.equal(pin.macro, "plexus-pin");
  assert.equal(pinString({ pdfUid: pin.drawingUid, page: pin.pg, frac: pin.f, caption: pin.caption }), PIN);
  const rounded = parsePin(ROUNDED);
  assert.equal(pinString({ pdfUid: rounded.drawingUid, page: rounded.pg, frac: rounded.f, caption: rounded.caption }), ROUNDED);
});

test("fractions are written to four places and the caption loses its line breaks", () => {
  const text = pinString({ pdfUid: "abc123XYZ", page: 2, frac: [0.123456, 0.2, 0.3333333, 0.4], caption: "two\n lines  here" });
  assert.equal(text, "{{[[plexus-pin]]: d=abc123XYZ pg=2 f=0.1235,0.2,0.3333,0.4}} two lines here");
  assert.equal(pinString({ pdfUid: "abc123XYZ", page: 2, frac: [0.1, 0.2, 0.3, 0.4] }), "{{[[plexus-pin]]: d=abc123XYZ pg=2 f=0.1,0.2,0.3,0.4}}");
});

test("a bad uid, page or rectangle throws, like Diagram's serializer", () => {
  assert.throws(() => pinString({ pdfUid: "a b", page: 1, frac: FRAC }), /pdfUid/);
  assert.throws(() => pinString({ pdfUid: "pdf1", page: 0, frac: FRAC }), /pg/);
  assert.throws(() => pinString({ pdfUid: "pdf1", page: 1, frac: [0, 0, 0, 0] }), /f/);
});

test("the old k=pdf region form and Diagram's bad pins read the way Diagram reads them", () => {
  const legacy = parsePin(LEGACY);
  assert.equal(legacy.supported, true);
  assert.deepEqual(legacy.f, FRAC);
  assert.equal(legacy.macro, undefined);
  assert.equal(parsePin("{{[[plexus-region]]: k=img d=draw1 f=0.1,0.2,0.3,0.4}} cap"), null);
  assert.equal(parsePin("{{[[plexus-pin]]: d=pdfblock1 f=0.1,0.2,0.3,0.4}} quote").supported, false);
  assert.equal(parsePin("{{[[plexus-pin]]: k=img d=pdfblock1 pg=2 f=0.1,0.2,0.3,0.4}} quote").supported, false);
  assert.equal(parsePin("{{[[plexus-pin]]: d=pdfblock1 pg=0 f=0.1,0.2,0.3,0.4}} quote").supported, false);
  assert.equal(parsePin("{{[[plexus-pin]]: k=pdf d=pdfblock1 pg=6 f=0.12,0.41,0.76,0.09}} Osmotic water flow").supported, true);
  assert.equal(parsePin("plain text"), null);
  assert.equal(parsePin(null), null);
});

test("roam-plexus's own region parser never claims a plexus-pin block", () => {
  assert.equal(parseRegion(PIN), null);
  assert.equal(parseRegion(ROUNDED), null);
  assert.equal(parseRegion(PIN_CONTAINER_STRING), null);
});

test("pinsOf reads the pins under the collapsed container of a PDF block and skips other children", () => {
  const block = {
    uid: "pdfblock1",
    children: [
      { uid: "n1", string: "a note", children: [] },
      { uid: "c1", string: PIN_CONTAINER_STRING, children: [{ uid: "p1", string: PIN, children: [] }, { uid: "x1", string: "not a pin", children: [] }] },
    ],
  };
  const { containerUid, pins } = pinsOf(block);
  assert.equal(containerUid, "c1");
  assert.equal(pins.length, 1);
  assert.equal(pins[0].uid, "p1");
  assert.deepEqual(pinsOf({ children: [] }), { containerUid: "", pins: [] });
});

test("rect IoU and the 0.9 duplicate rule", () => {
  assert.equal(rectIou([0, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]), 0);
  assert.equal(rectIou([0, 0, 0.5, 0.5], [0, 0, 0.5, 0.5]), 1);
  const regions = [{ kind: "pdf", pg: 6, uid: "p1", f: FRAC }, { kind: "pdf", pg: 7, uid: "p2", f: FRAC }];
  assert.equal(findDuplicatePin(regions, { page: 6, frac: [0.12, 0.41, 0.76, 0.09] }).uid, "p1");
  assert.equal(findDuplicatePin(regions, { page: 6, frac: [0.12, 0.41, 0.76, 0.0899] }).uid, "p1");
  assert.equal(findDuplicatePin(regions, { page: 6, frac: [0.12, 0.41, 0.3, 0.09] }), null);
  assert.equal(findDuplicatePin(regions, { page: 8, frac: FRAC }), null);
  assert.equal(findDuplicatePin(regions, { page: 6 }), null);
});

test("planClipPin creates the container only when it is missing, and reuses an overlapping pin", () => {
  const first = planClipPin({ regions: [], pdfUid: "pdfblock1", page: 6, frac: FRAC, caption: "Osmotic water flow", pinUid: "newpin001" });
  assert.deepEqual(first.creates.map((c) => c.role), ["container", "pin"]);
  assert.equal(first.creates[0].string, PIN_CONTAINER_STRING);
  assert.equal(first.creates[0].open, false);
  assert.deepEqual(first.creates[0].props, { plexus: { type: "regions" } });
  assert.equal(first.creates[0].parentUid, "pdfblock1");
  assert.equal(first.creates[1].string, PIN);
  assert.equal(first.uid, "newpin001");

  const second = planClipPin({ regions: [], containerUid: "c1", pdfUid: "pdfblock1", page: 6, frac: FRAC, caption: "Osmotic water flow", pinUid: "newpin002" });
  assert.deepEqual(second.creates.map((c) => c.role), ["pin"]);
  assert.equal(second.creates[0].parentUid, "c1");

  const again = planClipPin({ regions: [{ kind: "pdf", pg: 6, uid: "p1", f: [0.12, 0.41, 0.76, 0.0905] }], containerUid: "c1", pdfUid: "pdfblock1", page: 6, frac: FRAC, pinUid: "x" });
  assert.equal(again.reused, true);
  assert.equal(again.uid, "p1");
  assert.deepEqual(again.creates, []);
  assert.deepEqual(again.frac, [0.12, 0.41, 0.76, 0.0905]);

  assert.equal(planClipPin({ pdfUid: "pdfblock1", page: 6, frac: [0, 0, 0, 0] }).error, "bad-frac");
  assert.equal(planClipPin({ pdfUid: "bad uid", page: 6, frac: FRAC }).error, "bad-pin");
});

test("commitClipPin writes at most two blocks, the pin under the new container, and nothing on a reuse", async () => {
  const calls = [];
  let n = 0;
  const io = { createBlock: async (a) => { calls.push(a); return a.uid || `made${++n}`; } };
  const fresh = await commitClipPin(io, planClipPin({ regions: [], pdfUid: "pdfblock1", page: 6, frac: FRAC, caption: "Q", pinUid: "newpin001" }));
  assert.equal(fresh.writes, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].string, PIN_CONTAINER_STRING);
  assert.equal(calls[0].parentUid, "pdfblock1");
  assert.equal(calls[1].parentUid, "made1");
  assert.equal(calls[1].uid, "newpin001");
  assert.equal(fresh.uid, "newpin001");

  calls.length = 0;
  const added = await commitClipPin(io, planClipPin({ regions: [], containerUid: "c1", pdfUid: "pdfblock1", page: 6, frac: FRAC, pinUid: "newpin003" }));
  assert.equal(added.writes, 1);
  assert.equal(calls[0].parentUid, "c1");

  calls.length = 0;
  const reused = await commitClipPin(io, planClipPin({ regions: [{ kind: "pdf", pg: 6, uid: "p1", f: FRAC }], containerUid: "c1", pdfUid: "pdfblock1", page: 6, frac: FRAC }));
  assert.equal(reused.writes, 0);
  assert.equal(reused.reused, true);
  assert.equal(calls.length, 0);
  assert.equal((await commitClipPin(io, { error: "bad-frac" })).writes, 0);
});
