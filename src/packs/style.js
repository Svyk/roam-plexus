import { bump, boundTextOf, isContainer } from "../model/elements.js";
import { detachRemoved } from "../model/line-tools.js";
import { tagMarker } from "../model/marker-tools.js";
import {
  FILL_STYLES, SKETCHINESS, STROKE_MAX, STROKE_MIN,
  adjustPatch, fillOpacityPatch, fillStylePatch, invertPatch, labelPatch, markerFrame, roughnessPatch,
  shapeChoices, shapePatch, stepPatch, strokeWidthPatch,
} from "../model/style-tools.js";
import {
  SCHEME_STORAGE_KEY, addSaved, allSchemes, captureColours, cleanName, clashesBuiltin, findScheme, parseSaved, removeSaved,
  nextAccentPatches, schemePatches, schemeSlots, serializeSaved,
} from "../model/scheme-tools.js";

export const id = "style";
export const group = "Style";

// Last submitted form values, kept in memory only.
const memory = new Map();
const remembered = (cmd, key, fallback) => (memory.has(`${cmd}.${key}`) ? memory.get(`${cmd}.${key}`) : fallback);
const remember = (cmd, values) => { for (const [k, v] of Object.entries(values)) memory.set(`${cmd}.${k}`, v); };

const unlocked = (el) => el && !el.locked && !el.isDeleted;
const number = (v) => (v === "" || v == null ? NaN : Number(v));
const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// One write: every element with a patch is swapped for a bumped copy of its current version; a container whose shape
// or width changed keeps its label in place. Returns how many elements changed (0 = no write).
function writeChanges(env, editor, label, targets, patchOf, { reposition = false, select } = {}) {
  const patches = new Map();
  for (const el of targets) {
    const p = patchOf(el);
    if (p) patches.set(el.id, p);
  }
  if (!patches.size) return 0;
  env.apply(editor, label, (current) => {
    const changed = new Map();
    for (const el of current) {
      const p = patches.get(el.id);
      if (p) changed.set(el.id, bump(el, p));
    }
    if (reposition) {
      for (const container of [...changed.values()]) {
        if (!isContainer(container)) continue;
        const text = boundTextOf(current, container);
        if (!text || changed.has(text.id)) continue;
        const lp = labelPatch(container, text);
        if (lp) changed.set(text.id, bump(text, lp));
      }
    }
    // An arrow that became a line no longer owns bindings or a label: free its text and clear what pointed at it.
    const unarrowed = new Set(current.filter((el) => el.type === "arrow" && changed.get(el.id)?.type === "line").map((el) => el.id));
    return detachRemoved(current.map((el) => changed.get(el.id) ?? el), unarrowed);
  }, select ? { select } : undefined);
  return patches.size;
}

const selectedOrToast = (env, editor, hint, filter = unlocked) => {
  const els = env.selected(editor.app).filter(filter);
  if (!els.length) env.toast(hint);
  return els;
};

function stepRow(env, { rowId, label, which, delta, keywords, empty, hint }) {
  return {
    id: rowId, label, keywords, when: { min: 1 }, hint,
    run: () => {
      const editor = env.need();
      if (!editor) return;
      const els = selectedOrToast(env, editor, "Select a shape first");
      if (!els.length) return;
      const n = writeChanges(env, editor, label, els, (el) => stepPatch(el, which, delta));
      if (!n) env.toast(empty);
    },
  };
}

const widthRow = (env, rowId, label, width, keywords, hint) => ({
  id: rowId, label, keywords, when: { min: 1 }, hint,
  run: () => {
    const editor = env.need();
    if (!editor) return;
    const els = selectedOrToast(env, editor, "Select a shape or line first", (el) => unlocked(el) && el.type !== "text" && el.type !== "image");
    if (!els.length) return;
    if (!writeChanges(env, editor, label, els, (el) => strokeWidthPatch(el, width), { reposition: true })) env.toast("Already that width");
  },
});

