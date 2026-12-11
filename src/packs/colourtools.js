// Colour tools pack: a Fill tool (paint bucket), a Pick colour tool (eyedropper) and the Colours tab of the side panel
// (per-colour remap of a selection or drawing, SVG pictures included). Same contract as arrows.js. The geometry is in
// model/fill-raster.js, the colour maths in model/colour-remap.js, the tab in view/colour-panel.js.
// setup(env) installs one capture keydown listener on the document; it returns at once unless the key is G or Shift+Alt+D.
// A tool adds its pointer listeners only while it is active and removes them (and its overlay and cursor) when it ends.
import { bump } from "../model/elements.js";
import { matchesSpec, parseCustomKeys, resolveKey } from "../model/keymap.js";
import { remapPlan } from "../model/colour-remap.js";
import {
  insertAt, patchOne, planFillClick, prepareRaster, previewRing, sampleHex, sceneSignature,
} from "../model/fill-raster.js";
import { sceneToViewport, viewportToScene } from "../model/scene.js";
import { parseColor } from "../model/style-tools.js";
import { createColoursTab } from "../view/colour-panel.js";
import { closeAllSidePanels, openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";

export const id = "colourtools";
export const group = "Style";

export const FILL_HOTKEY = "G";
// Shift+Alt+D (dropper): Alt+I belongs to the mind map and Shift+Alt+I to Create image region.
export const PICK_HOTKEY = "Shift+Alt+D";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const STATIC = "canvas.excalidraw__canvas.static";
const NATIVE_TOOLBAR = ".App-toolbar, .App-toolbar-content, [data-testid^='toolbar-']";
const HOVER_MS = 120;
const PICK_MS = 60;
const DEFAULT_FILL = "#a5d8ff";

const states = new WeakMap();
const stateFor = (env) => {
  let st = states.get(env);
  if (!st) { st = { tool: null, picked: null, tab: null, unregister: null }; states.set(env, st); }
  return st;
};

const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };
const inToolbar = (target) => { try { return !!target?.closest?.(NATIVE_TOOLBAR); } catch { return false; } };

function stopEvent(e) {
  try { e.preventDefault?.(); } catch { /* not cancelable */ }
  try { e.stopPropagation?.(); } catch { /* already stopped */ }
  try { e.stopImmediatePropagation?.(); } catch { /* already stopped */ }
}

const isTyping = (target) => {
  const tag = String(target?.tagName ?? "").toLowerCase();
  return tag === "input" || tag === "textarea" || target?.isContentEditable === true;
};

const stateOf = (ed) => { try { return ed?.app?.state ?? {}; } catch { return {}; } };

// The colour a fill takes: the background colour in use, else the last picked colour, else a light blue.
export function fillColour(appState, picked) {
  const bg = appState?.currentItemBackgroundColor;
  if (typeof bg === "string" && parseColor(bg)) return bg;
  return picked && parseColor(picked) ? picked : DEFAULT_FILL;
}

function stopTool(st) {
  const tool = st.tool;
  if (!tool) return;
  st.tool = null;
  tool.stop();
}

