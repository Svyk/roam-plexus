// Connectors pack: join shapes with bound arrows and tidy the arrows that already exist.
import { bump, replaceById, selectionUnits } from "../model/elements.js";
import {
  TIDY_GAP, arrowLabelPosition, branchLines, buildConnections, chainPairs, connectionPoint, curvedPatch, cycleHeads,
  elbowPatch, hubPairs, nextStep, orderedShapes, reaimArrow, straightPatch,
} from "../model/connector-tools.js";

export const id = "connectors";
export const group = "Arrows";

const remembered = new Map();
const memo = (key, fallback) => ({ ...fallback, ...(remembered.get(key) ?? {}) });

const KINDS = ["straight", "curved", "elbow"];
const HEADS = ["end", "both", "none"];
const LAYOUTS = ["chain", "hub"];
const ORDERS = ["selection", "x", "y"];
const DIRS = ["right", "down", "left", "up"];

const unlocked = (list) => list.filter((el) => !el.locked);

// Bound text of the changed arrows follows the new path.
function labelPatches(live, changed) {
  const out = new Map();
  for (const text of live) {
    if (text.type !== "text" || !text.containerId) continue;
    const arrow = changed.get(text.containerId);
    if (!arrow || arrow.type !== "arrow") continue;
    const pos = arrowLabelPosition(arrow, text);
    if (pos) out.set(text.id, bump(text, pos));
  }
  return out;
}

// Writes bumped patches for the given ids. patches: Map id -> patch object.
function writePatches(env, editor, label, patches, select) {
  return env.apply(editor, label, (current) => {
    const live = current.filter((el) => !el.isDeleted);
    const changed = new Map();
    for (const el of live) if (patches.has(el.id)) changed.set(el.id, bump(el, patches.get(el.id)));
    for (const [tid, t] of labelPatches(live, changed)) changed.set(tid, t);
    return replaceById(current, changed);
  }, select ? { select } : {});
}

function connectSelection(env, editor, opts) {
  const app = editor.app;
  const ids = env.selectedIds(app);
  const units = selectionUnits(env.all(app), ids);
  const shapes = orderedShapes(units, { order: opts.order, selectionIds: ids });
  if (shapes.length < 2) { env.toast("Select two or more shapes first"); return; }
  const pairs = opts.layout === "hub" ? hubPairs(shapes.length) : chainPairs(shapes.length);
  const built = buildConnections(shapes, pairs, { kind: opts.kind, heads: opts.heads }, env.newId);
  if (!built.arrows.length) { env.toast("No room for an arrow between these shapes"); return; }
  const label = built.arrows.length === 1 ? "Connect shapes" : `Connect ${built.arrows.length + 1} shapes`;
  env.apply(editor, label, (current) => {
    const changed = new Map();
    for (const el of current) {
      const bound = built.bound.get(el.id);
      if (bound && !el.isDeleted) changed.set(el.id, bump(el, { boundElements: bound }));
    }
    return replaceById(current, changed, built.arrows);
  }, { select: built.arrows.map((a) => a.id) });
  if (built.skipped) env.toast(`${built.skipped} pair${built.skipped === 1 ? "" : "s"} had no room for an arrow`);
}

const oneOf = (list, v, fallback) => (list.includes(v) ? v : fallback);

function convertCommand(env, label, makePatch, hint) {
  const editor = env.need();
  if (!editor) return;
  const els = unlocked(env.selected(editor.app, { groups: true, boundText: false })).filter((el) => el.type === "arrow" || el.type === "line");
  if (!els.length) return env.toast(hint);
  const byId = new Map(env.live(editor.app).map((el) => [el.id, el]));
  const patches = new Map();
  for (const el of els) {
    const p = makePatch(el, byId);
    if (p) patches.set(el.id, p);
  }
  if (!patches.size) return env.toast("Nothing to change");
  writePatches(env, editor, label, patches, [...patches.keys()]);
}

