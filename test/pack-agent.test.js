import assert from "node:assert/strict";
import test from "node:test";

import { sceneRevision } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";
import * as agent from "../src/packs/agent.js";

const rect = (id, x = 0, y = 0) => baseElement(id, "rectangle", x, y, 100, 50);

function setup({ editor = true, selection = ["a"], clipboard = "ok" } = {}) {
  const els = [rect("a"), { ...baseElement("t", "text", 0, 0, 10, 10), text: "Hi", originalText: "Hi", containerId: "a" }, rect("b", 300)];
  const toasts = [];
  const copied = [];
  let wrote = false;
  const app = {};
  const writeText = clipboard === "ok" ? async (text) => { copied.push(text); } : clipboard === "fails" ? async () => { throw new Error("denied"); } : undefined;
  const env = {
    win: { navigator: { clipboard: writeText ? { writeText } : undefined } },
    host: { blockInfo: () => ({ pageTitle: "Plant map" }) },
    need: () => (editor ? { app, drawingUid: "draw00001" } : null),
    all: () => els,
    selectedIds: () => selection,
    toast: (m, o) => toasts.push(o ? [m, o] : m),
    apply: () => { wrote = true; },
    insert: () => { wrote = true; },
  };
  const rows = Object.fromEntries(agent.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, copied, els, wrote: () => wrote };
}

test("the pack has two rows with plain labels", () => {
  const { rows } = setup();
  assert.equal(agent.id, "agent");
  assert.equal(agent.group, "Agent");
  assert.deepEqual(Object.values(rows).map((r) => r.label), ["Copy selection for agent", "Agent instructions"]);
});

test("Copy selection for agent copies the JSON packet with labels, bounds and revision", async () => {
  const ctx = setup();
  await ctx.rows["copy-selection"].run({});
  assert.deepEqual(ctx.toasts, ["Copied 2 elements for an agent"]);
  const packet = JSON.parse(ctx.copied[0]);
  assert.equal(packet.drawingUid, "draw00001");
  assert.equal(packet.pageTitle, "Plant map");
  assert.equal(packet.revision, sceneRevision(ctx.els));
  assert.deepEqual(packet.selection.map((e) => e.id), ["a", "t"]);
  assert.equal(packet.selection[0].label, "Hi");
  assert.deepEqual(packet.bounds, { x: 0, y: 0, width: 100, height: 50 });
  assert.equal(ctx.wrote(), false);
});

test("Copy selection for agent: no editor, nothing selected, no clipboard, failed copy", async () => {
  const none = setup({ editor: false });
  await none.rows["copy-selection"].run({});
  assert.deepEqual(none.toasts, []);
  const empty = setup({ selection: [] });
  await empty.rows["copy-selection"].run({});
  assert.deepEqual(empty.toasts, ["Select something first"]);
  assert.deepEqual(empty.copied, []);
  const noClip = setup({ clipboard: "missing" });
  await noClip.rows["copy-selection"].run({});
  assert.deepEqual(noClip.toasts, [["Clipboard is not available", { kind: "error" }]]);
  const fails = setup({ clipboard: "fails" });
  const warn = console.warn;
  console.warn = () => {};
  try { await fails.rows["copy-selection"].run({}); } finally { console.warn = warn; }
  assert.deepEqual(fails.toasts, [["Could not copy to the clipboard", { kind: "error" }]]);
});

test("Agent instructions copies the guide listing every tool and the revision loop", async () => {
  const ctx = setup({ editor: false });
  await ctx.rows.instructions.run({});
  assert.deepEqual(ctx.toasts, ["Copied agent instructions"]);
  const text = ctx.copied[0];
  for (const name of ["px_list_drawings", "px_read_scene", "px_revision", "px_get_selection", "px_apply", "px_export_image", "px_list_commands", "px_run_command", "px_list_regions", "px_get_region"]) {
    assert.ok(text.includes(name), name);
  }
  assert.match(text, /expectedRevision/);
  assert.match(text, /requestId/);
  const lines = text.split("\n").length;
  assert.ok(lines >= 20 && lines <= 35, `${lines} lines`);
});
