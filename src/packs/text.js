import {
  FONT_STEPS, FONT_STEP_DEFAULT, aliasTargets, applyAliases, applyPlan, cleanGridOptions, fitTextWidth, fontSizeSet, fontSizeStep, invertColor, sizeForZoom, stepFontLadder, isFreeText, isHexColor, joinTexts,
  linesToStickyGrid, parseWidth, repeatTexts, repeatUnits, splitTextLines, textAlongLine, textOnArc, textOutline, textsToSticky,
  unwrapBoxes, wrapInBoxes, MAX_LETTERS,
} from "../model/text-tools.js";
import { isContainer, isLinear } from "../model/elements.js";

export const id = "text";
export const group = "Text";

// Last submitted form values; memory only, gone on reload.
const memory = new Map();
const recall = (key, defaults) => ({ ...defaults, ...(memory.get(key) ?? {}) });
const remember = (key, values) => memory.set(key, { ...values });

// A text, or a box with a label: selecting the box counts as selecting its text, and the runners resize that label.
const FONT_WHEN = {
  min: 1,
  types: ["text", "rectangle", "diamond", "ellipse"],
  match: (el) => el.type === "text" || (isContainer(el) && Array.isArray(el.boundElements) && el.boundElements.some((b) => b?.type === "text")),
};
const FREE = { groups: true, boundText: false };
const ALL = { groups: true, boundText: true };

