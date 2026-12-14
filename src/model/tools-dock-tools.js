// Pure logic for the tools dock: pin glyphs, which pins show and dim, pen click rules, pen swatches, position.
// No DOM, no editor. The pack (src/packs/toolsdock.js) and the view (src/view/tools-dock.js) call these.
import { applies, whyNot } from "./command-rank.js";

export const DOCK_STORAGE_KEY = "plexus-tools-dock";
export const DOCK_MODES = Object.freeze(["auto", "always", "off"]);
export const DOCK_LAYOUTS = Object.freeze(["island", "rail", "grid"]);
export const DOUBLE_MS = 500;
export const PEN_STRIP = 6;
export const MARGIN = 8;

const SKIP_WORDS = new Set(["the", "a", "an", "to", "of", "and"]);

export const dockModeOf = (value) => (DOCK_MODES.includes(value) ? value : "auto");
export const dockLayoutOf = (value) => (DOCK_LAYOUTS.includes(value) ? value : "island");
export const nextDockLayout = (layout) => {
  const cur = dockLayoutOf(layout);
  return DOCK_LAYOUTS[(DOCK_LAYOUTS.indexOf(cur) + 1) % DOCK_LAYOUTS.length];
};

// Shown when the setting is "always", or "auto" and at least one command is pinned. Never in view or zen mode.
export function dockVisible(mode, pinCount, state) {
  if (state?.viewModeEnabled || state?.zenModeEnabled) return false;
  if (mode === "always") return true;
  if (mode === "off") return false;
  return pinCount > 0;
}

// The command that flips the dock stores "always" when it is hidden now and "off" when it is shown.
export const nextDockMode = (mode, pinCount) => (dockVisible(mode, pinCount, null) ? "off" : "always");

const lettersOf =(text) => String(text ?? "").replace(/[….]+$/u, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Two letters for one row: its own `icon` string, else the first letters of the first two words that are not filler.
export function glyphOf(row) {
  const icon = typeof row?.icon === "string" ? row.icon.trim() : "";
  if (icon) return icon.slice(0, 2);
  const words = lettersOf(row?.label);
  const keep = words.filter((w) => !SKIP_WORDS.has(w.toLowerCase()));
  const use = keep.length ? keep : words;
  if (!use.length) return "?";
  if (use.length === 1) return use[0].charAt(0).toUpperCase() + use[0].charAt(1).toLowerCase();
  return (use[0].charAt(0) + use[1].charAt(0)).toUpperCase();
}

// Glyphs for a list of rows. A second row with the same glyph gets the first and third letters of its label, then the
// first and fourth, and so on, until it is unique.
export function assignGlyphs(rows) {
  const taken = new Set();
  return rows.map((row) => {
    let g = glyphOf(row);
    if (taken.has(g)) {
      const letters = lettersOf(row?.label).join("");
      for (let k = 2; k < letters.length; k += 1) {
        const alt = (letters.charAt(0) + letters.charAt(k)).toUpperCase();
        if (!taken.has(alt)) { g = alt; break; }
      }
    }
    taken.add(g);
    return g;
  });
}

// The pinned ids that still name a command, in pin order. An unknown id is dropped from the view (not from the stored list).
export function pinRows(pins, commands) {
  const byId = new Map((commands ?? []).map((c) => [c.id, c]));
  const out = [];
  for (const id of pins ?? []) {
    const row = byId.get(id);
    if (row) out.push(row);
  }
  return out;
}

// { dim, why }: a pin whose `when` does not fit the selection is dimmed and says why.
export function pinState(row, selection) {
  if (applies(row?.when, selection) === "no") return { dim: true, why: whyNot(row.when, selection) };
  return { dim: false, why: "" };
}

export function pinTitle(row, state) {
  const hint = typeof row?.hint === "string" ? row.hint.trim() : "";
  const key = typeof row?.hotkey === "string" ? row.hotkey.trim() : "";
  const base = String(row?.label ?? "").replace(/[….]+$/u, "").trim();
  const text = hint ? `${base}. ${hint}` : base;
  const withKey = key ? `${text} (${key})` : text;
  return state?.dim ? `${withKey}. Needs: ${state.why}` : withKey;
}

// Unpin one id; returns { next, index } so an undo can put it back at the same place.
export function unpin(pins, id) {
  const list = Array.isArray(pins) ? pins : [];
  const index = list.indexOf(id);
  if (index === -1) return { next: [...list], index: -1 };
  return { next: list.filter((x) => x !== id), index };
}

export function repin(pins, id, index, cap = 12) {
  const list = (Array.isArray(pins) ? pins : []).filter((x) => x !== id);
  const at = Math.min(Math.max(0, Number.isInteger(index) ? index : list.length), list.length);
  list.splice(at, 0, id);
  return list.slice(0, cap);
}

// First click applies the pen, a click on the active pen puts the style back, a second click on the same pen within
// 500 ms opens its settings. `last` is { id, at } of the previous click or null. Returns { action, last }.
export function penClick({ penId, activeId, last, now }) {
  if (last && last.id === penId && now - last.at >= 0 && now - last.at <= DOUBLE_MS) return { action: "settings", last: null };
  return { action: activeId === penId ? "restore" : "apply", last: { id: penId, at: now } };
}

// The pens on the strip: the saved (custom) pens first, then the built-in ones, `cap` in all. Without this a saved pen
// would never show, because the built-in pens already fill the strip.
export function penStrip(all, builtinIds, cap = PEN_STRIP) {
  const builtin = new Set(builtinIds ?? []);
  const list = Array.isArray(all) ? all : [];
  return [...list.filter((p) => !builtin.has(p.id)), ...list.filter((p) => builtin.has(p.id))].slice(0, cap);
}

// A swatch drawn with CSS: a line as thick as the stroke, in the pen's colour at its opacity.
export function penSwatch(pen) {
  const width = Number(pen?.strokeWidth);
  const opacity = Number(pen?.opacity);
  return {
    thickness: Math.round(Math.min(10, Math.max(2, Number.isFinite(width) ? width : 2))),
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.1, opacity / 100)) : 1,
    color: typeof pen?.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(pen.color) ? pen.color : "currentColor",
  };
}

