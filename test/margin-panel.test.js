import assert from "node:assert/strict";
import test from "node:test";

import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { openMarginPanel } from "../src/view/margin-panel.js";

const ROWS = [
  { text: "Green tea is steeped for two minutes", fill: "#ffd400", ticked: true },
  { text: "Water just off the boil scalds the leaves", fill: "#4da3ff", ticked: false },
];

test("the panel shows a swatch, a tick, the first words and a label field per highlight, with recent labels offered", () => {
  const doc = new FakeDoc();
  const panel = openMarginPanel({ doc, rows: ROWS, recent: ["supports", "contradicts"] });
  const root = panel.el;
  assert.equal(root.parentNode, doc.body);
  assert.equal(root.findAll("plexus-margin-row").length, 2);
  const swatches = root.findAll("plexus-margin-swatch");
  assert.deepEqual(swatches.map((s) => s.style.backgroundColor), ["#ffd400", "#4da3ff"]);
  assert.deepEqual(root.findAll("plexus-margin-text").map((t) => t.textContent), ROWS.map((r) => r.text));
  const labels = root.findAll("plexus-margin-label");
  assert.deepEqual(labels.map((l) => [l.value, l.disabled]), [["about", false], ["about", true]], "an unticked row's label waits");
  const list = root.children.find((c) => c.tag === "datalist");
  assert.deepEqual(list.children.map((o) => o.value), ["supports", "contradicts"]);
  assert.equal(labels[0].getAttribute("list"), list.id);
  panel.close();
  assert.equal(root.parentNode, null);
});

test("submit hands back pick_i and label_i; a thrown message stays in the panel; Escape closes", async () => {
  const doc = new FakeDoc();
  const got = [];
  let closed = 0;
  const panel = openMarginPanel({
    doc, rows: ROWS,
    onSubmit: (values) => { got.push(values); if (values.label_0 === "bad::") throw new Error("Label refused"); },
    onClose: () => { closed += 1; },
  });
  const [tick0, tick1] = panel.el.findAll("plexus-margin-tick");
  const [label0, label1] = panel.el.findAll("plexus-margin-label");
  label0.value = "bad::";
  await panel.submit();
  assert.equal(panel.isOpen(), true);
  assert.equal(panel.el.findAll("plexus-form-error")[0].textContent, "Label refused");
  label0.value = "supports";
  tick1.checked = true;
  fire(tick1, "change");
  assert.equal(label1.disabled, false);
  label1.value = "about";
  await panel.submit();
  assert.deepEqual(got.at(-1), { pick_0: true, label_0: "supports", pick_1: true, label_1: "about" });
  assert.equal(panel.isOpen(), false);
  assert.equal(closed, 1);
  assert.equal(tick0.checked, true);

  const again = openMarginPanel({ doc, rows: ROWS, onClose: () => { closed += 1; } });
  const e = fire(again.el, "keydown", { key: "Escape" });
  assert.equal(e.defaultPrevented, true);
  assert.equal(again.isOpen(), false);
});
