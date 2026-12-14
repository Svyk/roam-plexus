// Lines pack: shapes to lines, joining, closing, freehand conversions, pen profiles, ellipse cuts, pie wedges, open-line fills.
// Same contract as arrows.js. Geometry lives in model/line-tools.js; the rows only wire selection, one write and the toast.
// Pie wedges and split-ellipse pieces carry customData.plexusArc (model/polygon-tools.js). setup(env) shows two angle
// handles on a single selected wedge or arc while a drawing is open (FORK-25): dragging one previews the new outline and
// writes it on release as one undo step. It listens to the editor's change and scroll emitters only while a drawing is
// open; each change returns at once while a text is being typed, and the work itself waits for the next animation frame.
import { absPoints, bump, isContainer, newElement, replaceById } from "../model/elements.js";
import {
  FILL_STYLES, PROFILES, closeLinePatch, detachFrom, evenWidthPatch, expandInPlace, freehandToLine, highlighterPatch, isJoinable,
  isOpenStroke, joinLines, lineToFreehand, openLinePatch, pieWedge, replaceWith, shadowFor, shapeToLine, splitEllipse, taperStroke,
} from "../model/line-tools.js";
import { ARC_KEY, arcAbsPoints, arcFromPiece, arcHandles, arcOf, arcPatch, dragArc } from "../model/polygon-tools.js";
import { sceneToViewport, viewportToScene } from "../model/scene.js";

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

