import assert from "node:assert/strict";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { sceneRevision } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });

function setup({ open = "draw00001", elements = [rect("a"), rect("b", 200)], selection = [], guardResult = true, saved = {}, extra = {}, mirror = false } = {}) {
  let scene = elements;
  const writes = [];
  const snaps = [];
  const app = {
    getSceneElementsIncludingDeleted: () => scene,
  };
  const scenes = {
    activeApp: () => (open ? app : null),
    activeUid: () => open,
    measure: (t, s) => t.length * s * 0.5,
    beforeBulk: (a, uid, label) => snaps.push([uid, label]),
  };
  const guard = {
    guardedWrite: (a, opts) => {
      writes.push(opts);
      if (!guardResult) return false;
      scene = opts.next;
      return true;
    },
  };
  const native = { selectedElementIds: () => selection };
  const host = {
    drawing: (uid) => (saved[uid] ? { elements: saved[uid], editTime: 77 } : null),
    blockInfo: () => ({ pageTitle: "Plant map" }),
    pageUidByTitle: (t) => (t === "Plant map" ? "page00001" : null),
    pageTitleOf: (u) => (u === "page00001" ? "Plant map" : null),
    drawingsOn: (u) => (u === "page00001" ? ["d1", "d2"] : []),
  };
  const rows = [["old", "p1", "Old page", 10], ["new", "p2", "New page", 20]];
  const api = { data: { q: () => rows } };
  const ran = [];
  const publicApi = {
    commands: () => [{ id: "pack.arrows.reverse", label: "Reverse arrows", group: "Arrows" }],
    run: async (id, opts) => { ran.push([id, opts]); return { ok: true }; },
    thumbnail: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    scene: () => ({ exportSvg: async (ids) => `<svg data-ids="${(ids || []).join(",")}"></svg>` }),
  };
  let t = 1000;
  const tools = Object.fromEntries(createAgentTools({ host, publicApi, api, scenes, guard, native, now: () => t++, sleep: async () => {}, saveWaitMs: 300, ...extra }).map((tool) => [tool.name, tool]));
  return { tools, writes, snaps, ran, setOpen: (u) => { open = u; }, get scene() { return scene; } };
}

test("tool list, read-only flags and JSON-schema parameters", async () => {
  const { tools } = setup();
  assert.deepEqual(Object.keys(tools), ["px_list_drawings", "px_read_scene", "px_describe", "px_revision", "px_apply", "px_get_selection", "px_list_commands", "px_run_command", "px_export_image", "px_status", "px_create_drawing", "px_draw_graph", "px_mindmap", "px_check_layout", "px_inspect_library", "px_guide", "px_open_drawing", "px_find_icons", "px_result", "px_shape_requests", "px_library_add", "px_look", "px_send_region", "px_render_ref"]);
  for (const tool of Object.values(tools)) {
    assert.equal(tool.parameters.type, "object");
    assert.equal(typeof tool.execute, "function");
    assert.ok(tool.description.length > 0 && tool.description.length <= 200, tool.name);
  }
  assert.deepEqual(Object.values(tools).filter((t) => !t.readOnly).map((t) => t.name), ["px_apply", "px_run_command", "px_create_drawing", "px_draw_graph", "px_mindmap", "px_open_drawing", "px_library_add", "px_send_region"]);
});

test("px_list_drawings lists the graph newest first, or one page with element counts", async () => {
  const { tools } = setup({ saved: { d1: [rect("x"), rect("y", 0, 0, { isDeleted: true })] } });
  const all = tools.px_list_drawings.execute({ limit: 1 });
  assert.equal(all.ok, true);
  assert.deepEqual(all.drawings, [{ uid: "new", pageTitle: "New page", pageUid: "p2", updated: 20 }]);
  assert.equal(all.truncated, true);
  const page = tools.px_list_drawings.execute({ page: "Plant map" });
  assert.deepEqual(page.drawings, [{ uid: "d1", pageTitle: "Plant map", pageUid: "page00001", elementCount: 1, updated: 77 }, { uid: "d2", pageTitle: "Plant map", pageUid: "page00001" }]);
  assert.equal(tools.px_list_drawings.execute({ page: "page00001" }).drawings.length, 2);
  assert.equal(tools.px_list_drawings.execute({ page: "Nowhere" }).ok, false);
});