export function penTitle(pen) {
  const w = Number(pen?.strokeWidth);
  const o = Number(pen?.opacity);
  const bits = [Number.isFinite(w) ? `width ${w}` : "", Number.isFinite(o) && o < 100 ? `${Math.round(o)}% opacity` : ""].filter(Boolean);
  return `${pen?.label ?? "Pen"}${bits.length ? ` (${bits.join(", ")})` : ""}`;
}

const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// Keeps the dock inside the viewport with an 8 px margin. Without a size it only moves the corner in.
export function clampPosition(pos, size, view) {
  const vw = finite(view?.width) ?? 0;
  const vh = finite(view?.height) ?? 0;
  const w = finite(size?.width) ?? 0;
  const h = finite(size?.height) ?? 0;
  const maxX = Math.max(MARGIN, vw - w - MARGIN);
  const maxY = Math.max(MARGIN, vh - h - MARGIN);
  const x = finite(pos?.x) ?? MARGIN;
  const y = finite(pos?.y) ?? MARGIN;
  return { x: Math.round(Math.min(Math.max(x, MARGIN), maxX)), y: Math.round(Math.min(Math.max(y, MARGIN), maxY)) };
}

// Right edge, vertically centred. `obstacleLeft` is the left edge of the leftmost right-side panel on screen (Excalidraw's
// sidebar or the Plexus panel); with none the dock sits against the window edge.
export function defaultPosition(size, view, obstacleLeft = null) {
  const w = finite(size?.width) ?? 0;
  const h = finite(size?.height) ?? 0;
  const vw = finite(view?.width) ?? 0;
  const vh = finite(view?.height) ?? 0;
  const edge = finite(obstacleLeft);
  const right = edge !== null && edge > 0 && edge < vw ? edge : vw;
  return clampPosition({ x: right - w - MARGIN, y: (vh - h) / 2 }, size, view);
}

// Compact right-edge vertical rail: sits flush against the right edge of the canvas (or against the left edge of any
// open right-side panel such as Browse or Excalidraw's sidebar), vertically centred.
export function railPosition(size, view, obstacleLeft = null) {
  const w = finite(size?.width) ?? 36;
  const h = finite(size?.height) ?? 0;
  const vw = finite(view?.width) ?? 0;
  const vh = finite(view?.height) ?? 0;
  const edge = finite(obstacleLeft);
  const right = edge !== null && edge > 0 && edge < vw ? edge : vw;
  const x = Math.max(0, Math.round(right - w));
  const maxY = Math.max(MARGIN, vh - h - MARGIN);
  const y = Math.round(Math.min(Math.max((vh - h) / 2, MARGIN), maxY));
  return { x, y };
}

