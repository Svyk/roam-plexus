// Lines pack: shapes to lines, joining, closing, freehand conversions, pen profiles, ellipse cuts, pie wedges, open-line fills.
// Same contract as arrows.js. Geometry lives in model/line-tools.js; the rows only wire selection, one write and the toast.
import { bump, isContainer, newElement } from "../model/elements.js";
import {
  FILL_STYLES, PROFILES, closeLinePatch, detachFrom, evenWidthPatch, expandInPlace, freehandToLine, highlighterPatch, isJoinable,
  isOpenStroke, joinLines, lineToFreehand, openLinePatch, pieWedge, replaceWith, shadowFor, shapeToLine, splitEllipse, taperStroke,
} from "../model/line-tools.js";

export const id = "lines";
export const group = "Lines";

const last = new Map();
const selectOpts = { groups: true, boundText: true };
const live = (el) => el && !el.locked && !el.isDeleted;
const isLine = (el) => (el.type === "line" || el.type === "arrow") && live(el);

// One write: changed elements swapped in place, `replaced` ids become [removed original, ...new] (their bound text is
// freed and arrows unbound by detachFrom), `expanded` ids become the given list as it is.
function write(env, editor, label, { changed = new Map(), replaced = new Map(), expanded = new Map(), select, reorder } = {}) {
  return env.apply(editor, label, (current) => {
    const ids = new Set(replaced.keys());
    const map = new Map();
    for (const [key, el] of changed) map.set(key, [el]);
    for (const [key, el] of detachFrom(current.map((el) => changed.get(el.id) ?? el), ids)) map.set(key, [el]);
    for (const [key, list] of replaced) map.set(key, list);
    for (const [key, list] of expanded) map.set(key, list);
    const next = expandInPlace(current, map);
    return reorder ? reorder(next) : next;
  }, select ? { select } : {});
}

const replaceMap = (pairs) => new Map(pairs.map(([el, added]) => [el.id, replaceWith(el, ...added)]));