// The element with its arc description stored, or the element as it is when the description cannot be made.
const tagArc = (el, desc) => {
  if (!desc) return el;
  const patch = arcPatch(el, desc);
  return patch ? { ...el, customData: patch.customData } : el;
};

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
        if (res.cut) res.pieces = res.pieces.map((p) => tagArc(p, arcFromPiece(ellipse, absPoints(p), closeAlong)));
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
        const made = pieWedge(source, start, sweep, { newId: env.newId });
        if (!made) return env.toast("That ellipse has no size");
        const wedge = tagArc(made, {
          kind: "pie", cx: source.x + source.width / 2, cy: source.y + source.height / 2, rx: source.width / 2, ry: source.height / 2,
          startDeg: start, sweepDeg: sweep, rot: Number.isFinite(source.angle) ? source.angle : 0,
        });
        if (ellipse) write(env, editor, "Pie wedge", { replaced: replaceMap([[ellipse, [wedge]]]), select: [wedge.id] });
        else env.insert(editor, "Pie wedge", [wedge]);
        return undefined;
      },
    },
    {
      id: "pie-slice",
      label: "Convert to pie slice",
      keywords: ["pie", "slice", "wedge", "sector", "pacman", "circle", "ellipse", "arc"],
      when: { min: 1, max: 1, types: ["ellipse"] },
      hint: "Turns the selected ellipse into an adjustable pie slice",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const sel = env.selected(editor.app, selectOpts);
        const ellipses = sel.filter((el) => el?.type === "ellipse" && live(el));
        const ellipse = ellipses.length === 1 && sel.every((el) => el === ellipses[0] || (el?.type === "text" && el.containerId === ellipses[0].id))
          ? ellipses[0]
          : null;
        if (!ellipse) return env.toast("Select one ellipse first");
        const start = 45;
        const sweep = 270;
        const made = pieWedge(ellipse, start, sweep, { newId: env.newId });
        if (!made) return env.toast("That ellipse has no size");
        const wedge = tagArc(made, {
          kind: "pie", cx: ellipse.x + ellipse.width / 2, cy: ellipse.y + ellipse.height / 2, rx: ellipse.width / 2, ry: ellipse.height / 2,
          startDeg: start, sweepDeg: sweep, rot: Number.isFinite(ellipse.angle) ? ellipse.angle : 0,
        });
        write(env, editor, "Convert to pie slice", { replaced: replaceMap([[ellipse, [wedge]]]), select: [wedge.id] });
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

// ---- angle handles for pie wedges and arcs (FORK-25) ----

const HANDLE_PX = 12;
const SVG_NS = "http://www.w3.org/2000/svg";

const viewState = (ed) => {
  const st = ed.app?.state ?? {};
  const rect = ed.el?.getBoundingClientRect?.();
  return rect ? { ...st, offsetLeft: rect.left, offsetTop: rect.top } : st;
};

// The single selected, unlocked wedge or arc of the open drawing with its description, or null.
function selectedArc(env, ed) {
  const st = ed.app?.state ?? {};
  if (st.editingTextElement || st.editingLinearElement || st.newElement || st.multiElement || st.selectedElementsAreBeingDragged) return null;
  const ids = Object.keys(st.selectedElementIds ?? {}).filter((id) => st.selectedElementIds[id]);
  if (ids.length !== 1) return null;
  const el = env.live(ed.app).find((x) => x.id === ids[0]);
  if (!el || el.locked) return null;
  const desc = arcOf(el);
  return desc ? { el, desc } : null;
}

export function setup(env) {
  const doc = env.doc;
  const win = env.win ?? globalThis;
  if (!doc?.createElement) return () => {};
  let ed = null;
  let offs = [];
  let layer = null;
  let current = null;
  let drag = null;
  let frame = null;

  const useRaf = typeof win.requestAnimationFrame === "function" && typeof win.cancelAnimationFrame === "function";
  const raf = (fn) => (useRaf ? win.requestAnimationFrame(fn) : (typeof win.setTimeout === "function" ? win : globalThis).setTimeout(fn, 16));
  const caf = (h) => (useRaf ? win.cancelAnimationFrame(h) : (typeof win.clearTimeout === "function" ? win : globalThis).clearTimeout(h));

  const removeLayer = () => {
    try { layer?.root?.remove?.(); } catch { /* already gone */ }
    layer = null;
  };

  const ensureLayer = () => {
    if (layer) return layer;
    const root = doc.createElement("div");
    root.className = "plexus-portal plexus-arc-handles";
    const svg = doc.createElementNS?.(SVG_NS, "svg");
    let path = null;
    if (svg) {
      svg.setAttribute("class", "plexus-arc-preview");
      path = doc.createElementNS(SVG_NS, "polyline");
      svg.appendChild(path);
      root.appendChild(svg);
    }
    const handle = (which, title) => {
      const h = doc.createElement("div");
      h.className = `plexus-arc-handle plexus-arc-handle-${which}`;
      h.title = title;
      h.setAttribute?.("role", "slider");
      h.addEventListener("pointerdown", (e) => startDrag(e, which));
      root.appendChild(h);
      return h;
    };
    const start = handle("start", "Drag to change the start angle");
    const end = handle("end", "Drag to change the sweep");
    doc.body?.appendChild(root);
    layer = { root, svg, path, start, end };
    return layer;
  };

  const place = (node, p) => {
    node.style.left = `${Math.round(p.x - HANDLE_PX / 2)}px`;
    node.style.top = `${Math.round(p.y - HANDLE_PX / 2)}px`;
  };

  const drawPreview = (desc, state) => {
    if (!layer?.svg || !layer.path) return;
    const pts = desc ? arcAbsPoints(desc) : null;
    if (!pts) { layer.svg.style.display = "none"; return; }
    layer.svg.style.display = "";
    layer.path.setAttribute("points", pts.map(([x, y]) => {
      const v = sceneToViewport({ x, y, appState: state });
      return `${v.x.toFixed(1)},${v.y.toFixed(1)}`;
    }).join(" "));
  };

  const render = () => {
    frame = null;
    if (!ed || drag) return;
    const hit = selectedArc(env, ed);
    current = hit;
    if (!hit) { removeLayer(); return; }
    const state = viewState(ed);
    const h = arcHandles(hit.desc);
    const l = ensureLayer();
    place(l.start, sceneToViewport({ x: h.start[0], y: h.start[1], appState: state }));
    place(l.end, sceneToViewport({ x: h.end[0], y: h.end[1], appState: state }));
    drawPreview(null, state);
  };

  const schedule = (_els, appState) => {
    if (appState?.editingTextElement) return;
    if (frame != null || drag) return;
    frame = raf(render);
  };

  function startDrag(e, which) {
    if (!ed || !current || (e.button !== undefined && e.button !== 0)) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    const target = e.currentTarget ?? e.target;
    try { target?.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
    drag = { which, id: current.el.id, desc: current.desc, next: current.desc, target, pointerId: e.pointerId };
    const move = (ev) => {
      if (!drag || ev.pointerId !== drag.pointerId) return;
      ev.preventDefault?.();
      const state = viewState(ed);
      const p = viewportToScene({ x: ev.clientX, y: ev.clientY, appState: state });
      const next = dragArc(drag.desc, drag.which, [p.x, p.y], { snap: ev.shiftKey ? 15 : 1 });
      if (!next) return;
      drag.next = next;
      const h = arcHandles(next);
      place(layer.start, sceneToViewport({ x: h.start[0], y: h.start[1], appState: state }));
      place(layer.end, sceneToViewport({ x: h.end[0], y: h.end[1], appState: state }));
      drawPreview(next, state);
    };
    const finish = (ev) => {
      if (!drag || (ev && ev.pointerId !== drag.pointerId)) return;
      const done = drag;
      drag = null;
      for (const off of dragOffs.splice(0)) off();
      try { done.target?.releasePointerCapture?.(done.pointerId); } catch { /* already released */ }
      const changed = ev?.type === "pointerup" && (done.next.startDeg !== done.desc.startDeg || done.next.sweepDeg !== done.desc.sweepDeg);
      if (changed && ed) {
        env.apply(ed, done.which === "start" ? "Arc start angle" : "Arc sweep", (cur) => {
          const el = cur.find((x) => x.id === done.id && !x.isDeleted);
          const patch = el && !el.locked ? arcPatch(el, done.next) : null;
          return patch ? replaceById(cur, new Map([[el.id, bump(el, patch)]])) : cur;
        }, { select: [done.id] });
      }
      schedule();
    };
    const dragOffs = [
      env.listen(doc, "pointermove", move, { capture: true }),
      env.listen(doc, "pointerup", finish, { capture: true }),
      env.listen(doc, "pointercancel", finish, { capture: true }),
    ];
    drag.offs = dragOffs;
  }

  const detach = () => {
    for (const off of offs) { try { off?.(); } catch { /* already gone */ } }
    offs = [];
    if (frame != null) { caf(frame); frame = null; }
    if (drag) { for (const off of drag.offs ?? []) off(); drag = null; }
    removeLayer();
    current = null;
    ed = null;
  };

  const attach = (editor) => {
    detach();
    if (!editor?.app) return;
    ed = editor;
    const on = (emitter, fn) => {
      try { const off = emitter?.on?.(fn); if (typeof off === "function") offs.push(off); } catch { /* no emitter */ }
    };
    on(editor.app.onChangeEmitter, schedule);
    on(editor.app.onScrollChangeEmitter, () => schedule());
    schedule();
  };

  const offOpen = env.onEditorOpen?.(attach);
  const offClose = env.onEditorClose?.(detach);
  return () => {
    detach();
    if (typeof offOpen === "function") offOpen();
    if (typeof offClose === "function") offClose();
  };
}

export { ARC_KEY };
