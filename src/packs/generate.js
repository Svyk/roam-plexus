// Generate pack: calendars, repeat, golden ratio guides, Voronoi cells, function plots, charts from a table.
// All geometry lives in model/generate-tools.js and model/chart-tools.js; the rows only wire selection, forms and the write.
import { absPoints, bump, boundTextOf, repositionBoundText, replaceById, isFreedraw, isLinear, rotatePoint } from "../model/elements.js";
import {
  PHI, elementCenter, fitGolden, goldenElements, linearCalendar, plotFunction, repeatElements, voronoiElements, yearCalendar,
} from "../model/generate-tools.js";
import { chartElements } from "../model/chart-tools.js";

export const id = "generate";
export const group = "Generate";

const last = new Map();

async function ask(env, key, title, fields, submitLabel) {
  const mem = last.get(key) ?? {};
  const values = await env.form({ title, submitLabel, fields: fields.map((f) => ({ ...f, value: mem[f.key] ?? f.value })) });
  if (!values) return null;
  last.set(key, values);
  return values;
}

function report(env, error) {
  if (error?.name === "GenError" || error?.name === "ExprError") env.toast(error.message);
  else { console.warn("[plexus] generate failed", error); env.toast("Could not build that"); }
}

const centerOf = (env, app) => {
  const c = env.center(app);
  return [Number.isFinite(c?.x) ? c.x : 0, Number.isFinite(c?.y) ? c.y : 0];
};
const usable = (els) => els.filter((el) => !el.locked && !el.isDeleted && !(el.type === "text" && el.containerId));
const WEEK = [{ value: "1", label: "Monday" }, { value: "0", label: "Sunday" }];

function calendar(env, key, title, build, defaultCell) {
  return async () => {
    const editor = env.need();
    if (!editor) return;
    const v = await ask(env, key, title, [
      { key: "year", label: "Year", type: "number", value: new Date().getFullYear(), min: 1, max: 9999, step: 1 },
      { key: "weekStart", label: "Week starts on", type: "select", value: "1", options: WEEK },
      { key: "cell", label: "Cell size", type: "number", value: defaultCell, min: 16, max: 120, step: 2 },
    ], "Insert");
    if (!v) return;
    try {
      const elements = build({ year: v.year, weekStart: Number(v.weekStart), cell: v.cell, center: centerOf(env, editor.app), newId: env.newId, measure: env.measure });
      env.insert(editor, title, elements);
    } catch (error) { report(env, error); }
  };
}