// Builds a running tool. `kind` is "fill" or "pick". Returns null when no drawing is open.
function startTool(env, st, kind) {
  stopTool(st);
  const ed = env.need();
  if (!ed) return null;
  const doc = env.doc;
  const offs = [];
  const uid = ed.drawingUid;
  const win = env.win ?? globalThis;
  const canvasEl = (() => { try { return doc.querySelector?.(CANVAS) ?? null; } catch { return null; } })();
  const oldCursor = canvasEl?.style?.cursor ?? "";
  if (canvasEl?.style) canvasEl.style.cursor = kind === "fill" ? "crosshair" : "copy";
  const overlay = doc.createElement("div");
  overlay.className = kind === "fill" ? "plexus-fill-overlay" : "plexus-pick-overlay";
  overlay.setAttribute("aria-hidden", "true");
  doc.body.append(overlay);
  const tool = { kind, uid, timer: null, at: -Infinity, last: null, raster: null, rasterKey: "", shown: "" };

  const live = () => {
    const now = env.editor();
    if (!now || now.drawingUid !== uid) { stopTool(st); return null; }
    return now;
  };

  const rasterFor = (cur) => {
    const app = cur.app;
    const s = stateOf(cur);
    const elements = env.all(app);
    const key = `${sceneSignature(elements)}|${s.scrollX},${s.scrollY},${s.zoom?.value},${s.width},${s.height},${s.offsetLeft},${s.offsetTop}`;
    if (tool.rasterKey !== key) { tool.raster = prepareRaster(elements, s); tool.rasterKey = key; }
    return { elements, raster: tool.raster };
  };

  const showRing = (ring, cur) => {
    if (!ring) { if (tool.shown) { overlay.innerHTML = ""; tool.shown = ""; } return; }
    const s = stateOf(cur);
    const pts = ring.map(([x, y]) => { const v = sceneToViewport({ x, y, appState: s }); return `${Math.round(v.x * 10) / 10},${Math.round(v.y * 10) / 10}`; }).join(" ");
    if (pts === tool.shown) return;
    tool.shown = pts;
    overlay.innerHTML = `<svg class="plexus-fill-svg" width="100%" height="100%"><polygon class="plexus-fill-tint" points="${pts}"/></svg>`;
  };

  const sampleAt = (cur, x, y) => {
    let hex = null;
    try {
      const canvas = doc.querySelector?.(STATIC) ?? canvasEl;
      const rect = canvas?.getBoundingClientRect?.();
      if (canvas && rect && rect.width > 0 && rect.height > 0) {
        const ctx = canvas.getContext?.("2d");
        if (ctx) hex = sampleHex(ctx, ((x - rect.left) * canvas.width) / rect.width, ((y - rect.top) * canvas.height) / rect.height);
      }
    } catch { hex = null; }
    if (hex) return hex;
    const bg = stateOf(cur).viewBackgroundColor;
    return typeof bg === "string" && parseColor(bg) ? bg : "#ffffff";
  };

  const paint = () => {
    const cur = live();
    if (!cur || !tool.last) return;
    const { x, y } = tool.last;
    if (tool.kind === "fill") {
      const point = viewportToScene({ x, y, appState: stateOf(cur) });
      const { elements, raster } = rasterFor(cur);
      showRing(previewRing({ elements, raster, point }), cur);
    } else {
      const hex = sampleAt(cur, x, y);
      overlay.style.setProperty?.("--plexus-pick-colour", hex);
      overlay.style.left = `${x + 16}px`;
      overlay.style.top = `${y + 16}px`;
      overlay.setAttribute("data-colour", hex);
    }
  };

  const throttled = () => {
    const wait = tool.kind === "fill" ? HOVER_MS : PICK_MS;
    const now = Date.now();
    if (now - tool.at >= wait) { tool.at = now; paint(); return; }
    if (tool.timer === null) {
      tool.timer = (win.setTimeout ?? setTimeout)(() => { tool.timer = null; tool.at = Date.now(); paint(); }, wait - (now - tool.at));
    }
  };

  const click = (e) => {
    const cur = live();
    if (!cur) return;
    if (tool.kind === "pick") {
      const hex = sampleAt(cur, e.clientX, e.clientY);
      const background = !!e.altKey;
      st.picked = hex;
      env.setAppState(cur, background ? { currentItemBackgroundColor: hex } : { currentItemStrokeColor: hex });
      const key = background ? "backgroundColor" : "strokeColor";
      const chosen = env.selected(cur.app).filter((el) => !el.locked && el.type !== "image");
      if (chosen.length) {
        const ids = new Set(chosen.map((el) => el.id));
        env.apply(cur, "Pick colour", (current) => current.map((el) => (ids.has(el.id) ? bump(el, { [key]: hex }) : el)));
      }
      env.toast(`${background ? "Fill" : "Stroke"} colour ${hex}`);
      stopTool(st);
      return;
    }
    const s = stateOf(cur);
    const point = viewportToScene({ x: e.clientX, y: e.clientY, appState: s });
    const { elements, raster } = rasterFor(cur);
    const plan = planFillClick({ elements, appState: s, point, color: fillColour(s, st.picked), newId: env.newId, raster });
    if (plan.error) { env.toast(plan.error); return; }
    if (plan.recolour) {
      const { recolour, patch } = plan;
      env.apply(cur, "Fill", (current) => patchOne(current, recolour.id, patch));
    } else {
      const { added, at } = plan;
      env.apply(cur, "Fill", (current) => insertAt(current, added, at));
    }
    tool.rasterKey = "";
    showRing(null, cur);
  };

  const onDown = (e) => {
    if (inToolbar(e.target) && !onCanvas(e.target)) { stopTool(st); return; }
    if (!onCanvas(e.target) || e.button > 0) return;
    stopEvent(e);
    click(e);
  };
  const onSwallow = (e) => { if (onCanvas(e.target)) stopEvent(e); };
  const onMove = (e) => { if (onCanvas(e.target)) { tool.last = { x: e.clientX, y: e.clientY }; throttled(); } };
  const onKey = (e) => {
    if (e.key === "Shift" || e.key === "Control" || e.key === "Meta" || e.key === "Alt") return;
    if (e.key === "Escape") { stopTool(st); return; }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) stopTool(st);
  };
  offs.push(
    env.listen(doc, "pointerdown", onDown, { capture: true }),
    env.listen(doc, "pointerup", onSwallow, { capture: true }),
    env.listen(doc, "click", onSwallow, { capture: true }),
    env.listen(doc, "dblclick", onSwallow, { capture: true }),
    env.listen(doc, "pointermove", onMove, { capture: true, passive: true }),
    env.listen(doc, "keydown", onKey, { capture: true }),
  );
  tool.stop = () => {
    for (const off of offs.splice(0)) off();
    if (tool.timer !== null) { (win.clearTimeout ?? clearTimeout)(tool.timer); tool.timer = null; }
    try { overlay.remove(); } catch { /* already gone */ }
    if (canvasEl?.style) canvasEl.style.cursor = oldCursor;
  };
  st.tool = tool;
  return tool;
}