test("px_read_scene reads the open drawing live and a closed one from saved props", async () => {
  const { tools, scene } = setup({ selection: ["b"], saved: { closed001: [rect("z")] } });
  const live = tools.px_read_scene.execute({});
  assert.equal(live.ok, true);
  assert.equal(live.open, true);
  assert.equal(live.uid, "draw00001");
  assert.equal(live.revision, sceneRevision(scene));
  assert.deepEqual(live.elements.map((e) => e.id), ["a", "b"]);
  const sel = tools.px_read_scene.execute({ selectionOnly: true });
  assert.deepEqual(sel.elements.map((e) => e.id), ["b"]);
  const closed = tools.px_read_scene.execute({ uid: "closed001" });
  assert.equal(closed.open, false);
  assert.deepEqual(closed.elements.map((e) => e.id), ["z"]);
  assert.equal(tools.px_read_scene.execute({ uid: "closed001", selectionOnly: true }).ok, false);
  assert.equal(tools.px_read_scene.execute({ uid: "missing01" }).ok, false);
  assert.equal(setup({ open: null }).tools.px_read_scene.execute({}).ok, false);
});

test("px_revision matches px_read_scene", async () => {
  const { tools } = setup();
  const r = tools.px_revision.execute({});
  assert.equal(r.revision, tools.px_read_scene.execute({}).revision);
  assert.equal(r.count, 2);
});

test("px_apply writes once, snapshots first, selects what it made and returns a receipt", async () => {
  const ctx = setup();
  const { tools } = ctx;
  const rev = tools.px_revision.execute({}).revision;
  const out = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "req-1", ops: [{ op: "add", element: { id: "m", type: "rectangle", x: 0, y: 100, label: "Mixer" } }, { op: "update", id: "a", set: { backgroundColor: "#a5d8ff" } }] });
  assert.equal(out.ok, true);
  assert.equal(ctx.writes.length, 1);
  assert.deepEqual(ctx.snaps, [["draw00001", "before Agent apply"]]);
  assert.equal(ctx.writes[0].label, "Agent apply");
  assert.equal(ctx.writes[0].captureUpdate, "IMMEDIATELY");
  assert.deepEqual(Object.keys(ctx.writes[0].appState.selectedElementIds), [out.created[0].id]);
  assert.equal(out.created[0].clientId, "m");
  assert.deepEqual(out.updated, ["a"]);
  assert.deepEqual(out.receipt, { requestId: "req-1", at: 1000, applied: true, saved: "unknown", counts: { created: 1, updated: 1, deleted: 0 } });
  assert.equal(out.applied, true);
  assert.equal(out.saved, "unknown");
  assert.equal(out.revision, sceneRevision(ctx.scene));
  assert.notEqual(out.revision, rev);
});

test("px_apply replays a duplicate requestId without writing and refuses it for different ops", async () => {
  const ctx = setup();
  const { tools } = ctx;
  const rev = tools.px_revision.execute({}).revision;
  const ops = [{ op: "move", id: "a", dx: 10, dy: 0 }];
  const first = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "same", ops });
  const again = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "same", ops });
  assert.equal(ctx.writes.length, 1);
  assert.equal(again.replayed, true);
  assert.deepEqual(again.receipt, first.receipt);
  const other = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "same", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  assert.equal(other.ok, false);
  assert.equal(ctx.writes.length, 1);
});

test("px_apply refuses a stale revision, invalid ops, bad request ids and closed drawings without writing", async () => {
  const ctx = setup();
  const { tools } = ctx;
  const rev = tools.px_revision.execute({}).revision;
  const stale = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: "deadbeef", requestId: "r1", ops: [{ op: "move", id: "a", dx: 1, dy: 1 }] });
  assert.deepEqual([stale.ok, stale.error, stale.revision], [false, "stale", rev]);
  const invalid = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "r2", ops: [{ op: "move", id: "a", dx: 1, dy: 1 }, { op: "delete", id: "nope" }] });
  assert.equal(invalid.error, "invalid");
  assert.equal(invalid.errors[0].index, 1);
  assert.equal((await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "bad id!", ops: [] })).ok, false);
  assert.equal((await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "", ops: [] })).ok, false);
  const other = await tools.px_apply.execute({ uid: "other0001", expectedRevision: rev, requestId: "r3", ops: [{ op: "move", id: "a", dx: 1, dy: 1 }] });
  assert.equal(other.error, "not-open");
  assert.equal(ctx.writes.length, 0);
  const closed = await setup({ open: null }).tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "r4", ops: [{ op: "move", id: "a", dx: 1, dy: 1 }] });
  assert.equal(closed.error, "not-open");
  const retry = await tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "r1", ops: [{ op: "move", id: "a", dx: 1, dy: 1 }] });
  assert.equal(retry.ok, true, "a refused request id can be used again");
});

test("px_apply reports a guard refusal and stores no receipt", async () => {
  const ctx = setup({ guardResult: false });
  const rev = ctx.tools.px_revision.execute({}).revision;
  const out = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "g", ops: [{ op: "delete", id: "a" }] });
  assert.deepEqual([out.ok, out.error], [false, "refused"]);
  assert.equal(ctx.writes.length, 1);
});