export function commands(env) {
  return [
    {
      id: "shape-to-line",
      label: "Shape to line",
      keywords: ["polygon", "convert", "rectangle", "ellipse", "diamond", "outline"],
      when: { min: 1, types: ["rectangle", "diamond", "ellipse"] },
      hint: "Turns a box or ellipse into an editable line",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const shapes = env.selected(editor.app, selectOpts).filter((el) => isContainer(el) && live(el));
        if (!shapes.length) return env.toast("Select a rectangle, diamond or ellipse first");
        const pairs = shapes.map((el) => [el, shapeToLine(el, { newId: env.newId })]).filter(([, line]) => line);
        if (!pairs.length) return env.toast("Select a rectangle, diamond or ellipse first");
        write(env, editor, "Shape to line", { replaced: replaceMap(pairs.map(([el, line]) => [el, [line]])), select: pairs.map(([, line]) => line.id) });
      },
    },
    {
      id: "join-lines",
      label: "Join lines",
      keywords: ["concatenate", "merge", "connect", "combine"],
      when: { min: 2, types: ["line", "arrow"] },
      hint: "Joins two lines or arrows into one",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const eligible = env.selected(editor.app, selectOpts).filter(isJoinable);
        if (eligible.length !== 2) return env.toast("Select exactly two lines or arrows");
        const [a, b] = eligible;
        const line = joinLines(a, b, { newId: env.newId });
        if (!line) return env.toast("Those two cannot be joined");
        write(env, editor, "Join lines", { replaced: new Map([[a.id, replaceWith(a)], [b.id, replaceWith(b, line)]]), select: [line.id] });
        return undefined;
      },
    },
    {
      id: "close-line",
      label: "Close line",
      keywords: ["loop", "polygon", "fill", "shut"],
      when: { min: 1, types: ["line"] },
      hint: "Connects the last point back to the first",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const patches = env.selected(editor.app, selectOpts).map((el) => [el, closeLinePatch(el)]).filter(([, p]) => p);
        if (!patches.length) return env.toast("Select an open line first");
        write(env, editor, "Close line", { changed: new Map(patches.map(([el, p]) => [el.id, bump(el, p)])), select: patches.map(([el]) => el.id) });
      },
    },
    {
      id: "open-line",
      label: "Open line",
      keywords: ["unclose", "break", "loop"],
      when: { min: 1, types: ["line"] },
      hint: "Removes the segment that closes the line",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const patches = env.selected(editor.app, selectOpts).map((el) => [el, openLinePatch(el)]).filter(([, p]) => p);
        if (!patches.length) return env.toast("Select a closed line first");
        write(env, editor, "Open line", { changed: new Map(patches.map(([el, p]) => [el.id, bump(el, p)])), select: patches.map(([el]) => el.id) });
      },
    },
    {
      id: "freehand-to-line",
      label: "Freehand to line…",
      keywords: ["freedraw", "simplify", "pen", "polyline", "convert"],
      when: { min: 1, types: ["freedraw"] },
      hint: "Turns a pen stroke into a simpler line",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const strokes = env.selected(editor.app, selectOpts).filter((el) => el.type === "freedraw" && live(el));
        if (!strokes.length) return env.toast("Select a freehand stroke first");
        const values = await env.form({
          title: "Freehand to line",
          submitLabel: "Convert",
          fields: [{ key: "tolerance", label: "Simplify (px)", type: "number", value: last.get("tolerance") ?? 2, min: 0.1, max: 50, step: 0.1, hint: "Higher keeps fewer points" }],
        });
        if (!values) return;
        const tolerance = Number(values.tolerance);
        if (!Number.isFinite(tolerance) || tolerance <= 0) return env.toast("Simplify needs a positive number");
        last.set("tolerance", tolerance);
        const pairs = strokes.map((el) => [el, freehandToLine(el, tolerance, { newId: env.newId })]).filter(([, line]) => line);
        if (!pairs.length) return env.toast("Those strokes are too short to convert");
        write(env, editor, "Freehand to line", { replaced: replaceMap(pairs.map(([el, line]) => [el, [line]])), select: pairs.map(([, line]) => line.id) });
      },
    },
    {
      id: "line-to-freehand",
      label: "Line to freehand",
      keywords: ["freedraw", "resample", "pen", "convert", "curve"],
      when: { min: 1, types: ["line"] },
      hint: "Turns a line into a freehand stroke",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const lines = env.selected(editor.app, selectOpts).filter((el) => el.type === "line" && live(el));
        const pairs = lines.map((el) => [el, lineToFreehand(el, { newId: env.newId })]).filter(([, stroke]) => stroke);
        if (!pairs.length) return env.toast("Select a line first");
        write(env, editor, "Line to freehand", { replaced: replaceMap(pairs.map(([el, stroke]) => [el, [stroke]])), select: pairs.map(([, stroke]) => stroke.id) });
      },
    },
    {
      id: "taper-stroke",
      label: "Taper stroke…",
      keywords: ["pressure", "brush", "calligraphy", "organic", "thick", "thin", "freedraw"],
      when: { min: 1, types: ["freedraw", "line", "arrow"] },
      hint: "Varies the thickness along a stroke",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const sources = env.selected(editor.app, selectOpts).filter((el) => (el.type === "freedraw" || isLine(el)) && !el.elbowed);
        if (!sources.length) return env.toast("Select a line or freehand stroke first");
        const values = await env.form({
          title: "Taper stroke",
          submitLabel: "Apply",
          fields: [{ key: "profile", label: "Profile", type: "select", value: last.get("profile") ?? "thick-thin", options: PROFILES.map((p) => ({ value: p.id, label: p.label })) }],
        });
        if (!values) return;
        const profile = String(values.profile);
        if (!PROFILES.some((p) => p.id === profile)) return env.toast("Pick one of the profiles");
        last.set("profile", profile);
        const changed = new Map();
        const pairs = [];
        const select = [];
        for (const el of sources) {
          const res = taperStroke(el, profile, { newId: env.newId });
          if (!res) continue;
          if (res.patch) { changed.set(el.id, bump(el, res.patch)); select.push(el.id); } else { pairs.push([el, [res.replacement]]); select.push(res.replacement.id); }
        }
        if (!select.length) return env.toast("Those strokes are too short to taper");
        write(env, editor, "Taper stroke", { changed, replaced: replaceMap(pairs), select });
      },
    },
    {
      id: "even-stroke",
      label: "Even-width stroke",
      keywords: ["constant", "pressure", "freedraw", "uniform", "pen"],
      when: { min: 1, types: ["freedraw"] },
      hint: "Makes a pen stroke one even width",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const patches = env.selected(editor.app, selectOpts).map((el) => [el, evenWidthPatch(el)]).filter(([, p]) => p);
        if (!patches.length) return env.toast("Select a freehand stroke first");
        write(env, editor, "Even-width stroke", { changed: new Map(patches.map(([el, p]) => [el.id, bump(el, p)])), select: patches.map(([el]) => el.id) });
      },
    },
    {
      id: "highlighter",
      label: "Highlighter stroke",
      keywords: ["marker", "translucent", "freedraw", "pen", "back"],
      when: { min: 1, types: ["freedraw"] },
      hint: "Makes strokes translucent and sends them behind",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const patches = env.selected(editor.app, selectOpts).map((el) => [el, highlighterPatch(el)]).filter(([, p]) => p);
        if (!patches.length) return env.toast("Select a freehand stroke first");
        const changed = new Map(patches.map(([el, p]) => [el.id, bump(el, p)]));
        const ok = write(env, editor, "Highlighter stroke", {
          changed, select: patches.map(([el]) => el.id),
          reorder: (next) => [...next.filter((el) => changed.has(el.id)), ...next.filter((el) => !changed.has(el.id))],
        });
        if (ok !== false) env.toast("Strokes sent to the back. Where they overlap they darken.");
      },
    },
    {
      id: "split-ellipse",
      label: "Split ellipse…",
      keywords: ["cut", "arc", "slice", "divide", "circle"],
      when: { min: 1, types: ["ellipse"] },
      hint: "Cuts an ellipse into pieces along the lines",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const sel = env.selected(editor.app, selectOpts);
        const ellipses = sel.filter((el) => el.type === "ellipse" && live(el));
        if (ellipses.length !== 1) return env.toast("Select one ellipse, and the lines that cut it");
        const values = await env.form({
          title: "Split ellipse",
          submitLabel: "Split",
          fields: [{ key: "close", label: "Close each piece along the cut", type: "checkbox", value: last.get("close") ?? true }],
        });
        if (!values) return;
        const closeAlong = !!values.close;
        last.set("close", closeAlong);
        const ellipse = ellipses[0];
        let cutters = sel.filter((el) => isLine(el));
        if (!cutters.length) cutters = (env.live?.(editor.app) ?? []).filter((el) => isLine(el));
        const res = splitEllipse(ellipse, cutters, { closeAlong, newId: env.newId });
        if (!res.pieces.length) return env.toast("That ellipse has no size");
        write(env, editor, "Split ellipse", { replaced: replaceMap([[ellipse, res.pieces]]), select: res.pieces.map((p) => p.id) });
        if (!res.cut) env.toast("No line crosses the ellipse, so it became a line");
        return undefined;
      },
    },
    {
      id: "pie-wedge",
      label: "Pie wedge…",
      keywords: ["pie", "slice", "sector", "chart", "ellipse", "arc"],
      when: "any",
      hint: "Cuts a wedge from an ellipse, or draws a new one",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const sel = env.selected(editor.app, selectOpts);
        const ellipse = sel.find((el) => el.type === "ellipse" && live(el));
        if (sel.length && !ellipse) return env.toast("Select an ellipse, or clear the selection");
        const values = await env.form({
          title: "Pie wedge",
          submitLabel: "Create",
          fields: [
            { key: "start", label: "Start angle (degrees)", type: "number", value: last.get("start") ?? 0, min: -360, max: 360, step: 1, hint: "0 is to the right, clockwise" },
            { key: "sweep", label: "Sweep (degrees)", type: "number", value: last.get("sweep") ?? 90, min: 1, max: 359, step: 1 },
          ],
        });
        if (!values) return;
        const start = Number(values.start);
        const sweep = Number(values.sweep);
        if (!Number.isFinite(start) || !Number.isFinite(sweep) || sweep < 1 || sweep > 359) return env.toast("Sweep needs a number from 1 to 359");
        last.set("start", start);
        last.set("sweep", sweep);
        let source = ellipse;
        if (!source) {
          const c = env.center(editor.app);
          source = newElement("ellipse", { x: c.x - 100, y: c.y - 100, width: 200, height: 200, backgroundColor: "#a5d8ff", fillStyle: "solid" }, { newId: env.newId });
        }
        const wedge = pieWedge(source, start, sweep, { newId: env.newId });
        if (!wedge) return env.toast("That ellipse has no size");
        if (ellipse) write(env, editor, "Pie wedge", { replaced: replaceMap([[ellipse, [wedge]]]), select: [wedge.id] });
        else env.insert(editor, "Pie wedge", [wedge]);
        return undefined;
      },
    },
    {
      id: "fill-open-line",
      label: "Fill open line…",
      keywords: ["shadow", "hachure", "shade", "area", "arc"],
      when: { min: 1, types: ["line", "arrow", "freedraw"] },
      hint: "Shades the area an open line encloses",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const open = env.selected(editor.app, selectOpts).filter((el) => isOpenStroke(el) && el.points.length >= 3);
        if (!open.length) return env.toast("Select an open line first");
        const values = await env.form({
          title: "Fill open line",
          submitLabel: "Fill",
          fields: [
            { key: "color", label: "Fill colour", type: "color", value: last.get("color") ?? "#696969" },
            { key: "fillStyle", label: "Fill style", type: "select", value: last.get("fillStyle") ?? "hachure", options: FILL_STYLES },
            { key: "inherit", label: "Use the line's stroke width", type: "checkbox", value: last.get("inherit") ?? true },
            { key: "group", label: "Group with the line", type: "checkbox", value: last.get("group") ?? true },
          ],
        });
        if (!values) return;
        const fillStyle = String(values.fillStyle);
        if (!FILL_STYLES.some((f) => f.value === fillStyle)) return env.toast("Pick a fill style");
        const color = /^#[0-9a-fA-F]{6}$/.test(String(values.color)) ? String(values.color) : "#696969";
        for (const [k, v] of Object.entries({ color, fillStyle, inherit: !!values.inherit, group: !!values.group })) last.set(k, v);
        const pairs = open.map((el) => {
          const groupId = values.group ? env.newId() : null;
          return [el, shadowFor(el, { color, fillStyle, inheritWidth: !!values.inherit, groupId, newId: env.newId }), groupId];
        }).filter(([, shadow]) => shadow);
        if (!pairs.length) return env.toast("Select an open line first");
        const expanded = new Map(pairs.map(([el, shadow, groupId]) => [el.id, [shadow, groupId ? bump(el, { groupIds: [...(el.groupIds || []), groupId] }) : el]]));
        write(env, editor, "Fill open line", { expanded, select: pairs.flatMap(([el, shadow]) => [shadow.id, el.id]) });
        return undefined;
      },
    },
  ];
}