// Anchors the 5-column Tools quick-grid popout directly to the left of the compact rail (8 px gap),
// aligned with the rail's top edge and clamped inside the viewport.
export function popoutPosition(popoutSize, railPos, railSize, view) {
  const pw = finite(popoutSize?.width) ?? 186;
  const ph = finite(popoutSize?.height) ?? 0;
  const vw = finite(view?.width) ?? 0;
  const rw = finite(railSize?.width) ?? 36;
  const rx = finite(railPos?.x) ?? Math.max(0, vw - rw);
  const ry = finite(railPos?.y) ?? MARGIN;
  return clampPosition({ x: rx - pw - MARGIN, y: ry }, { width: pw, height: ph }, view);
}

// { x, y, min }: a bad or missing value gives null, so the caller uses the default place.
export function parseStored(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const x = finite(data.x);
  const y = finite(data.y);
  const min = data.min === true;
  if (x === null && y === null) return min ? { x: null, y: null, min } : null;
  if (x === null || y === null) return null;
  return { x, y, min };
}

export const serializeStored = (value) => JSON.stringify({ x: finite(value?.x), y: finite(value?.y), min: value?.min === true });

// Whether the panel shows. `override` is the choice made with the Tools button or the close button in this session:
// true shows it and false hides it whatever the setting says. View and zen mode hide it either way.
export function panelVisible({ mode, pinCount, state, override = null }) {
  if (state?.viewModeEnabled || state?.zenModeEnabled) return false;
  if (override === true) return true;
  if (override === false) return false;
  return dockVisible(mode, pinCount, state);
}

// The fixed sections of the tools panel, in order. Every id is a command id; one that names no command is left out of
// the view, and a command that is pinned shows in Pinned instead of here.
export const PANEL_SECTIONS = Object.freeze([
  { id: "insert", title: "Insert", ids: ["stickyNote", "note", "embed", "insertImage", "pack.files.insert-file", "pack.svg.insertIcon", "pack.shapes.bubble", "pack.mermaid.diagram"] },
  { id: "arrange", title: "Arrange", ids: ["pack.align.left", "pack.align.centre", "pack.align.right", "pack.align.top", "pack.align.middle", "pack.align.bottom", "pack.spacing.space-evenly", "pack.layout.auto"] },
  { id: "export", title: "Export", ids: ["exportDrawing", "pack.options.export-svg", "pack.options.export-svg-block", "exportScene", "copyMarkdown", "exportMermaid", "pack.print.print", "keepExport"] },
  { id: "view", title: "View", ids: ["pack.modes.view-mode", "pack.modes.zen-mode", "pack.gestures.find", "pack.view.zoomMenu", "pack.layers.layers", "pack.browser.browse", "focusMode", "present"] },
]);

// The sections the panel draws: Pinned first (only when something is pinned), then the fixed ones. Each button is
// { id, icon, glyph, transform, title, dim, pinned }; `icon` is null when no icon fits, and the view draws `glyph`.
// `iconOf(id, group)` and `transformOf(id)` come from model/command-icons.js; `selection` is a command-rank summary.
export function buildPanelSections({ pins, commands, selection, iconOf, transformOf, sections = PANEL_SECTIONS, separatePinned = true }) {
  const rows = new Map((commands ?? []).map((c) => [c.id, c]));
  const pinned = pinRows(pins, commands);
  const pinnedIds = new Set(pinned.map((r) => r.id));
  const made = (row, isPinned) => {
    const st = pinState(row, selection);
    const icon = iconOf?.(row.id, row.group) ?? null;
    return {
      id: row.id,
      icon,
      glyph: icon ? "" : glyphOf(row),
      transform: transformOf?.(row.id) ?? "",
      title: pinTitle(row, st),
      dim: st.dim,
      pinned: isPinned,
    };
  };
  const out = [];
  if (separatePinned && pinned.length) out.push({ id: "pinned", title: "Pinned", buttons: pinned.map((r) => made(r, true)) });
  for (const section of sections) {
    const buttons = [];
    for (const id of section.ids) {
      const row = rows.get(id);
      if (!row) continue;
      const isPinned = pinnedIds.has(id);
      if (separatePinned && isPinned) continue;
      buttons.push(made(row, isPinned));
    }
    if (buttons.length) out.push({ id: section.id, title: section.title, buttons });
  }
  return out;
}

