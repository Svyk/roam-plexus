import assert from "node:assert/strict";
import test from "node:test";

import { TIP_DELAY_MS, TIP_WARM_MS, acquireFastTip, createFastTip, createFastTipState, placeFastTip } from "../src/view/fast-tip.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

function makeClock() {
  let now = 0;
  let nextId = 0;
  const queue = [];
  return {
    setTimer(fn, ms) {
      const id = ++nextId;
      queue.push({ id, at: now + ms, fn });
      return id;
    },
    clearTimer(id) {
      const idx = queue.findIndex((t) => t.id === id);
      if (idx >= 0) queue.splice(idx, 1);
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        const next = queue[0];
        if (!next || next.at > target) break;
        queue.shift();
        now = next.at;
        next.fn();
      }
      now = target;
    },
    pendingCount() { return queue.length; },
  };
}

test("fast-tip state machine: waits 250 ms before showing, then switches instantly to the next button", () => {
  const clock = makeClock();
  const events = [];
  const sm = createFastTipState({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onShow: (t) => events.push(["show", t]),
    onHide: () => events.push(["hide"]),
  });

  sm.enter("btnA");
  clock.advance(TIP_DELAY_MS - 1);
  assert.deepEqual(events, []);
  assert.equal(sm.state().visible, false);

  clock.advance(1);
  assert.deepEqual(events, [["show", "btnA"]]);
  assert.equal(sm.state().visible, true);
  assert.equal(sm.state().target, "btnA");

  // Direct move to next button while visible shows immediately without any timer.
  sm.enter("btnB");
  assert.deepEqual(events, [["show", "btnA"], ["show", "btnB"]]);
  assert.equal(sm.state().target, "btnB");
  assert.equal(clock.pendingCount(), 0);

  // Moving across a small gap (leave A/B then enter C within warm window) hides on leave and shows C immediately.
  sm.leave("btnB");
  assert.deepEqual(events.at(-1), ["hide"]);
  assert.equal(sm.state().visible, false);
  clock.advance(40);
  sm.enter("btnC");
  assert.deepEqual(events.at(-1), ["show", "btnC"]);
  assert.equal(sm.state().visible, true);

  // After warm window expires following leave, the next enter waits the full 250 ms again.
  sm.leave("btnC");
  clock.advance(TIP_WARM_MS);
  sm.enter("btnD");
  assert.equal(sm.state().visible, false);
  clock.advance(TIP_DELAY_MS - 1);
  assert.equal(sm.state().visible, false);
  clock.advance(1);
  assert.equal(sm.state().visible, true);
  assert.equal(sm.state().target, "btnD");
});

test("fast-tip state machine: leaving before delay cancels the pending tip", () => {
  const clock = makeClock();
  const events = [];
  const sm = createFastTipState({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onShow: (t) => events.push(["show", t]),
    onHide: () => events.push(["hide"]),
  });

  sm.enter("btnA");
  clock.advance(100);
  sm.leave("btnA");
  clock.advance(500);
  assert.deepEqual(events, []);
  assert.equal(sm.state().visible, false);
});

test("fast-tip state machine: hides immediately on leave, click, Escape, and scroll", () => {
  for (const action of ["leave", "click", "escape", "scroll"]) {
    const clock = makeClock();
    const events = [];
    const sm = createFastTipState({
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onShow: (t) => events.push(["show", t]),
      onHide: () => events.push(["hide"]),
    });

    sm.enter("btnA");
    clock.advance(TIP_DELAY_MS);
    assert.equal(sm.state().visible, true);

    if (action === "leave") sm.leave("btnA");
    else sm[action]();

    assert.equal(sm.state().visible, false, action);
    assert.deepEqual(events, [["show", "btnA"], ["hide"]], action);

    // Click, escape, and scroll also clear warm state so the next enter waits 250 ms.
    if (action !== "leave") {
      sm.enter("btnB");
      assert.equal(sm.state().visible, false, `${action} resets warm state`);
    }
  }
});

test("fast-tip state machine: keyboard focus shows immediately and blur hides immediately", () => {
  const clock = makeClock();
  const events = [];
  const sm = createFastTipState({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onShow: (t) => events.push(["show", t]),
    onHide: () => events.push(["hide"]),
  });

  sm.focus("btnA");
  assert.equal(sm.state().visible, true);
  assert.equal(sm.state().target, "btnA");
  assert.deepEqual(events, [["show", "btnA"]]);

  sm.focus("btnB");
  assert.equal(sm.state().target, "btnB");
  assert.deepEqual(events, [["show", "btnA"], ["show", "btnB"]]);

  sm.blur("btnA"); // stale blur from previous button does not hide btnB
  assert.equal(sm.state().visible, true);

  sm.blur("btnB");
  assert.equal(sm.state().visible, false);
  assert.deepEqual(events.at(-1), ["hide"]);
});

