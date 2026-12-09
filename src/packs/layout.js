// Layout pack: lays out the selected shapes and the arrows that join them (layered, tree, radial, grid).
// A node is a shape with its bound text, or a group. Pure logic lives in model/layout-tools.js.
import { replaceById } from "../model/elements.js";
import { LAYOUT_DEFAULTS, LAYOUT_DIRECTIONS, LAYOUT_KINDS, buildGraph, parseGap, planLayout } from "../model/layout-tools.js";

export const id = "layout";
export const group = "Arrange";

// Last submitted values, kept for the next run in this session only.
const memory = new Map();
const last = () => ({ ...LAYOUT_DEFAULTS, ...(memory.get("last") ?? {}) });

const MANY = "Select two or more shapes first";
const NONE = "Select the shapes to lay out first";
const LOCKED = "Those shapes are locked";
const WHEN = { min: 2 };

const DIRECTION_LABELS = { right: "Right", down: "Down", left: "Left", up: "Up" };

export function commands(env) {
  const run = async ({ label, kind, direction, ask }) => {
    const editor = env.need();
    if (!editor) return;
    const app = editor.app;
    const ids = env.selectedIds(app);
    const count = buildGraph(env.all(app), ids).nodes.length;
    if (count < 2) return env.toast(count ? MANY : NONE);
    const prev = last();
    let opts = { ...prev, kind: kind ?? prev.kind, direction: direction ?? prev.direction };
    if (ask) {
      const values = await env.form({
        title: "Auto layout",
        submitLabel: "Lay out",
        fields: [
          { key: "kind", label: "Layout", type: "select", value: prev.kind, options: LAYOUT_KINDS },
          { key: "direction", label: "Direction", type: "select", value: prev.direction, options: LAYOUT_DIRECTIONS.map((value) => ({ value, label: DIRECTION_LABELS[value] })), hint: "Radial ignores the direction" },
          { key: "layerGap", label: "Gap between layers (px)", type: "number", value: prev.layerGap, min: 0, max: 2000 },
          { key: "nodeGap", label: "Gap between shapes (px)", type: "number", value: prev.nodeGap, min: 0, max: 2000 },
          { key: "route", label: "Route arrows", type: "checkbox", value: prev.route },
        ],
      });
      if (!values) return;
      const layerGap = parseGap(values.layerGap);
      const nodeGap = parseGap(values.nodeGap);
      if (layerGap === null || nodeGap === null) return env.toast("Gaps need a number");
      opts = { kind: values.kind, direction: values.direction, layerGap, nodeGap, route: !!values.route };
      memory.set("last", opts);
    }
    const plan = planLayout(env.all(app), ids, opts, { rootId: ids.length ? ids[ids.length - 1] : null });
    if (!plan.ok) return env.toast(plan.reason === "locked" ? LOCKED : plan.reason === "one" ? MANY : NONE);
    if (!plan.changes.size) return env.toast("Already laid out");
    env.apply(editor, label, (current) => replaceById(current, plan.changes), { select: ids });
  };

  return [
    {
      id: "auto",
      label: "Auto layout…",
      keywords: ["arrange", "layered", "tree", "radial", "grid", "graph", "flowchart", "tidy", "connections"],
      when: WHEN,
      hint: "Arranges shapes by their arrows into a tidy layout",
      run: () => run({ label: "Auto layout", ask: true }),
    },
    {
      id: "layered-right",
      label: "Layout: layered right",
      keywords: ["layout", "flowchart", "left to right", "ranks", "graph"],
      when: WHEN,
      hint: "Layers shapes left to right along their arrows",
      run: () => run({ label: "Layout: layered right", kind: "layered", direction: "right" }),
    },
    {
      id: "layered-down",
      label: "Layout: layered down",
      keywords: ["layout", "flowchart", "top to bottom", "ranks", "graph"],
      when: WHEN,
      hint: "Layers shapes top to bottom along their arrows",
      run: () => run({ label: "Layout: layered down", kind: "layered", direction: "down" }),
    },
    {
      id: "tree",
      label: "Layout: tree",
      keywords: ["layout", "hierarchy", "org chart", "branches", "children"],
      when: WHEN,
      hint: "Lays shapes out as a tree from the one nothing points to",
      run: () => run({ label: "Layout: tree", kind: "tree" }),
    },
    {
      id: "radial",
      label: "Layout: radial",
      keywords: ["layout", "rings", "circle", "star", "hub"],
      when: WHEN,
      hint: "Puts the root in the centre and the rest on rings",
      run: () => run({ label: "Layout: radial", kind: "radial" }),
    },
  ];
}