export function commands(env) {
  const commit = (editor, label, plan) =>
    env.apply(editor, label, (current) => applyPlan(current, plan), plan.select?.length ? { select: plan.select } : undefined);
  const gen = () => ({ newId: env.newId, measure: env.measure });

  // Runs `build(texts, editor)` over the unlocked free texts of the selection; a null plan toasts `hint`.
  const textCommand = (label, hint, build) => () => {
    const editor = env.need();
    if (!editor) return undefined;
    const texts = env.selected(editor.app, FREE).filter(isFreeText);
    if (!texts.length) return env.toast(hint);
    const plan = build(texts, editor);
    if (!plan) return env.toast(hint);
    return commit(editor, label, plan);
  };

  const fontCommand = (label, dir, hint) => () => {
    const editor = env.need();
    if (!editor) return undefined;
    const texts = env.selected(editor.app, ALL).filter((el) => el.type === "text" && !el.locked);
    if (!texts.length) return env.toast("Select a text first");
    const plan = fontSizeStep(texts, env.live(editor.app), dir, { measure: env.measure });
    if (!plan) return env.toast(hint);
    return commit(editor, label, plan);
  };

  const selectedTexts = (editor) => env.selected(editor.app, ALL).filter((el) => el.type === "text" && !el.locked);

  const stepCommand = (label, dir, hint) => () => {
    const editor = env.need();
    if (!editor) return undefined;
    const texts = selectedTexts(editor);
    if (!texts.length) return env.toast("Select a text first");
    const plan = fontSizeSet(texts, env.live(editor.app), (el) => stepFontLadder(el.fontSize, dir), { measure: env.measure });
    if (!plan) return env.toast(hint);
    return commit(editor, label, plan);
  };

  return [
    {
      id: "split-lines",
      label: "Split text into lines",
      keywords: ["break", "separate", "lines", "paragraph"],
      when: { min: 1, types: ["text"] },
      hint: "Makes each line its own text",
      run: textCommand("Split text into lines", "Select a text with two or more lines", (texts) => splitTextLines(texts, gen())),
    },
    {
      id: "join-texts",
      label: "Join texts",
      keywords: ["merge", "combine", "lines"],
      when: { min: 2, types: ["text"] },
      hint: "Merges several texts into one",
      run: textCommand("Join texts", "Select two or more texts", (texts) => joinTexts(texts, gen())),
    },
    {
      id: "text-to-sticky",
      label: "Text to sticky notes",
      keywords: ["note", "card", "convert"],
      when: { min: 1, types: ["text"] },
      hint: "Puts each text on a sticky note",
      run: textCommand("Text to sticky notes", "Select a text first", (texts) => textsToSticky(texts, gen())),
    },
    {
      id: "lines-to-sticky-grid",
      label: "Lines to sticky grid…",
      keywords: ["notes", "grid", "cards", "brainstorm"],
      when: { min: 1, types: ["text"] },
      hint: "Makes one sticky note per line, laid out in a grid",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const texts = env.selected(editor.app, FREE).filter(isFreeText);
        if (!texts.length) return env.toast("Select a text with one idea per line");
        const values = await env.form({
          title: "Lines to sticky grid",
          submitLabel: "Make notes",
          fields: [
            { key: "columns", label: "Columns", type: "number", min: 1, max: 20, step: 1, value: recall("grid", { columns: 3, gap: 20 }).columns },
            { key: "gap", label: "Gap", type: "number", min: 0, max: 400, step: 5, value: recall("grid", { columns: 3, gap: 20 }).gap },
          ],
        });
        if (!values) return;
        const opts = cleanGridOptions(values);
        if (!opts) return env.toast("Columns and gap need numbers");
        remember("grid", opts);
        const plan = linesToStickyGrid(texts, { ...opts, ...gen() });
        if (!plan) return env.toast("Select a text with one idea per line");
        commit(editor, "Lines to sticky grid", plan);
      },
    },
    {
      id: "repeat-text",
      label: "Repeat text…",
      keywords: ["copy", "number", "sequence", "series", "duplicate"],
      when: { min: 2 },
      hint: "Continues a pair of texts as a numbered series",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const units = repeatUnits(env.selected(editor.app, ALL), env.live(editor.app));
        if (units.length !== 2) return env.toast("Select two texts, or two boxes with a label");
        const values = await env.form({
          title: "Repeat text",
          submitLabel: "Repeat",
          fields: [{ key: "count", label: "Times", type: "number", min: 1, max: 100, step: 1, value: recall("repeat", { count: 5 }).count, hint: "Keeps the spacing and counts on from the first number" }],
        });
        if (!values) return;
        const count = Math.round(Number(values.count));
        if (!Number.isFinite(count) || count < 1) return env.toast("Times needs a number from 1 to 100");
        remember("repeat", { count });
        const plan = repeatTexts(units, count, gen());
        if (!plan) return env.toast("Select two texts, or two boxes of the same shape");
        commit(editor, "Repeat text", plan);
      },
    },
    {
      id: "text-outline",
      label: "Text outline…",
      keywords: ["aura", "halo", "stroke", "border", "contrast"],
      when: { min: 1, types: ["text"] },
      hint: "Adds a coloured outline behind the text",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const texts = env.selected(editor.app, FREE).filter(isFreeText);
        if (!texts.length) return env.toast("Select a text first");
        const values = await env.form({
          title: "Text outline",
          submitLabel: "Outline",
          fields: [
            { key: "color", label: "Outline colour", type: "color", value: invertColor(texts[0].strokeColor) },
            { key: "thickness", label: "Thickness (px)", type: "number", min: 0.5, max: 20, step: 0.5, value: recall("outline", { thickness: 2 }).thickness },
          ],
        });
        if (!values) return;
        const thickness = Number(values.thickness);
        if (!isHexColor(values.color) || !Number.isFinite(thickness) || thickness <= 0) return env.toast("Pick a colour and a thickness above 0");
        remember("outline", { thickness });
        const plan = textOutline(texts, { color: values.color, thickness, newId: env.newId });
        if (!plan) return env.toast("Select a text first");
        commit(editor, "Text outline", plan);
      },
    },
    {
      id: "font-up",
      label: "Font size up",
      keywords: ["bigger", "larger", "increase", "text size"],
      when: FONT_WHEN,
      hint: "Makes the text one size larger",
      run: fontCommand("Font size up", 1, "Already at the largest size"),
    },
    {
      id: "font-down",
      label: "Font size down",
      keywords: ["smaller", "decrease", "shrink", "text size"],
      when: FONT_WHEN,
      hint: "Makes the text one size smaller",
      run: fontCommand("Font size down", -1, "Already at the smallest size"),
    },
    {
      id: "font-step",
      label: "Font size step…",
      keywords: ["xs", "small", "medium", "large", "xl", "text size", "fibonacci", "set size"],
      when: FONT_WHEN,
      hint: "Sets the text to XS, S, M, L, XL or a larger step",
      run: async () => {
        const editor = env.need();
        if (!editor) return undefined;
        const texts = selectedTexts(editor);
        if (!texts.length) return env.toast("Select a text first");
        const d = recall("font-step", { size: String(FONT_STEP_DEFAULT) });
        const values = await env.form({
          title: "Font size step",
          submitLabel: "Apply",
          fields: [{
            key: "size", label: "Size", type: "select", value: d.size,
            options: FONT_STEPS.map((s) => ({ value: String(s.size), label: `${s.label}${/^\d+$/.test(s.label) ? "" : ` (${s.size})`}` })),
          }],
        });
        if (!values) return undefined;
        const size = Number(values.size);
        if (!FONT_STEPS.some((s) => s.size === size)) return env.toast("Choose a size from the list");
        remember("font-step", { size: String(size) });
        const plan = fontSizeSet(texts, env.live(editor.app), () => size, { measure: env.measure });
        if (!plan) return env.toast("Already that size");
        return commit(editor, "Font size step", plan);
      },
    },
    {
      id: "font-next-step",
      label: "Font size: next step",
      keywords: ["bigger", "larger", "fibonacci", "text size", "step up"],
      when: FONT_WHEN,
      hint: "Moves the text to the next size on the step ladder",
      run: stepCommand("Font size: next step", 1, "Already at the largest step"),
    },
    {
      id: "font-prev-step",
      label: "Font size: previous step",
      keywords: ["smaller", "fibonacci", "text size", "step down"],
      when: FONT_WHEN,
      hint: "Moves the text to the previous size on the step ladder",
      run: stepCommand("Font size: previous step", -1, "Already at the smallest step"),
    },
    {
      id: "font-match-zoom",
      label: "Font size to match zoom",
      keywords: ["zoom", "screen", "readable", "text size", "scale"],
      when: FONT_WHEN,
      hint: "Sizes the text so it reads as M at this zoom",
      run: () => {
        const editor = env.need();
        if (!editor) return undefined;
        const texts = selectedTexts(editor);
        if (!texts.length) return env.toast("Select a text first");
        let zoom = 1;
        try {
          const st = editor.app?.getAppState?.() ?? editor.app?.state;
          zoom = typeof st?.zoom === "number" ? st.zoom : st?.zoom?.value;
        } catch { zoom = 1; }
        const size = sizeForZoom(zoom);
        const plan = fontSizeSet(texts, env.live(editor.app), () => size, { measure: env.measure });
        if (!plan) return env.toast("Already that size");
        return commit(editor, "Font size to match zoom", plan);
      },
    },
    {
      id: "fit-width",
      label: "Fit text width…",
      keywords: ["wrap", "width", "auto resize", "paragraph"],
      when: { min: 1, types: ["text"] },
      hint: "Wraps text to a set width, or lets it run on",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const texts = env.selected(editor.app, FREE).filter(isFreeText);
        if (!texts.length) return env.toast("Select a text first");
        const values = await env.form({
          title: "Fit text width",
          submitLabel: "Apply",
          fields: [{ key: "width", label: "Width (px or auto)", type: "text", value: recall("fit", { width: "300" }).width, hint: "auto lets the text run on one line" }],
        });
        if (!values) return;
        const spec = parseWidth(values.width);
        if (!spec) return env.toast("Width is a number from 20 to 5000, or auto");
        remember("fit", { width: String(values.width).trim() || "auto" });
        const plan = fitTextWidth(texts, spec, { measure: env.measure });
        if (!plan) return env.toast("Select a text first");
        commit(editor, "Fit text width", plan);
      },
    },
    {
      id: "wrap-boxes",
      label: "Wrap texts in boxes",
      keywords: ["container", "rectangle", "frame text", "label"],
      when: { min: 1, types: ["text"] },
      hint: "Puts each text inside a box",
      run: textCommand("Wrap texts in boxes", "Select a text first", (texts) => wrapInBoxes(texts, { newId: env.newId })),
    },
    {
      id: "unwrap-boxes",
      label: "Unwrap boxes",
      keywords: ["container", "release", "free text", "label"],
      when: { min: 1, types: ["rectangle", "diamond", "ellipse"], match: (el) => isContainer(el) && Array.isArray(el.boundElements) && el.boundElements.some((b) => b?.type === "text") },
      hint: "Frees the label text from its box",
      run: () => {
        const editor = env.need();
        if (!editor) return undefined;
        const sel = env.selected(editor.app, ALL);
        const plan = unwrapBoxes(sel, env.live(editor.app));
        if (!plan) return env.toast("Select a box with a label");
        return commit(editor, "Unwrap boxes", plan);
      },
    },
    {
      id: "link-alias",
      label: "Link alias…",
      keywords: ["rename link", "page link", "display name", "roam link"],
      when: { min: 1 },
      hint: "Sets display names for [[page]] and ((block)) links",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const sel = env.selected(editor.app, ALL);
        const scene = env.live(editor.app);
        const targets = aliasTargets(sel, scene).slice(0, 8);
        if (!targets.length) return env.toast("Select text with a [[page]] or ((block)) link");
        const values = await env.form({
          title: "Link alias",
          submitLabel: "Apply",
          fields: targets.map((t, i) => ({ key: `a${i}`, label: t.target, type: "text", value: t.alias, hint: i === 0 ? "Leave empty to keep a link as it is" : undefined })),
        });
        if (!values) return;
        const aliases = new Map(targets.map((t, i) => [t.target, String(values[`a${i}`] ?? "")]));
        const plan = applyAliases(sel, scene, aliases, { measure: env.measure });
        if (!plan) return env.toast("Nothing to change");
        commit(editor, "Link alias", plan);
      },
    },
    {
      id: "text-on-arc",
      label: "Text on arc…",
      keywords: ["curve", "circle", "round", "arch", "letters"],
      when: { min: 1, types: ["text"] },
      hint: "Bends a single-line text around a circle",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const texts = env.selected(editor.app, FREE).filter(isFreeText);
        if (texts.length !== 1 || String(texts[0].text ?? "").includes("\n")) return env.toast("Select one single-line text");
        if (Array.from(String(texts[0].text)).length > MAX_LETTERS) return env.toast(`Text is longer than ${MAX_LETTERS} letters`);
        const d = recall("arc", { radius: 200, start: -90, direction: "cw", spacing: 1 });
        const values = await env.form({
          title: "Text on arc",
          submitLabel: "Bend text",
          fields: [
            { key: "radius", label: "Radius (px)", type: "number", min: 10, max: 5000, step: 10, value: d.radius },
            { key: "start", label: "Start angle (-90 is top centre)", type: "number", min: -360, max: 360, step: 5, value: d.start },
            { key: "direction", label: "Direction", type: "select", value: d.direction, options: [{ value: "cw", label: "Clockwise" }, { value: "ccw", label: "Counter-clockwise" }] },
            { key: "spacing", label: "Letter spacing", type: "number", min: 0.2, max: 5, step: 0.1, value: d.spacing },
          ],
        });
        if (!values) return;
        const radius = Number(values.radius);
        const start = Number(values.start);
        const spacing = Number(values.spacing);
        if (![radius, start, spacing].every(Number.isFinite) || radius < 10 || spacing <= 0) return env.toast("Radius, angle and spacing need numbers");
        remember("arc", { radius, start, direction: values.direction === "ccw" ? "ccw" : "cw", spacing });
        const plan = textOnArc(texts[0], { radius, startDeg: start, clockwise: values.direction !== "ccw", spacing, ...gen() });
        if (!plan) return env.toast("Could not place this text on an arc");
        commit(editor, "Text on arc", plan);
      },
    },
    {
      id: "text-along-line",
      label: "Text along line",
      keywords: ["path", "curve", "arrow", "letters", "follow"],
      when: { min: 2 },
      hint: "Lays a text along the selected line",
      run: () => {
        const editor = env.need();
        if (!editor) return undefined;
        const sel = env.selected(editor.app, FREE);
        const texts = sel.filter(isFreeText);
        const lines = sel.filter((el) => isLinear(el) && !el.isDeleted);
        if (texts.length !== 1 || lines.length !== 1 || String(texts[0].text ?? "").includes("\n")) return env.toast("Select one single-line text and one line");
        const plan = textAlongLine(texts[0], lines[0], gen());
        if (!plan) return env.toast("Could not place this text on the line");
        return commit(editor, "Text along line", plan);
      },
    },
  ];
}
