import test from "node:test";
import assert from "node:assert/strict";
import { cardOrder, frontLabel } from "../src/model/card-order.js";

const rect = (id, x, y, extra = {}) => ({ id, type: "rectangle", x, y, width: 100, height: 60, isDeleted: false, groupIds: [], ...extra });

test("cardOrder lists fronts with a block back: framed first in frame order, then rows", () => {
  const els = [
    rect("free-right", 500, 900, { link: "((bbbbbbbbb))" }),
    rect("free-left", 0, 910, { link: "((aaaaaaaaa))" }),
    { id: "f2", type: "frame", name: "2", x: 0, y: 0, width: 400, height: 400, isDeleted: false, groupIds: [] },
    { id: "f1", type: "frame", name: "1", x: 600, y: 0, width: 400, height: 400, isDeleted: false, groupIds: [] },
    rect("in-f2", 10, 10, { frameId: "f2", link: "((ccccccccc))" }),
    rect("in-f1", 610, 10, { frameId: "f1", link: "((ddddddddd))" }),
    rect("plain", 0, 500),
    rect("weblink", 200, 500, { link: "https://example.com" }),
  ];
  const order = cardOrder(els);
  assert.deepEqual(order.map((c) => c.id), ["in-f1", "in-f2", "free-left", "free-right"]);
  assert.deepEqual(order.map((c) => c.n), [1, 2, 3, 4]);
  assert.equal(order[0].back.kind, "note");
});

test("frontLabel uses bound text, then the embed ref, then the type", () => {
  const box = rect("b", 0, 0);
  const text = { id: "t", type: "text", containerId: "b", text: "Ask  the\nquestion", isDeleted: false };
  assert.equal(frontLabel([box, text], box), "Ask the question");
  const card = rect("c", 0, 0, { customData: { plexus: { embed: "[[Some page]]" } } });
  assert.equal(frontLabel([card], card), "Some page");
  assert.equal(frontLabel([rect("x", 0, 0)], rect("x", 0, 0)), "Shape");
});