// Compact 5-column Utility / Export / Insert quick-grid sections (similar to Obsidian Excalidraw's Tools Panel popup).
export const GRID_SECTIONS = Object.freeze([
  {
    id: "utility",
    title: "Utility",
    ids: [
      "pack.browser.browse", "pack.gestures.find", "pack.view.zoomMenu", "pack.layers.layers", "present",
      "pack.modes.view-mode", "pack.modes.zen-mode", "focusMode", "pack.align.left", "pack.layout.auto",
    ],
  },
  {
    id: "export",
    title: "Export",
    ids: [
      "exportDrawing", "pack.options.export-svg", "pack.options.export-svg-block", "copyMarkdown", "pack.print.print",
    ],
  },
  {
    id: "insert",
    title: "Insert",
    ids: [
      "stickyNote", "note", "embed", "insertImage", "pack.files.insert-file",
      "pack.svg.insertIcon", "pack.extras.latex", "pack.shapes.bubble", "pack.mermaid.diagram", "pack.frameworks.framework",
    ],
  },
]);

export function buildQuickGridSections({ pins, commands, selection, iconOf, transformOf, separatePinned = true }) {
  return buildPanelSections({ pins, commands, selection, iconOf, transformOf, sections: GRID_SECTIONS, separatePinned });
}

// Primary quick-access buttons always anchored near the top of the slim right-edge rail (right under the Tools grid
// popout toggle): Insert file, Embed block/page, and unified Browse.
export const RAIL_PRIMARY_IDS = Object.freeze([
  "pack.files.insert-file",
  "embed",
  "pack.browser.browse",
]);

// Curated compact quick-tools for the right-edge vertical rail when few commands are pinned.
export const RAIL_QUICK_IDS = Object.freeze([
  "pack.browser.browse",
  "pack.files.insert-file",
  "embed",
  "stickyNote",
  "note",
  "pack.svg.insertIcon",
  "pack.align.left",
  "pack.layout.auto",
  "present",
]);

// Builds the compact groups for rail mode: [{ id: "browse" | "pinned" | "quick", buttons }].
export function buildRailGroups({ pins, commands, selection, iconOf, transformOf, quickIds = RAIL_QUICK_IDS, primaryIds = RAIL_PRIMARY_IDS }) {
  const rows = new Map((commands ?? []).map((c) => [c.id, c]));
  const pinned = pinRows(pins, commands);
  const pinnedSet = new Set(pinned.map((p) => p.id));
  const used = new Set();
  const made = (row, isPinned) => {
    const st = pinState(row, selection);
    const icon = iconOf?.(row.id, row.group) ?? null;
    return {
      id: row.id,
      icon,
      glyph: icon ? "" : glyphOf(row),
      transform: transformOf?.(row.id) ?? "",
      title: pinTitle(row, st),
      dim: st.dim,
      pinned: isPinned,
    };
  };
  const out = [];
  const primaryButtons = [];
  for (const id of primaryIds) {
    if (used.has(id)) continue;
    const row = rows.get(id);
    if (!row) continue;
    used.add(row.id);
    primaryButtons.push(made(row, pinnedSet.has(row.id)));
  }
  if (primaryButtons.length) out.push({ id: "browse", buttons: primaryButtons });
  const pinnedButtons = [];
  for (const row of pinned) {
    if (used.has(row.id)) continue;
    used.add(row.id);
    pinnedButtons.push(made(row, true));
  }
  if (pinnedButtons.length) out.push({ id: "pinned", buttons: pinnedButtons });
  // Fill a few essential quick buttons when the user has pinned fewer than 4 commands.
  const quickCap = Math.max(0, 4 - pinnedButtons.length);
  if (quickCap > 0) {
    const quickButtons = [];
    for (const id of quickIds) {
      if (quickButtons.length >= quickCap) break;
      if (used.has(id)) continue;
      const row = rows.get(id);
      if (!row) continue;
      used.add(id);
      quickButtons.push(made(row, false));
    }
    if (quickButtons.length) out.push({ id: "quick", buttons: quickButtons });
  }
  return out;
}