export function commands(env) {
  return [
    { id: "year-calendar", label: "Year calendar…", keywords: ["calendar", "months", "planner", "dates"], when: "any", hint: "Draws a calendar for a whole year", run: calendar(env, "year", "Year calendar", yearCalendar, 36) },
    { id: "linear-calendar", label: "Linear calendar…", keywords: ["calendar", "timeline", "year", "months", "rows"], when: "any", hint: "Draws a year as month rows, like a timeline", run: calendar(env, "linear", "Linear calendar", linearCalendar, 28) },
    {
      id: "repeat",
      label: "Repeat selection…",
      keywords: ["copy", "duplicate", "array", "step", "pattern", "rotate", "scale"],
      when: { min: 1 },
      hint: "Makes copies in steps, with optional turn and scale",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const picked = env.selected(editor.app).filter((el) => !el.locked && !el.isDeleted);
        const keep = new Set(picked.map((el) => el.id));
        const els = picked.filter((el) => !el.containerId || keep.has(el.containerId));
        if (!els.length) return env.toast("Select something to repeat");
        const left = Math.min(...els.map((el) => el.x));
        const right = Math.max(...els.map((el) => el.x + el.width));
        const v = await ask(env, "repeat", "Repeat selection", [
          { key: "copies", label: "Copies", type: "number", value: 5, min: 1, max: 200, step: 1 },
          { key: "dx", label: "Step x", type: "number", value: Math.round(right - left + 20), step: 1 },
          { key: "dy", label: "Step y", type: "number", value: 0, step: 1 },
          { key: "rotate", label: "Rotate step (degrees)", type: "number", value: 0, step: 1 },
          { key: "scale", label: "Scale step (% per copy)", type: "number", value: 0, step: 1 },
        ], "Repeat");
        if (!v) return;
        try {
          const out = repeatElements(els, { copies: Math.round(v.copies), dx: v.dx, dy: v.dy, rotateDeg: v.rotate, scalePct: v.scale, newId: env.newId });
          env.insert(editor, "Repeat selection", out.elements);
        } catch (error) { report(env, error); }
      },
    },
    {
      id: "golden",
      label: "Golden ratio…",
      keywords: ["phi", "spiral", "fibonacci", "rectangle", "proportion", "guides"],
      when: "any",
      hint: "Draws golden-ratio squares and a spiral",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const sel = usable(env.selected(editor.app, { groups: true, boundText: false }));
        if (sel.length && !(sel.length === 1 && sel[0].type === "rectangle")) return env.toast("Select one rectangle, or nothing");
        const rect = sel[0] ?? null;
        const fields = [
          { key: "output", label: "Draw", type: "select", value: "both", options: [{ value: "both", label: "Squares and spiral" }, { value: "spiral", label: "Spiral only" }, { value: "squares", label: "Squares only" }] },
          { key: "orientation", label: "Spiral centre toward", type: "select", value: "br", options: [{ value: "tl", label: "Top left" }, { value: "tr", label: "Top right" }, { value: "br", label: "Bottom right" }, { value: "bl", label: "Bottom left" }] },
          { key: "steps", label: "Squares", type: "number", value: 8, min: 2, max: 16, step: 1 },
        ];
        if (rect) fields.push({ key: "adjust", label: "Rectangle", type: "select", value: "fit", options: [{ value: "fit", label: "Keep it, fit guides inside" }, { value: "width", label: "Adjust width to golden" }, { value: "height", label: "Adjust height to golden" }] });
        const v = await ask(env, rect ? "golden-rect" : "golden", "Golden ratio", fields, "Draw");
        if (!v) return;
        try {
          let box;
          if (rect) box = fitGolden(rect, v.adjust);
          else {
            const [cx, cy] = centerOf(env, editor.app);
            const height = 400 / PHI;
            box = { x: cx - 200, y: cy - height / 2, width: 400, height };
          }
          const added = goldenElements({
            cx: box.x + box.width / 2, cy: box.y + box.height / 2, width: box.width, height: box.height, angle: rect?.angle ?? 0,
            steps: v.steps, orientation: v.orientation, output: v.output, outline: !rect, newId: env.newId, measure: env.measure,
          });
          const ids = added.map((el) => el.id);
          if (rect && v.adjust !== "fit") {
            env.apply(editor, "Golden ratio", (current) => {
              const cur = current.find((el) => el.id === rect.id) ?? rect;
              const next = bump(cur, { x: box.x, y: box.y, width: box.width, height: box.height });
              const changed = new Map([[next.id, next]]);
              const text = boundTextOf(current, cur);
              if (text) changed.set(text.id, bump(text, repositionBoundText(next, text)));
              return replaceById(current, changed, added);
            }, { select: [rect.id, ...ids] });
          } else env.insert(editor, "Golden ratio", added);
        } catch (error) { report(env, error); }
      },
    },
    {
      id: "voronoi",
      label: "Voronoi cells",
      keywords: ["voronoi", "cells", "regions", "partition", "points"],
      when: { min: 1 },
      hint: "Draws cells around the selected points or shapes",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const sel = usable(env.selected(editor.app, { groups: true, boundText: false }));
        let sites;
        if (sel.length === 1 && (isLinear(sel[0]) || isFreedraw(sel[0]))) {
          const el = sel[0];
          const c = elementCenter(el);
          sites = absPoints(el).map((p) => (el.angle ? rotatePoint(p, c, el.angle) : p));
          if (sites.length > 200) sites = Array.from({ length: 200 }, (_, i) => sites[Math.floor((i * sites.length) / 200)]);
        } else sites = sel.map(elementCenter);
        if (sites.length < 2) return env.toast("Select two or more shapes, or one line with several points");
        try { env.insert(editor, "Voronoi cells", voronoiElements(sites, { newId: env.newId, measure: env.measure })); } catch (error) { report(env, error); }
      },
    },
    {
      id: "plot",
      label: "Plot function…",
      keywords: ["graph", "formula", "sin", "curve", "axes", "math", "f(x)"],
      when: "any",
      hint: "Plots a formula such as sin(x) with axes",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const v = await ask(env, "plot", "Plot function", [
          { key: "expression", label: "y = f(x)", type: "text", value: "sin(x)", hint: "x, + - * / ^, ( ), pi, e, sin cos tan asin acos atan sqrt abs ln log exp floor ceil round min max" },
          { key: "xFrom", label: "x from", type: "number", value: -6.28, step: 0.1 },
          { key: "xTo", label: "x to", type: "number", value: 6.28, step: 0.1 },
          { key: "xScale", label: "x scale (px per unit)", type: "number", value: 40, min: 1, max: 1000, step: 1 },
          { key: "yScale", label: "y scale (px per unit)", type: "number", value: 40, min: 1, max: 1000, step: 1 },
          { key: "samples", label: "Samples", type: "number", value: 200, min: 20, max: 1000, step: 10 },
        ], "Plot");
        if (!v) return;
        try {
          const elements = plotFunction({
            expression: v.expression, xFrom: v.xFrom, xTo: v.xTo, xScale: v.xScale, yScale: v.yScale, samples: v.samples,
            center: centerOf(env, editor.app), newId: env.newId, measure: env.measure,
          });
          env.insert(editor, "Plot function", elements);
        } catch (error) { report(env, error); }
      },
    },
    {
      id: "chart",
      label: "Chart from table…",
      keywords: ["bar", "line", "radar", "spreadsheet", "csv", "paste", "graph", "data"],
      when: "any",
      hint: "Builds a bar, line or radar chart from pasted rows",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const v = await ask(env, "chart", "Chart from table", [
          { key: "data", label: "Data (first column = labels)", type: "textarea", value: "Month,North,South\nJan,12,15\nFeb,18,14\nMar,9,20", hint: "Paste rows from a spreadsheet; tab, comma or semicolon." },
          { key: "type", label: "Type", type: "select", value: "bars", options: [{ value: "bars", label: "Bars" }, { value: "lines", label: "Lines" }, { value: "radar", label: "Radar" }] },
          { key: "header", label: "Header row", type: "select", value: "auto", options: [{ value: "auto", label: "Auto" }, { value: "yes", label: "First row is a header" }, { value: "no", label: "No header" }] },
          { key: "title", label: "Title (optional)", type: "text", value: "" },
        ], "Insert");
        if (!v) return;
        try {
          env.insert(editor, "Chart from table", chartElements({ text: v.data, type: v.type, title: v.title, header: v.header, center: centerOf(env, editor.app), newId: env.newId, measure: env.measure }));
        } catch (error) { report(env, error); }
      },
    },
  ];
}