test("px_apply keeps at most 50 receipts", async () => {
  const ctx = setup();
  for (let i = 0; i < 51; i++) {
    const rev = ctx.tools.px_revision.execute({}).revision;
    assert.equal((await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: `q${i}`, ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] })).ok, true);
  }
  const rev = ctx.tools.px_revision.execute({}).revision;
  const first = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "q0", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  assert.equal(first.replayed, undefined, "the oldest receipt was dropped");
  const last = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: "x", requestId: "q50", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  assert.equal(last.replayed, true);
});

test("px_get_selection returns the packet with bounds and page title", async () => {
  const { tools } = setup({ selection: ["a"] });
  const out = tools.px_get_selection.execute({});
  assert.equal(out.ok, true);
  assert.equal(out.drawingUid, "draw00001");
  assert.equal(out.pageTitle, "Plant map");
  assert.deepEqual(out.selection.map((e) => e.id), ["a"]);
  assert.deepEqual(out.bounds, { x: 0, y: 0, width: 100, height: 50 });
  assert.equal(setup({ open: null }).tools.px_get_selection.execute({}).ok, false);
});

test("px_list_commands and px_run_command wrap RoamPlexus.commands and run", async () => {
  const { tools, ran } = setup();
  assert.equal(tools.px_list_commands.execute({}).commands[0].id, "pack.arrows.reverse");
  const ran1 = await tools.px_run_command.execute({ uid: "draw00001", id: "pack.arrows.reverse", answers: [{ a: 1 }] });
  assert.deepEqual([ran1.ok, ran1.uid], [true, "draw00001"]);
  assert.deepEqual(ran, [["pack.arrows.reverse", { answers: [{ a: 1 }] }]]);
  assert.equal((await tools.px_run_command.execute({ uid: "draw00001" })).ok, false);
});

test("px_export_image returns a PNG data URL of the saved drawing or the SVG of the open one", async () => {
  const { tools } = setup({ selection: ["b"] });
  const png = await tools.px_export_image.execute({ format: "png", maxWidth: 5000 });
  assert.equal(png.ok, true);
  assert.equal(png.dataUrl, "data:image/png;base64,iVBORw==");
  assert.equal(png.maxWidth, 2000);
  assert.equal((await tools.px_export_image.execute({ format: "png", selectionOnly: true })).ok, false);
  const svg = await tools.px_export_image.execute({ format: "svg", selectionOnly: true });
  assert.equal(svg.svg, '<svg data-ids="b"></svg>');
  assert.equal((await tools.px_export_image.execute({ format: "gif" })).ok, false);
  const none = setup({ selection: [] });
  assert.equal((await none.tools.px_export_image.execute({ format: "svg", selectionOnly: true })).ok, false);
});

test("px_list_commands filters by query and group and reports total and truncated", async () => {
  const { tools } = setup();
  const all = tools.px_list_commands.execute({});
  assert.deepEqual([all.count, all.total, all.truncated], [1, 1, false]);
  assert.equal(tools.px_list_commands.execute({ query: "REVERSE arr" }).count, 1);
  assert.equal(tools.px_list_commands.execute({ query: "reverse nothing" }).count, 0);
  assert.equal(tools.px_list_commands.execute({ query: "pack.arrows" }).count, 1);
  assert.equal(tools.px_list_commands.execute({ group: "arrows" }).count, 1);
  assert.equal(tools.px_list_commands.execute({ group: "Align" }).count, 0);
});

test("px_list_commands carries interactive rows and px_run_command passes on the refusal", async () => {
  const cmds = [{ id: "plain", label: "Plain", group: "G" }, { id: "ask", label: "Ask", group: "G", interactive: true }];
  const publicApi = {
    commands: () => cmds,
    run: async (id, opts) => (id === "ask" && Array.isArray(opts?.answers) ? { ok: false, error: "This command needs a person" } : { ok: true }),
  };
  const scenes = { activeApp: () => ({ getSceneElementsIncludingDeleted: () => [] }), activeUid: () => "draw00001" };
  const tools = Object.fromEntries(createAgentTools({ publicApi, scenes }).map((t) => [t.name, t]));
  const rows = tools.px_list_commands.execute({}).commands;
  assert.equal(rows[0].interactive, undefined);
  assert.equal("interactive" in rows[0], false);
  assert.equal(rows[1].interactive, true);
  const refused = await tools.px_run_command.execute({ uid: "draw00001", id: "ask" });
  assert.deepEqual([refused.ok, refused.error, refused.code], [false, "This command needs a person", "NEEDS_PERSON"]);
  assert.match(refused.recover, /person/);
  assert.equal((await tools.px_run_command.execute({ uid: "draw00001", id: "plain" })).ok, true);
  assert.match(tools.px_list_commands.description, /interactive: true need a person/);
});