export function setup(env) {
  const st = stateFor(env);
  const onKey = (e) => {
    const overrides = parseCustomKeys(env.settings?.()?.customKeys);
    const fillSpec = resolveKey("fill", overrides);
    const pickSpec = resolveKey("pick", overrides);
    const fill = !!fillSpec && matchesSpec(e, fillSpec);
    const pick = !!pickSpec && matchesSpec(e, pickSpec);
    if (!fill && !pick) return;
    if (e.isComposing || isTyping(e.target)) return;
    const ed = env.editor();
    if (!ed) return;
    const outer = ed.outer ?? null;
    if (outer?.contains && e.target && e.target !== env.doc.body && !outer.contains(e.target)) return;
    if (stateOf(ed).editingTextElement) return;
    stopEvent(e);
    const kind = fill ? "fill" : "pick";
    if (st.tool?.kind === kind) { stopTool(st); return; }
    startTool(env, st, kind);
    env.toast(kind === "fill" ? "Fill: click an area. Esc or V to stop" : "Pick colour: click the canvas. Alt-click for the fill colour");
  };
  const removers = [env.listen(env.doc, "keydown", onKey, { capture: true })];
  coloursTab(env, st);
  const offClose = env.onEditorClose?.(() => stopTool(st));
  return () => {
    for (const r of removers) r();
    offClose?.();
    stopTool(st);
    try { st.unregister?.(); } catch { /* already gone */ }
    st.unregister = null;
    st.tab = null;
    closeAllSidePanels(env.doc);
  };
}

const unlocked = (el) => el && !el.locked && !el.isDeleted;

function coloursTab(env, st) {
  if (st.tab) return st.tab;
  const filesOf = (ed) => ed?.app?.files ?? ed?.app?.getFiles?.() ?? {};
  const scope = (ed) => {
    const chosen = env.selected(ed.app).filter(unlocked);
    return chosen.length ? { elements: chosen, selected: true } : { elements: env.live(ed.app), selected: false };
  };
  st.tab = createColoursTab({
    doc: env.doc,
    editor: () => env.editor(),
    scope,
    all: (ed) => env.live(ed.app),
    files: filesOf,
    canvas: (ed) => stateOf(ed).viewBackgroundColor ?? "#ffffff",
    onScene: (ed, cb) => { const off = ed?.app?.onChangeEmitter?.on?.(cb); return typeof off === "function" ? off : null; },
    toast: (m) => env.toast(m),
    apply: (mapping) => {
      const ed = env.editor();
      if (!ed) return false;
      const plan = remapPlan(scope(ed).elements, filesOf(ed), mapping);
      if (!plan.patches.size) return { ok: true, elements: 0, pictures: 0 };
      if (plan.newFiles.length && !env.addFiles(ed, plan.newFiles)) { env.toast("Could not add the picture files"); return false; }
      const ok = env.apply(ed, "Remap colours", (current) => current.map((el) => (plan.patches.has(el.id) ? bump(el, plan.patches.get(el.id)) : el)));
      return { ok: ok !== false, elements: plan.elements, pictures: plan.pictures };
    },
  });
  st.unregister = registerPanelTab(st.tab);
  return st.tab;
}

export function commands(env) {
  const st = stateFor(env);
  const interactive = (run) => () => {
    if (env.scripted?.()) { env.toast("This tool needs the pointer, not a scripted run"); return undefined; }
    return run();
  };
  const toggle = (kind, message) => interactive(() => {
    if (!env.need()) return;
    if (st.tool?.kind === kind) { stopTool(st); return; }
    if (startTool(env, st, kind)) env.toast(message);
  });
  return [
    {
      id: "fill-tool",
      label: "Fill tool",
      keywords: ["bucket", "paint", "flood", "fill", "colour", "color", "area", "enclosed", "g"],
      when: "any", interactive: true, hotkey: FILL_HOTKEY,
      hint: `Click inside an area to fill it (${FILL_HOTKEY})`,
      run: toggle("fill", "Fill: click an area. Esc or V to stop"),
    },
    {
      id: "pick-colour",
      label: "Pick colour",
      keywords: ["eyedropper", "sample", "pipette", "colour", "color", "picker", "copy colour"],
      when: "any", interactive: true, hotkey: PICK_HOTKEY,
      hint: `Click the canvas to take its colour (${PICK_HOTKEY})`,
      run: toggle("pick", "Pick colour: click the canvas. Alt-click for the fill colour"),
    },
    {
      id: "remap-colours",
      label: "Remap colours",
      keywords: ["colours", "palette", "recolour", "swap", "svg", "icon", "dark", "panel", "replace colour"],
      when: "any", interactive: true,
      hint: "Lists the colours in use and changes one everywhere",
      run: interactive(() => {
        const ed = env.need();
        if (!ed) return undefined;
        coloursTab(env, st);
        const handle = openSidePanel({
          doc: env.doc, tab: "colours", host: ed.outer ?? null,
          focusCanvas: () => { const el = env.editor()?.el; if (!el?.focus) return false; el.focus(); return true; },
        });
        if (!handle) env.toast("Could not open the panel", { kind: "error" });
        else sidePanelHandle()?.refresh?.();
        return undefined;
      }),
    },
  ];
}