export function commands(env, deps = {}) {
  const storage = () => { try { return deps.storage ?? env.win?.localStorage ?? null; } catch { return null; } };
  const loadSaved = () => { try { const raw = storage()?.getItem(SCHEME_STORAGE_KEY); return raw ? parseSaved(raw) : []; } catch { return []; } };
  const persist = (list) => { try { const st = storage(); if (!st) return false; st.setItem(SCHEME_STORAGE_KEY, serializeSaved(list)); return true; } catch { return false; } };
  const isDark = (editor) => editor.app?.state?.theme === "dark";
  const previewOf = (scheme, dark) => schemeSlots(scheme, dark).join(" ");
  return [
    {
      id: "adjust",
      label: "Adjust colours…",
      keywords: ["hue", "saturation", "lightness", "brightness", "opacity", "shade", "tint", "recolour"],
      when: "any",
      hint: "Shifts hue, saturation, lightness and opacity",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app).filter(unlocked);
        const targets = selection.length ? selection : env.live(editor.app).filter(unlocked);
        if (!targets.length) return env.toast("The drawing is empty");
        const values = await env.form({
          title: selection.length ? "Adjust colours" : "Adjust colours: whole drawing",
          submitLabel: "Apply",
          fields: [
            { key: "target", label: "Apply to", type: "select", value: remembered("adjust", "target", "both"),
              options: [{ value: "stroke", label: "Stroke" }, { value: "background", label: "Background" }, { value: "both", label: "Both" }] },
            { key: "hue", label: "Hue shift", type: "number", min: -180, max: 180, step: 1, value: remembered("adjust", "hue", 0) },
            { key: "saturation", label: "Saturation", type: "number", min: -100, max: 100, step: 1, value: remembered("adjust", "saturation", 0) },
            { key: "lightness", label: "Lightness", type: "number", min: -100, max: 100, step: 1, value: remembered("adjust", "lightness", 0) },
            { key: "opacity", label: "Opacity", type: "number", min: -100, max: 100, step: 1, value: remembered("adjust", "opacity", 0) },
          ],
        });
        if (!values) return;
        const hue = number(values.hue);
        const saturation = number(values.saturation);
        const lightness = number(values.lightness);
        const opacity = number(values.opacity);
        if (![hue, saturation, lightness, opacity].every(Number.isFinite)) return env.toast("Enter numbers for the sliders");
        const target = ["stroke", "background", "both"].includes(values.target) ? values.target : "both";
        const opts = {
          target, hue: clampTo(hue, -180, 180), saturation: clampTo(saturation, -100, 100),
          lightness: clampTo(lightness, -100, 100), opacity: clampTo(opacity, -100, 100),
        };
        remember("adjust", { target, hue: opts.hue, saturation: opts.saturation, lightness: opts.lightness, opacity: opts.opacity });
        if (!writeChanges(env, editor, "Adjust colours", targets, (el) => adjustPatch(el, opts))) env.toast("Nothing to change");
      },
    },
    stepRow(env, { rowId: "darken-fill", label: "Darken fill", which: "background", delta: -10, keywords: ["background", "darker", "shade"], empty: "No fill to darken", hint: "Makes the background colour a step darker" }),
    stepRow(env, { rowId: "lighten-fill", label: "Lighten fill", which: "background", delta: 10, keywords: ["background", "lighter", "tint"], empty: "No fill to lighten", hint: "Makes the background colour a step lighter" }),
    stepRow(env, { rowId: "darken-stroke", label: "Darken stroke", which: "stroke", delta: -10, keywords: ["outline", "line colour", "darker"], empty: "Nothing to darken", hint: "Makes the line colour a step darker" }),
    stepRow(env, { rowId: "lighten-stroke", label: "Lighten stroke", which: "stroke", delta: 10, keywords: ["outline", "line colour", "lighter"], empty: "Nothing to lighten", hint: "Makes the line colour a step lighter" }),
    {
      id: "fill-opacity",
      label: "Fill opacity…",
      keywords: ["background", "alpha", "transparent", "see-through"],
      when: { min: 1 },
      hint: "Sets how see-through the fill is",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const els = selectedOrToast(env, editor, "Select a filled shape first");
        if (!els.length) return;
        const values = await env.form({
          title: "Fill opacity",
          submitLabel: "Apply",
          fields: [{ key: "alpha", label: "Fill opacity (0-100)", type: "number", min: 0, max: 100, step: 5, value: remembered("fill-opacity", "alpha", 60) }],
        });
        if (!values) return;
        const alpha = number(values.alpha);
        if (!Number.isFinite(alpha)) return env.toast("Enter a number from 0 to 100");
        const value = clampTo(alpha, 0, 100);
        remember("fill-opacity", { alpha: value });
        if (!writeChanges(env, editor, "Fill opacity", els, (el) => fillOpacityPatch(el, value))) env.toast("No fill to change");
      },
    },
    {
      id: "invert",
      label: "Invert colours",
      keywords: ["dark mode", "light mode", "negative", "flip lightness"],
      when: "any",
      hint: "Flips the lightness of colours, for dark or light use",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app).filter(unlocked);
        const targets = selection.length ? selection : env.live(editor.app).filter(unlocked);
        if (!targets.length) return env.toast("The drawing is empty");
        if (!writeChanges(env, editor, "Invert colours", targets, invertPatch)) env.toast("Nothing to change");
      },
    },
    {
      id: "stroke-width",
      label: "Stroke width…",
      keywords: ["line width", "thickness", "border", "weight"],
      when: { min: 1 },
      hint: "Sets the line thickness",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const els = selectedOrToast(env, editor, "Select a shape or line first", (el) => unlocked(el) && el.type !== "text" && el.type !== "image");
        if (!els.length) return;
        const values = await env.form({
          title: "Stroke width",
          submitLabel: "Apply",
          fields: [{ key: "width", label: `Width (${STROKE_MIN}-${STROKE_MAX})`, type: "number", min: STROKE_MIN, max: STROKE_MAX, step: 0.25, value: els[0].strokeWidth }],
        });
        if (!values) return;
        const width = number(values.width);
        if (!Number.isFinite(width)) return env.toast(`Enter a width from ${STROKE_MIN} to ${STROKE_MAX}`);
        const value = clampTo(width, STROKE_MIN, STROKE_MAX);
        if (!writeChanges(env, editor, "Stroke width", els, (el) => strokeWidthPatch(el, value), { reposition: true })) env.toast("Already that width");
      },
    },
    widthRow(env, "hairline", "Hairline stroke", 0.5, ["thin", "line width", "thickness"], "Sets the thinnest line"),
    widthRow(env, "heavy", "Heavy stroke", 8, ["thick", "bold", "line width", "thickness"], "Sets a thick line"),
    {
      id: "change-shape",
      label: "Change shape…",
      keywords: ["rectangle", "diamond", "ellipse", "circle", "line", "arrow", "curved", "sharp", "convert", "turn into"],
      when: { min: 1, types: ["rectangle", "diamond", "ellipse", "line", "arrow"] },
      hint: "Switches a shape or line to another kind",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const els = selectedOrToast(env, editor, "Select a shape, line or arrow first");
        if (!els.length) return;
        const items = shapeChoices(els);
        if (!items.length) return env.toast("Select a shape, line or arrow first");
        const choice = await env.pick({ title: "Change shape", items });
        if (!choice) return;
        if (!writeChanges(env, editor, "Change shape", els, (el) => shapePatch(el, choice.id), { reposition: true })) env.toast("Already that shape");
      },
    },
    {
      id: "fill-pattern",
      label: "Fill pattern…",
      keywords: ["hachure", "cross-hatch", "solid", "zigzag", "dots", "dashed", "fill style"],
      when: { min: 1 },
      hint: "Picks how shapes are filled in",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const els = selectedOrToast(env, editor, "Select a shape first");
        if (!els.length) return;
        const choice = await env.pick({ title: "Fill pattern", items: FILL_STYLES.map(({ id: sid, label }) => ({ id: sid, label })) });
        if (!choice) return;
        if (!writeChanges(env, editor, "Fill pattern", els, (el) => fillStylePatch(el, choice.id))) env.toast("Nothing to change");
      },
    },
    {
      id: "sketchiness",
      label: "Sketchiness…",
      keywords: ["roughness", "architect", "artist", "cartoonist", "wobbly", "hand-drawn"],
      when: { min: 1 },
      hint: "Makes lines look more or less hand-drawn",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const els = selectedOrToast(env, editor, "Select a shape or line first");
        if (!els.length) return;
        const choice = await env.pick({ title: "Sketchiness", items: SKETCHINESS.map(({ id: sid, label }) => ({ id: sid, label })) });
        if (!choice) return;
        const value = SKETCHINESS.find((s) => s.id === choice.id)?.value;
        if (!writeChanges(env, editor, "Sketchiness", els, (el) => roughnessPatch(el, value))) env.toast("Nothing to change");
      },
    },
    {
      id: "colour-scheme",
      label: "Colour scheme…",
      keywords: ["palette", "theme", "recolour", "repaint", "blueprint", "sepia", "mono", "forest", "sunset", "ink"],
      when: "any",
      hint: "Repaints the selection or drawing with a named palette",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app).filter(unlocked);
        const everything = env.live(editor.app).filter(unlocked);
        if (!everything.length) return env.toast("The drawing is empty");
        const dark = isDark(editor);
        const schemes = allSchemes(loadSaved());
        const wanted = remembered("scheme", "scheme", "roam");
        const first = schemes.find((s) => s.id === wanted) ?? schemes[0];
        const values = await env.form({
          title: "Colour scheme",
          submitLabel: "Apply",
          fields: [
            { key: "scheme", label: "Scheme", type: "select", value: first.id, swatches: schemeSlots(first, dark),
              options: schemes.map((s) => ({ value: s.id, label: s.label })), hint: `Colours: ${previewOf(first, dark)}` },
            { key: "scope", label: "Apply to", type: "select", value: selection.length ? remembered("scheme", "scope", "selection") : "drawing",
              options: [{ value: "selection", label: "Selection" }, { value: "drawing", label: "Whole drawing" }] },
            { key: "keepLightness", label: "Keep relative lightness", type: "checkbox", value: remembered("scheme", "keepLightness", false) },
          ],
        });
        if (!values) return;
        const scheme = findScheme(loadSaved(), String(values.scheme));
        if (!scheme) return env.toast("That scheme is not available");
        const scope = values.scope === "selection" ? "selection" : "drawing";
        const keepLightness = !!values.keepLightness;
        remember("scheme", { scheme: scheme.id, scope, keepLightness });
        const targets = scope === "selection" ? selection : everything;
        if (!targets.length) return env.toast("Select something first, or apply to the whole drawing");
        const canvas = editor.app?.state?.viewBackgroundColor ?? "#ffffff";
        const patches = schemePatches(targets, scheme, { dark, keepLightness, canvas, all: env.live(editor.app) });
        if (!writeChanges(env, editor, "Colour scheme", targets, (el) => patches.get(el.id) ?? null)) env.toast("Nothing to change");
      },
    },
    {
      id: "next-accent",
      label: "Next accent",
      keywords: ["cycle", "rotate", "colour", "color", "scheme", "palette", "accent", "swap"],
      when: { min: 1 },
      hint: "Moves the selection to the next accent of the colour scheme",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const els = selectedOrToast(env, editor, "Select something to recolour");
        if (!els.length) return;
        const scheme = findScheme(loadSaved(), remembered("scheme", "scheme", "roam")) ?? allSchemes(loadSaved())[0];
        const canvas = editor.app?.state?.viewBackgroundColor ?? "#ffffff";
        const patches = nextAccentPatches(els, scheme, { canvas, all: env.live(editor.app) });
        if (!writeChanges(env, editor, "Next accent", els, (el) => patches.get(el.id) ?? null)) env.toast(`Nothing in the selection uses an accent of ${scheme.label}`);
      },
    },
    {
      id: "save-scheme",
      label: "Save colours as scheme…",
      keywords: ["palette", "store", "keep", "colours", "scheme"],
      when: "any",
      hint: "Keeps the colours in use as a named scheme on this device",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app).filter(unlocked);
        const source = selection.length ? selection : env.live(editor.app).filter(unlocked);
        const colours = captureColours(source);
        if (!colours.length) return env.toast("No colours to save");
        const saved = loadSaved();
        const values = await env.form({
          title: selection.length ? "Save colours as scheme" : "Save colours as scheme: whole drawing",
          submitLabel: "Save",
          fields: [{ key: "name", label: "Name", type: "text", value: remembered("save-scheme", "name", `Scheme ${saved.length + 1}`), hint: `Colours: ${colours.join(" ")}` }],
        });
        if (!values) return;
        const name = cleanName(values.name);
        if (!name) return env.toast("Give the scheme a name");
        if (clashesBuiltin(name)) return env.toast("That name belongs to a built-in scheme");
        const next = addSaved(saved, name, colours);
        if (!next) return env.toast(`You can keep up to 40 schemes: remove one first`);
        remember("save-scheme", { name });
        if (!persist(next)) return env.toast("This device would not store the scheme");
        env.toast(`Saved scheme ${name}`);
      },
    },
    {
      id: "remove-scheme",
      label: "Remove colour scheme…",
      keywords: ["delete", "forget", "palette", "scheme"],
      when: "any",
      hint: "Forgets one of your saved colour schemes",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const saved = loadSaved();
        if (!saved.length) return env.toast("No saved schemes");
        const choice = await env.pick({ title: "Remove colour scheme", items: saved.map((s) => ({ id: s.id, label: s.label })) });
        if (!choice) return;
        const target = saved.find((s) => s.id === choice.id);
        if (!target) return;
        if (!persist(removeSaved(saved, target.id))) return env.toast("This device would not change the scheme list");
        env.toast(`Removed scheme ${target.label}`);
      },
    },
    {
      id: "marker-frame",
      label: "Marker frame",
      keywords: ["section", "outline", "dashed", "region", "group box"],
      when: "any",
      hint: "Draws a dashed frame around the selection or view",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app);
        const pair = markerFrame(selection, { newId: env.newId, measure: env.measure, center: env.center(editor.app) });
        if (!pair) return env.toast("Could not place the marker frame");
        const made = tagMarker(pair);
        env.apply(editor, "Marker frame", (current) => [...made, ...current], { select: made.map((el) => el.id) });
      },
    },
  ];
}