test("placeFastTip positions above by default and flips below or sideways when there is no room", () => {
  const viewport = { width: 1000, height: 700 };
  const tip = { width: 160, height: 40 };

  // Plenty of room above -> sits above, horizontally centred.
  const above = placeFastTip({ anchor: { left: 480, top: 620, width: 40, height: 30 }, tip, viewport });
  assert.equal(above.side, "top");
  assert.equal(above.top, 620 - 8 - 40);
  assert.equal(above.left, 480 + 20 - 80);

  // Near top edge -> flips below.
  const below = placeFastTip({ anchor: { left: 480, top: 10, width: 40, height: 30 }, tip, viewport });
  assert.equal(below.side, "bottom");
  assert.equal(below.top, 40 + 8);

  // Very short viewport where neither top nor bottom fits -> flips sideways.
  const sideways = placeFastTip({
    anchor: { left: 300, top: 20, width: 40, height: 40 },
    tip,
    viewport: { width: 1000, height: 80 },
  });
  assert.equal(sideways.side, "left");
  assert.equal(sideways.left, 300 - 8 - 160);

  // Left side preferred (edge tab on right edge of viewport) -> sits to the left of the tab.
  const left = placeFastTip({
    anchor: { left: 972, top: 300, width: 28, height: 80 },
    tip,
    viewport,
    side: "left",
  });
  assert.equal(left.side, "left");
  assert.equal(left.left, 972 - 8 - 160);

  // Clamped inside left margin when near left edge.
  const clamped = placeFastTip({ anchor: { left: 4, top: 620, width: 30, height: 30 }, tip, viewport });
  assert.equal(clamped.left, 8);
});

test("createFastTip renders name, kbd shortcut, description, manages aria-describedby, removes native title, and cleans up", () => {
  const doc = new FakeDoc();
  const clock = makeClock();
  const tip = createFastTip({ doc, setTimer: clock.setTimer, clearTimer: clock.clearTimer });

  const btn = doc.createElement("button");
  btn.title = "Old native title";
  btn.setAttribute("title", "Old native title");
  btn.setAttribute("aria-label", "Region (Shift+Alt+R)");
  btn.getBoundingClientRect = () => ({ left: 400, top: 600, right: 440, bottom: 630, width: 40, height: 30 });
  doc.body.append(btn);

  const beforeDocListeners = countListeners(doc);
  const detach = tip.attach(btn, {
    name: "Region",
    shortcut: "Shift+Alt+R",
    hint: "Mark an area to reference from a block",
  });

  assert.equal(btn.title, "", "native title stripped on attach");
  assert.equal(btn.getAttribute("title"), null);
  assert.equal(btn.getAttribute("aria-label"), "Region (Shift+Alt+R)");

  // Hover + delay shows tooltip and sets aria-describedby.
  fire(btn, "pointerenter");
  clock.advance(TIP_DELAY_MS);
  assert.ok(tip.el && !tip.el.hidden);
  assert.equal(btn.getAttribute("aria-describedby"), tip.id);
  assert.equal(tip.el.findAll("plexus-fast-tip-name")[0].textContent, "Region");
  assert.equal(tip.el.findAll("plexus-fast-tip-kbd")[0].textContent, "Shift+Alt+R");
  assert.equal(tip.el.findAll("plexus-fast-tip-desc")[0].textContent, "Mark an area to reference from a block");

  // Escape hides tooltip and removes aria-describedby.
  fire(doc, "keydown", { key: "Escape" });
  assert.equal(tip.el.hidden, true);
  assert.equal(btn.getAttribute("aria-describedby"), null);

  // Focus shows immediately, scroll hides immediately.
  fire(btn, "focus");
  assert.equal(tip.el.hidden, false);
  fire(doc, "scroll");
  assert.equal(tip.el.hidden, true);

  detach();
  tip.dispose();
  assert.equal(tip.el, null);
  assert.equal(countListeners(doc), beforeDocListeners, "all listeners cleaned up");
});

test("acquireFastTip shares one instance per document and disposes it when the last consumer releases", () => {
  const doc = new FakeDoc();
  const a = acquireFastTip(doc);
  const b = acquireFastTip(doc);
  assert.equal(a.tip, b.tip, "same shared fast-tip instance for one document");

  const btn = doc.createElement("button");
  doc.body.append(btn);
  a.tip.attach(btn, { name: "Tools" });
  fire(btn, "focus");
  assert.equal(doc.body.findAll("plexus-fast-tip").length, 1);

  a.release();
  assert.equal(doc.body.findAll("plexus-fast-tip").length, 1, "still alive while second consumer holds it");

  b.release();
  assert.equal(doc.body.findAll("plexus-fast-tip").length, 0, "disposed when last consumer releases");
});