test("px_list_commands limit truncates", async () => {
  const cmds = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, label: `Cmd ${i}`, group: "G" }));
  const tools = Object.fromEntries(createAgentTools({ publicApi: { commands: () => cmds } }).map((t) => [t.name, t]));
  const out = tools.px_list_commands.execute({ limit: 2 });
  assert.deepEqual([out.count, out.total, out.truncated], [2, 5, true]);
});

test("px_apply adds an arrow from start and end alone in one write", async () => {
  const ctx = setup();
  const rev = ctx.tools.px_revision.execute({}).revision;
  const out = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "arrow1", ops: [{ op: "add", element: { type: "arrow", id: "AG3", start: "a", end: "b", label: "feeds" } }] });
  assert.equal(out.ok, true);
  assert.equal(ctx.writes.length, 1);
  const arrow = ctx.scene.find((el) => el.id === out.created[0].id);
  assert.equal(arrow.startBinding.elementId, "a");
  assert.equal(arrow.endBinding.elementId, "b");
});

test("stale revision with valid ops writes nothing and returns the current revision", async () => {
  const ctx = setup();
  const rev = ctx.tools.px_revision.execute({}).revision;
  const out = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: "00000000", requestId: "s1", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0 } }] });
  assert.deepEqual([out.ok, out.error, out.revision], [false, "stale", rev]);
  assert.equal(ctx.writes.length, 0);
  assert.equal(ctx.snaps.length, 0);
});

test("a repeated requestId returns the first receipt even after the scene changed", async () => {
  const ctx = setup();
  const rev = ctx.tools.px_revision.execute({}).revision;
  const ops = [{ op: "move", id: "a", dx: 5, dy: 0 }];
  const first = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "rp", ops });
  await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: first.revision, requestId: "other", ops: [{ op: "move", id: "b", dx: 5, dy: 0 }] });
  assert.equal(ctx.writes.length, 2);
  const again = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "rp", ops });
  assert.equal(again.replayed, true);
  assert.deepEqual(again.receipt, first.receipt);
  assert.equal(again.revision, first.revision);
  assert.equal(ctx.writes.length, 2);
});

test("many ops are one guarded write and one snapshot", async () => {
  const ctx = setup();
  const rev = ctx.tools.px_revision.execute({}).revision;
  const ops = [
    { op: "add", element: { type: "rectangle", x: 0, y: 200 } },
    { op: "add", element: { type: "ellipse", x: 200, y: 200 } },
    { op: "move", id: "a", dx: 1, dy: 1 },
    { op: "update", id: "b", set: { backgroundColor: "#a5d8ff" } },
    { op: "delete", id: "a" },
  ];
  assert.equal((await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "multi", ops })).ok, true);
  assert.equal(ctx.writes.length, 1);
  assert.equal(ctx.snaps.length, 1);
});

test("one invalid op writes nothing and every invalid entry is reported with its index", async () => {
  const ctx = setup();
  const rev = ctx.tools.px_revision.execute({}).revision;
  const out = await ctx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "inv", ops: [
    { op: "move", id: "a", dx: 1, dy: 0 },
    { op: "delete", id: "nope" },
    { op: "move", id: "b", dx: 1, dy: 0 },
    { op: "add", element: { type: "blob", x: 0, y: 0 } },
  ] });
  assert.equal(out.ok, false);
  assert.deepEqual(out.errors.map((e) => e.index), [1, 3]);
  assert.equal(ctx.writes.length, 0);
});

test("px_run_command always passes an answers array so nothing opens", async () => {
  const { tools, ran } = setup();
  await tools.px_run_command.execute({ uid: "draw00001", id: "pack.arrows.reverse" });
  assert.deepEqual(ran[0], ["pack.arrows.reverse", { answers: [] }]);
  await tools.px_run_command.execute({ uid: "draw00001", id: "pack.arrows.reverse", answers: "nope" });
  assert.deepEqual(ran[1][1], { answers: [] });
  assert.ok(tools.px_run_command.description.length <= 200);
});

test("px_apply fingerprints the resolved drawing, so the same requestId on another drawing is not a replay", async () => {
  const s = setup({ open: "draw00001" });
  const ops = [{ op: "select", ids: ["a"] }];
  const first = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "req-1", ops });
  assert.equal(first.ok, true);
  s.setOpen("draw00002");
  const second = await s.tools.px_apply.execute({ uid: "draw00002", expectedRevision: sceneRevision(s.scene), requestId: "req-1", ops });
  assert.notEqual(second.replayed, true);
  assert.equal(second.ok, false);
  assert.match(second.error, /different/);
  assert.equal(s.writes.length, 1);
});
