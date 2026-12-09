// Spacing pack: even gaps, stretching, equal sizes, exact position and size, and boxes around the selection.
// A selection "unit" is a group, or one element with its bound text. Pure geometry lives in model/spacing-tools.js.
import { replaceById } from "../model/elements.js";
import {
  SHAPE_LABELS, boxAround, boxEach, clampPadding, innerGap, sameSize, selectionBox, selectionIds, setBox,
  shapeTypes, spaceUnits, spacingUnits, stretchUnits, withBoxes, movableUnits,
} from "../model/spacing-tools.js";

export const id = "spacing";
export const group = "Arrange";

// Last submitted values, kept for the next run in this session only.
const memory = new Map();
const last = (key, fallback) => ({ ...fallback, ...(memory.get(key) ?? {}) });

const MANY = "Select two or more shapes or groups first";

export function commands(env) {
  const start = () => {
    const editor = env.need();
    return editor ? { editor, app: editor.app } : null;
  };
  const write = (editor, app, label, changes, ids) =>
    env.apply(editor, label, (current) => replaceById(current, changes), { select: selectionIds(env.all(app), ids) });
  const badNumber = (label) => env.toast(`${label} needs a number`);

  return [
    {
      id: "space-evenly",
      label: "Space evenly…",
      keywords: ["gap", "distribute", "row", "column", "distance", "centres", "spacing"],
      when: { min: 2 },
      hint: "Puts equal gaps between the selected shapes",
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const ids = env.selectedIds(ctx.app);
        if (spacingUnits(env.all(ctx.app), ids).length < 2) return env.toast(MANY);
        const prev = last("space", { direction: "row", measure: "edges", value: 40 });
        const values = await env.form({
          title: "Space evenly",
          submitLabel: "Space",
          fields: [
            { key: "direction", label: "Direction", type: "select", value: prev.direction, options: [{ value: "row", label: "Row" }, { value: "column", label: "Column" }] },
            { key: "measure", label: "Measure", type: "select", value: prev.measure, options: [{ value: "edges", label: "Gap between edges" }, { value: "centres", label: "Distance between centres" }] },
            { key: "value", label: "Value (px)", type: "number", value: prev.value, min: -5000, max: 5000 },
          ],
        });
        if (!values) return;
        const value = Number(values.value);
        if (!Number.isFinite(value)) return badNumber("Value");
        memory.set("space", { direction: values.direction, measure: values.measure, value });
        const changes = spaceUnits(env.all(ctx.app), ids, { direction: values.direction, measure: values.measure, value });
        if (!changes) return env.toast("Nothing to move");
        write(ctx.editor, ctx.app, "Space evenly", changes, ids);
      },
    },
    {
      id: "inner-gap",
      label: "Set inner gap…",
      keywords: ["offset", "cascade", "stagger", "edge", "inset"],
      when: { min: 2 },
      hint: "Steps each shape in from the first one's edge",
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const ids = env.selectedIds(ctx.app);
        if (spacingUnits(env.all(ctx.app), ids).length < 2) return env.toast(MANY);
        const prev = last("inner", { edge: "left", value: 10 });
        const values = await env.form({
          title: "Set inner gap",
          submitLabel: "Apply",
          fields: [
            { key: "edge", label: "From the first one's edge", type: "select", value: prev.edge, options: [{ value: "left", label: "Left" }, { value: "right", label: "Right" }, { value: "top", label: "Top" }, { value: "bottom", label: "Bottom" }] },
            { key: "value", label: "Gap per step (px)", type: "number", value: prev.value, min: -5000, max: 5000 },
          ],
        });
        if (!values) return;
        const value = Number(values.value);
        if (!Number.isFinite(value)) return badNumber("Gap");
        memory.set("inner", { edge: values.edge, value });
        const changes = innerGap(env.all(ctx.app), ids, { edge: values.edge, value });
        if (!changes) return env.toast("Nothing to move");
        write(ctx.editor, ctx.app, "Set inner gap", changes, ids);
      },
    },
    {
      id: "stretch",
      label: "Stretch to match…",
      keywords: ["height", "width", "expand", "grow", "match", "tallest", "widest"],
      when: { min: 2 },
      hint: "Makes shapes as tall or wide as the largest",
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const ids = env.selectedIds(ctx.app);
        if (spacingUnits(env.all(ctx.app), ids).length < 2) return env.toast(MANY);
        const prev = last("stretch", { dimension: "height", keepText: true });
        const values = await env.form({
          title: "Stretch to match",
          submitLabel: "Stretch",
          fields: [
            { key: "dimension", label: "Match the largest", type: "select", value: prev.dimension, options: [{ value: "height", label: "Height" }, { value: "width", label: "Width" }] },
            { key: "keepText", label: "Keep text centred", type: "checkbox", value: prev.keepText },
          ],
        });
        if (!values) return;
        memory.set("stretch", { dimension: values.dimension, keepText: !!values.keepText });
        const changes = stretchUnits(env.all(ctx.app), ids, { dimension: values.dimension, keepText: !!values.keepText });
        if (!changes) return env.toast("Nothing to stretch");
        write(ctx.editor, ctx.app, "Stretch to match", changes, ids);
      },
    },
    {
      id: "same-size",
      label: "Same size…",
      keywords: ["equal", "uniform", "largest", "match", "shapes"],
      when: { min: 2 },
      hint: "Gives shapes of one kind the same size",
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const ids = env.selectedIds(ctx.app);
        const types = shapeTypes(env.all(ctx.app), ids);
        if (!types.some((t) => t.count >= 2)) return env.toast("Select two or more shapes of one kind first");
        const prev = last("same", { type: "", anchor: "topleft" });
        const usable = types.filter((t) => t.count >= 2);
        const fields = [];
        if (usable.length > 1) {
          fields.push({
            key: "type", label: "Shape kind", type: "select",
            value: usable.some((t) => t.type === prev.type) ? prev.type : usable[0].type,
            options: usable.map((t) => ({ value: t.type, label: `${SHAPE_LABELS[t.type]} (${t.count})` })),
          });
        }
        fields.push({ key: "anchor", label: "Keep fixed", type: "select", value: prev.anchor, options: [{ value: "topleft", label: "Top-left corner" }, { value: "centre", label: "Centre" }] });
        const values = await env.form({ title: "Same size", submitLabel: "Resize", fields });
        if (!values) return;
        const type = values.type ?? usable[0].type;
        memory.set("same", { type, anchor: values.anchor });
        const changes = sameSize(env.all(ctx.app), ids, { type, anchor: values.anchor });
        if (!changes) return env.toast("Those shapes are already the same size");
        env.apply(ctx.editor, "Same size", (current) => replaceById(current, changes), { select: ids });
      },
    },
    {
      id: "position-size",
      label: "Position and size…",
      keywords: ["x", "y", "width", "height", "coordinates", "dimensions", "exact"],
      when: { min: 1 },
      hint: "Sets exact X, Y, width and height",
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const ids = env.selectedIds(ctx.app);
        const box = selectionBox(env.all(ctx.app), ids);
        if (!box) return env.toast("Select something first");
        const fields = [
          { key: "x", label: "X", type: "number", value: box.x, hint: box.units > 1 ? "Several selected: each one is set to the values you change" : undefined },
          { key: "y", label: "Y", type: "number", value: box.y },
          { key: "width", label: "Width", type: "number", value: box.width, min: 1 },
          { key: "height", label: "Height", type: "number", value: box.height, min: 1 },
        ];
        const values = await env.form({ title: "Position and size", submitLabel: "Apply", fields });
        if (!values) return;
        const want = {};
        for (const key of ["x", "y", "width", "height"]) {
          const v = Number(values[key]);
          if (!Number.isFinite(v)) return badNumber(key === "x" || key === "y" ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));
          if (Math.abs(v - box[key]) > 1e-9) want[key] = v;
        }
        if (!Object.keys(want).length) return env.toast("Nothing changed");
        if ((want.width !== undefined && want.width <= 0) || (want.height !== undefined && want.height <= 0)) return env.toast("Width and height must be above 0");
        const changes = setBox(env.all(ctx.app), ids, want);
        if (!changes) return env.toast("Nothing to change");
        write(ctx.editor, ctx.app, "Position and size", changes, ids);
      },
    },
    {
      id: "box-padding",
      label: "Box with padding…",
      keywords: ["rectangle", "frame", "around", "surround", "outline", "border"],
      when: { min: 1 },
      hint: "Draws a rectangle around the selection",
      run: () => aroundCommand({ key: "box", shape: "rectangle", title: "Box with padding", undo: "Box with padding", rounded: true }),
    },
    {
      id: "ellipse-around",
      label: "Ellipse around…",
      keywords: ["oval", "circle", "around", "surround", "outline", "border"],
      when: { min: 1 },
      hint: "Draws an ellipse around the selection",
      run: () => aroundCommand({ key: "ellipse", shape: "ellipse", title: "Ellipse around", undo: "Ellipse around", rounded: false }),
    },
    {
      id: "box-each",
      label: "Box each group…",
      keywords: ["rectangle", "frame", "each", "every", "groups", "around"],
      when: { min: 1 },
      hint: "Draws a rectangle around each shape or group",
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const ids = env.selectedIds(ctx.app);
        if (!spacingUnits(env.all(ctx.app), ids).length) return env.toast("Select shapes or groups to box first");
        const prev = last("each", { padding: 24, rounded: true });
        const values = await env.form({
          title: "Box each group",
          submitLabel: "Box",
          fields: [
            { key: "padding", label: "Padding (px)", type: "number", value: prev.padding, min: 0, max: 1000 },
            { key: "rounded", label: "Rounded corners", type: "checkbox", value: prev.rounded },
          ],
        });
        if (!values) return;
        const padding = clampPadding(values.padding);
        if (padding === null) return badNumber("Padding");
        memory.set("each", { padding, rounded: !!values.rounded });
        const plan = boxEach(env.all(ctx.app), ids, { padding, rounded: !!values.rounded, newId: env.newId });
        if (!plan) return env.toast("Nothing to box");
        env.apply(ctx.editor, "Box each group", (current) => withBoxes(current, plan), { select: plan.added.map((el) => el.id) });
      },
    },
  ];

  async function aroundCommand({ key, shape, title, undo, rounded }) {
    const ctx = start();
    if (!ctx) return;
    const ids = env.selectedIds(ctx.app);
    if (!movableUnits(env.all(ctx.app), ids).length) return env.toast("Select something to put it around first");
    const prev = last(key, { padding: 24, rounded: true });
    const fields = [{ key: "padding", label: "Padding (px)", type: "number", value: prev.padding, min: 0, max: 1000 }];
    if (rounded) fields.push({ key: "rounded", label: "Rounded corners", type: "checkbox", value: prev.rounded });
    const values = await env.form({ title, submitLabel: "Add", fields });
    if (!values) return;
    const padding = clampPadding(values.padding);
    if (padding === null) return badNumber("Padding");
    memory.set(key, { padding, rounded: rounded ? !!values.rounded : prev.rounded });
    const plan = boxAround(env.all(ctx.app), ids, { shape, padding, rounded: rounded ? !!values.rounded : false, newId: env.newId });
    if (!plan) return env.toast("Nothing to put it around");
    env.apply(ctx.editor, undo, (current) => withBoxes(current, plan), { select: plan.added.map((el) => el.id) });
  }
}