export function commands(env) {
  return [
    {
      id: "connect",
      label: "Connect shapes",
      keywords: ["arrow", "link", "join", "between", "chain"],
      when: { min: 2 },
      hint: "Joins the selected shapes with arrows in order",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        connectSelection(env, editor, { kind: "straight", heads: "end", layout: "chain", order: "selection" });
      },
    },
    {
      id: "connectOptions",
      label: "Connect shapes…",
      keywords: ["arrow", "link", "join", "elbow", "curved", "hub", "chain"],
      when: { min: 2 },
      hint: "Joins shapes with arrows, choosing type and layout",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const selected = selectionUnits(env.all(editor.app), env.selectedIds(editor.app));
        if (selected.length < 2) return env.toast("Select two or more shapes first");
        const last = memo("connectOptions", { kind: "straight", heads: "end", layout: "chain", order: "selection" });
        const values = await env.form({
          title: "Connect shapes",
          submitLabel: "Connect",
          fields: [
            { key: "kind", label: "Arrow type", type: "select", value: last.kind, options: [{ value: "straight", label: "Straight" }, { value: "curved", label: "Curved" }, { value: "elbow", label: "Elbow" }] },
            { key: "heads", label: "Arrowheads", type: "select", value: last.heads, options: [{ value: "end", label: "End" }, { value: "both", label: "Both" }, { value: "none", label: "None" }] },
            { key: "layout", label: "Layout", type: "select", value: last.layout, options: [{ value: "chain", label: "Chain (each to the next)" }, { value: "hub", label: "Hub (first to all others)" }] },
            { key: "order", label: "Order", type: "select", value: last.order, options: [{ value: "selection", label: "Selection order" }, { value: "x", label: "Left to right" }, { value: "y", label: "Top to bottom" }] },
          ],
        });
        if (!values) return;
        const opts = {
          kind: oneOf(KINDS, values.kind, "straight"), heads: oneOf(HEADS, values.heads, "end"),
          layout: oneOf(LAYOUTS, values.layout, "chain"), order: oneOf(ORDERS, values.order, "selection"),
        };
        remembered.set("connectOptions", opts);
        connectSelection(env, editor, opts);
      },
    },
    {
      id: "connectionPoint",
      label: "Add connection point",
      keywords: ["bullet", "dot", "anchor", "text"],
      when: { min: 1, types: ["text"] },
      hint: "Adds a dot after each text to attach arrows to",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const texts = unlocked(env.selected(editor.app, { groups: false, boundText: false })).filter((el) => el.type === "text" && !el.containerId);
        if (!texts.length) return env.toast("Select a text first");
        const made = texts.map((t) => ({ t, made: connectionPoint(t, env.newId(), env.newId) })).filter((m) => m.made);
        if (!made.length) return env.toast("Nothing to add");
        const patches = new Map(made.map((m) => [m.t.id, m.made.textPatch]));
        env.apply(editor, "Add connection point", (current) =>
          replaceById(current, new Map(current.filter((el) => patches.has(el.id)).map((el) => [el.id, bump(el, patches.get(el.id))])), made.map((m) => m.made.bullet)),
        { select: made.flatMap((m) => [m.t.id, m.made.bullet.id]) });
      },
    },
    {
      id: "elbow",
      label: "Make arrows elbow",
      keywords: ["orthogonal", "right angle", "square", "connector"],
      when: { min: 1, types: ["arrow", "line"] },
      hint: "Turns arrows and lines into right-angle ones",
      run: () => convertCommand(env, "Make arrows elbow", elbowPatch, "Select an arrow or line first"),
    },
    {
      id: "straight",
      label: "Make arrows straight",
      keywords: ["two points", "unbend", "simple"],
      when: { min: 1, types: ["arrow", "line"] },
      hint: "Removes bends so each arrow is one straight segment",
      run: () => convertCommand(env, "Make arrows straight", straightPatch, "Select an arrow or line first"),
    },
    {
      id: "curved",
      label: "Make arrows curved",
      keywords: ["round", "bend", "smooth"],
      when: { min: 1, types: ["arrow", "line"] },
      hint: "Rounds arrows and lines into smooth curves",
      run: () => convertCommand(env, "Make arrows curved", curvedPatch, "Select an arrow or line first"),
    },
    {
      id: "tidy",
      label: "Tidy arrow ends",
      keywords: ["normalize", "gap", "center", "aim", "bound"],
      when: { min: 1, types: ["arrow"] },
      hint: "Evens out gaps where arrows meet their shapes",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const arrows = unlocked(env.selected(editor.app, { groups: true, boundText: false })).filter((el) => el.type === "arrow" && (el.startBinding || el.endBinding));
        if (!arrows.length) return env.toast("Select an arrow that is bound to a shape first");
        const byId = new Map(env.live(editor.app).map((el) => [el.id, el]));
        const patches = new Map();
        for (const a of arrows) {
          const p = reaimArrow(a, byId, { gap: TIDY_GAP, multi: true });
          if (p) patches.set(a.id, p);
        }
        if (!patches.size) return env.toast("Arrow ends are already tidy");
        writePatches(env, editor, "Tidy arrow ends", patches, [...patches.keys()]);
      },
    },
    {
      id: "nextStep",
      label: "Add next step…",
      keywords: ["process", "flow", "box", "arrow", "continue"],
      when: { min: 1 },
      hint: "Adds a box after the selected shape, with an arrow",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const app = editor.app;
        const ids = env.selectedIds(app);
        const units = selectionUnits(env.all(app), ids);
        const reps = orderedShapes(units, { order: "selection", selectionIds: ids });
        const src = reps[reps.length - 1];
        if (!src) return env.toast("Select a shape first");
        const last = memo("nextStep", { text: "", direction: "right", gap: 80 });
        const values = await env.form({
          title: "Add next step",
          submitLabel: "Add",
          fields: [
            { key: "text", label: "Text", type: "text", value: last.text },
            { key: "direction", label: "Direction", type: "select", value: last.direction, options: [{ value: "right", label: "Right" }, { value: "down", label: "Down" }, { value: "left", label: "Left" }, { value: "up", label: "Up" }] },
            { key: "gap", label: "Gap", type: "number", value: last.gap, min: 0, max: 2000, step: 10 },
          ],
        });
        if (!values) return;
        const gap = Number(values.gap);
        if (!Number.isFinite(gap) || gap < 0) return env.toast("Gap needs a number of 0 or more");
        const direction = oneOf(DIRS, values.direction, "right");
        remembered.set("nextStep", { text: String(values.text ?? ""), direction, gap });
        const live = env.live(app);
        const srcText = live.find((el) => el.type === "text" && el.containerId === src.id) ?? null;
        const step = nextStep(src, srcText, { text: values.text ?? "", direction, gap, measure: env.measure }, env.newId);
        if (!step) return env.toast("Could not place the next step");
        env.apply(editor, "Add next step", (current) =>
          replaceById(current, new Map(current.filter((el) => el.id === src.id && !el.isDeleted).map((el) => [el.id, bump(el, { boundElements: step.srcBound })])),
            [step.box, ...(step.textEl ? [step.textEl] : []), step.arrow]),
        { select: [step.box.id] });
      },
    },
    {
      id: "branch",
      label: "Branch lines",
      keywords: ["tree", "stub", "trunk", "one to many", "fan out"],
      when: { min: 2 },
      hint: "Draws branch lines from the first shape to the rest",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const app = editor.app;
        const ids = env.selectedIds(app);
        const units = selectionUnits(env.all(app), ids);
        const reps = orderedShapes(units, { order: "selection", selectionIds: ids });
        if (reps.length < 2) return env.toast("Select a parent shape, then the shapes to branch to");
        const plan = branchLines(reps[0], reps.slice(1), env.newId);
        if (plan.error) return env.toast(plan.error);
        env.apply(editor, "Branch lines", (current) => {
          const changed = new Map();
          for (const el of current) {
            const bound = plan.bound.get(el.id);
            if (bound && !el.isDeleted) changed.set(el.id, bump(el, { boundElements: bound }));
          }
          return replaceById(current, changed, plan.elements);
        }, { select: plan.elements.map((el) => el.id) });
      },
    },
    {
      id: "cycleHeads",
      label: "Cycle arrowheads",
      keywords: ["arrowhead", "end", "start", "both", "none", "toggle"],
      when: { min: 1, types: ["arrow"] },
      hint: "Switches arrowheads between end, both and none",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const arrows = unlocked(env.selected(editor.app, { groups: true, boundText: false })).filter((el) => el.type === "arrow");
        if (!arrows.length) return env.toast("Select an arrow first");
        const patches = new Map(arrows.map((a) => [a.id, cycleHeads(a)]));
        env.apply(editor, "Cycle arrowheads", (current) =>
          replaceById(current, new Map(current.filter((el) => patches.has(el.id) && !el.isDeleted).map((el) => [el.id, bump(el, patches.get(el.id))]))));
      },
    },
    {
      id: "reaim",
      label: "Re-aim bound arrows",
      keywords: ["refresh", "reroute", "update", "move", "follow"],
      when: "any",
      hint: "Points bound arrows back at their shapes",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const app = editor.app;
        const live = env.live(app);
        const chosen = unlocked(env.selected(app, { groups: true, boundText: false }));
        const ids = new Set(chosen.map((el) => el.id));
        const arrows = live.filter((el) => el.type === "arrow" && !el.locked && (!ids.size || ids.has(el.id) || ids.has(el.startBinding?.elementId) || ids.has(el.endBinding?.elementId)));
        if (!arrows.length) return env.toast(ids.size ? "No bound arrows touch the selection" : "No arrows in this drawing");
        const byId = new Map(live.map((el) => [el.id, el]));
        const patches = new Map();
        for (const a of arrows) {
          const p = reaimArrow(a, byId, { gap: null, multi: false });
          if (p) patches.set(a.id, p);
        }
        if (!patches.size) return env.toast("Arrows already point at their shapes");
        writePatches(env, editor, "Re-aim bound arrows", patches, null);
      },
    },
  ];
}
