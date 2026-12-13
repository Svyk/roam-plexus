// Layout pack: lays out the selected shapes and the arrows that join them (layered, tree, radial, grid).
// A node is a shape with its bound text, or a group. Pure logic lives in model/layout-tools.js.
import { replaceById } from "../model/elements.js";
import {
  LAYOUT_ALGORITHMS, LAYOUT_ALIGNS, LAYOUT_DEFAULTS, LAYOUT_ROUTINGS, algorithmOf, algorithmOptions, buildGraph, parseGap, planLayout,
} from "../model/layout-tools.js";

export const id = "layout";
export const group = "Arrange";

// Last submitted values, kept for the next run in this session only.
const memory = new Map();
const last = () => ({ ...LAYOUT_DEFAULTS, ...(memory.get("last") ?? {}) });

const MANY = "Select two or more shapes first";
const NONE = "Select the shapes to lay out first";
const LOCKED = "Those shapes are locked";
const WHEN = { min: 2 };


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
          { key: "algorithm", label: "Layout", type: "select", value: algorithmOf(prev.kind, prev.direction), options: LAYOUT_ALGORITHMS.map(({ value, label }) => ({ value, label })) },
          { key: "nodeGap", label: "Gap between shapes (px)", type: "number", value: prev.nodeGap, min: 0, max: 2000 },
          { key: "layerGap", label: "Gap between layers (px)", type: "number", value: prev.layerGap, min: 0, max: 2000 },
          { key: "routing", label: "Arrows", type: "select", value: prev.routing ?? (prev.route === false ? "none" : "keep"), options: LAYOUT_ROUTINGS },
          { key: "align", label: "Line shapes up at the", type: "select", value: prev.align ?? "center", options: LAYOUT_ALIGNS, hint: "Where a small shape sits in a layer of big ones" },
          { key: "compact", label: "Compact: pack separate groups into a block", type: "checkbox", value: !!prev.compact },
        ],
      });
      if (!values) return;
      const layerGap = parseGap(values.layerGap);
      const nodeGap = parseGap(values.nodeGap);
      if (layerGap === null || nodeGap === null) return env.toast("Gaps need a number");
      // A scripted answer may still name kind and direction (the form before SCR-62); those win over the default algorithm.
      const legacy = values.kind !== undefined || values.direction !== undefined;
      const algo = legacy
        ? { kind: values.kind ?? prev.kind, direction: values.direction ?? prev.direction }
        : algorithmOptions(values.algorithm) ?? { kind: prev.kind, direction: prev.direction };
      const picked = LAYOUT_ROUTINGS.some((r) => r.value === values.routing) ? values.routing : "keep";
      const routing = values.route === false ? "none" : picked;
      opts = {
        ...algo, layerGap, nodeGap, routing, route: routing !== "none",
        align: LAYOUT_ALIGNS.some((a) => a.value === values.align) ? values.align : "center", compact: !!values.compact,
      };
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
