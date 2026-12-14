// Pure logic for the selection bar: which actions to show, short labels, selection signature, when the bar may show.
// No DOM, no editor. The pack (src/packs/selectionbar.js) and the view (src/view/selection-bar.js) call these.
import { applies } from "./command-rank.js";

export const MAX_BUTTONS = 5;
export const LABEL_MAX = 14;
export const SETTLE_MS = 150;
export const FADE_MS = 4000;
export const PIN_CAP = 12;

// Default actions by kind of selection. Each entry is a list of command ids; the first MAX_BUTTONS that fit are shown.
// Every id must be a registered command (a test checks it).
export const DEFAULT_ACTIONS = Object.freeze({
  text: ["pack.text.font-up", "pack.text.font-down", "pack.cards.textToBlock", "pack.links.link-page"],
  image: ["pack.images.replace", "pack.images.original-size", "pack.files.annotate", "pack.links.link-page"],
  frame: ["pack.frames.rename", "pack.frames.fit", "pack.linkcopy.copy-frame", "pack.options.thumb-set"],
  line: ["pack.connectors.elbow", "pack.connectors.curved", "pack.connectors.straight", "pack.arrows.reverse", "pack.connectors.cycleHeads"],
  shape: ["pack.connectors.nextStep", "pack.style.change-shape", "pack.lines.pie-slice", "pack.cards.addNote", "pack.links.link-page"],
  several: ["pack.align.left", "pack.align.top", "pack.spacing.space-evenly", "pack.connectors.connect", "pack.layout.auto"],
});

// Short button text for rows whose label does not shorten well on its own.
export const SHORT_LABELS = Object.freeze({
  "pack.links.link-page": "Link page",
  "pack.images.original-size": "Original size",
  "pack.frames.fit": "Fit contents",
  "pack.linkcopy.copy-frame": "Copy link",
  "pack.options.thumb-set": "Thumbnail",
  "pack.connectors.elbow": "Elbow",
  "pack.connectors.curved": "Curved",
  "pack.connectors.straight": "Straight",
  "pack.connectors.cycleHeads": "Arrowheads",
  "pack.cards.addNote": "Add note",
  "pack.connectors.nextStep": "Next step",
  "pack.cards.textToBlock": "Text to block",
  "pack.lines.pie-slice": "Pie slice",
});

const GROUP_WORDS = new Set(["layout", "combine", "font", "link", "pen", "embed"]);

// At most LABEL_MAX characters: the row's own `short`, else the label without a trailing "…", cut at a whole word.
export function shortLabel(row) {
  const own = typeof row?.short === "string" ? row.short.trim() : "";
  if (own) return fit(own);
  const mapped = SHORT_LABELS[row?.id];
  if (mapped) return mapped;
  let text = String(row?.label ?? "").replace(/[….]+$/u, "").trim();
  if (text.length <= LABEL_MAX) return text;
  const words = text.split(/\s+/);
  if (words.length > 1 && GROUP_WORDS.has(words[0].toLowerCase().replace(/:$/, ""))) {
    const rest = words.slice(1).join(" ");
    if (rest.length <= LABEL_MAX) return rest.charAt(0).toUpperCase() + rest.slice(1);
    text = rest;
  }
  return fit(text);
}

function fit(text) {
  const t = String(text).trim();
  if (t.length <= LABEL_MAX) return t;
  const words = t.split(/\s+/);
  let out = "";
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > LABEL_MAX) break;
    out = next;
  }
  return out || `${t.slice(0, LABEL_MAX - 1)}…`;
}

export function titleOf(row) {
  const parts = [String(row?.label ?? "").replace(/[….]+$/u, "").trim()];
  const hint = typeof row?.hint === "string" ? row.hint.trim() : "";
  if (hint) parts.push(hint);
  const key = typeof row?.hotkey === "string" ? row.hotkey.trim() : "";
  return key ? `${parts.join(". ")} (${key})` : parts.join(". ");
}

// 1 element: its kind; several: "several".
export function kindOf(sel) {
  if (!sel || !sel.count) return null;
  if (sel.count > 1) return "several";
  const types = Object.keys(sel.byType ?? {});
  const t = types[0];
  if (t === "text") return "text";
  if (t === "image") return "image";
  if (t === "frame" || t === "magicframe") return "frame";
  if (t === "arrow" || t === "line") return "line";
  return "shape";
}

export function parsePins(raw) {
  let list = raw;
  if (typeof raw === "string") {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const id of list) if (typeof id === "string" && id && !out.includes(id)) out.push(id);
  return out.slice(-PIN_CAP);
}

// The buttons of the bar, at most `max`: provider actions, then pinned commands that fit, then the defaults for the kind.
// A row whose `when` says "no" never appears. No id appears twice. Returns [{ id, label, title, run }].
export function chooseActions({ provided = [], pinned = [], commands = [], selection, run, max = MAX_BUTTONS } = {}) {
  const out = [];
  const seen = new Set();
  const push = (action) => {
    if (out.length >= max || seen.has(action.id)) return;
    seen.add(action.id);
    out.push(action);
  };
  for (const a of provided) {
    if (!a || typeof a.id !== "string" || typeof a.run !== "function") continue;
    push({ id: a.id, label: fit(String(a.label ?? a.id)), title: String(a.title ?? a.label ?? a.id), run: a.run });
  }
  const byId = new Map((commands ?? []).map((c) => [c.id, c]));
  const asAction = (row) => ({ id: row.id, label: shortLabel(row), title: titleOf(row), run: () => run?.(row) });
  for (const id of pinned) {
    const row = byId.get(id);
    if (row && applies(row.when, selection) === "yes") push(asAction(row));
  }
  const kind = kindOf(selection);
  for (const id of (kind && DEFAULT_ACTIONS[kind]) || []) {
    const row = byId.get(id);
    if (row && applies(row.when, selection) !== "no") push(asAction(row));
  }
  return out;
}

// A cheap fingerprint of appState.selectedElementIds. The same object gives the same answer without a walk.
export function createSignature() {
  let ref = null;
  let value = { count: 0, key: "", hash: 0 };
  return (ids) => {
    if (ids != null && ids === ref) return value;
    ref = ids ?? null;
    let count = 0;
    let key = "";
    if (ids) for (const k in ids) if (ids[k]) { count += 1; key += `${k},`; }
    let hash = 2166136261;
    for (let i = 0; i < key.length; i += 1) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
    value = { count, key, hash };
    return value;
  };
}

// Why the bar must not show right now, or null when it may. `sig` is the selection signature.
export function barBlock(state, sig) {
  if (!state) return "no state";
  if (state.viewModeEnabled) return "view mode";
  if (state.zenModeEnabled) return "zen mode";
  if (!sig || sig.count < 1) return "nothing selected";
  const tool = state.activeTool?.type;
  if (tool && tool !== "selection") return "tool";
  if (state.cursorButton === "down") return "pointer down";
  if (state.selectedElementsAreBeingDragged || state.isResizing || state.isRotating) return "gesture";
  if (state.newElement || state.resizingElement || state.selectionElement || state.multiElement) return "drawing";
  if (state.editingTextElement) return "editing text";
  if (state.openDialog || state.contextMenu) return "dialog";
  return null;
}

// One string for everything that can change whether the bar shows. Same string, nothing to do.
export function stateKey(state, sig) {
  const tool = state?.activeTool?.type ?? "";
  const flags = (state?.viewModeEnabled ? 1 : 0) | (state?.zenModeEnabled ? 2 : 0) | (state?.cursorButton === "down" ? 4 : 0)
    | (state?.selectedElementsAreBeingDragged ? 8 : 0) | (state?.isResizing ? 16 : 0) | (state?.isRotating ? 32 : 0)
    | (state?.newElement ? 64 : 0) | (state?.resizingElement ? 128 : 0) | (state?.selectionElement ? 256 : 0)
    | (state?.editingTextElement ? 512 : 0) | (state?.openDialog || state?.contextMenu ? 1024 : 0) | (state?.multiElement ? 2048 : 0);
  return `${sig?.count ?? 0}|${sig?.hash ?? 0}|${tool}|${flags}`;
}

const MARGIN = 8;
const finite = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

// The box a bar of `size` takes at `spot`: above puts its bottom edge on spot.y, below its top edge, centred on spot.x.
export function spotBox(spot, size) {
  const left = spot.x - size.width / 2;
  const top = spot.above ? spot.y - size.height : spot.y;
  return { left, top, right: left + size.width, bottom: top + size.height };
}

const touches = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const freeOf = (box, obstacles) => !obstacles.some((o) => touches(box, o));
const withinWindow = (box, win) => box.left >= MARGIN && box.top >= MARGIN
  && (!(win.width > 0) || box.right <= win.width - MARGIN) && (!(win.height > 0) || box.bottom <= win.height - MARGIN);

// Moves the bar right, one obstacle edge at a time, until it clears them (or gives up after a few passes).
function clearRight(spot, size, obstacles) {
  let s = spot;
  for (let i = 0; i < 4; i += 1) {
    const box = spotBox(s, size);
    const hit = obstacles.filter((o) => touches(box, o));
    if (!hit.length) return s;
    s = { ...s, x: Math.round(Math.max(...hit.map((o) => o.right)) + MARGIN + size.width / 2) };
  }
  return s;
}

// Where the bar goes so it covers none of `obstacles` (boxes { left, top, right, bottom } of visible panels). `spot` is
// today's spot from barPlace, `bounds` the selection in scene space, `size` the bar's own { width, height } and `win` the
// window { width, height }. Tries in order: today's spot (clamped); below the selection; above, shifted right to clear
// the obstacle; below, shifted right. The first whose box touches no obstacle and lies 8 px inside the window wins.
// When none is free, today's spot is kept.
export function chooseSpot({ spot, bounds, state, size, win = {}, obstacles = [] } = {}) {
  if (!spot) return null;
  const today = clampSpot(spot, size?.width, state, win);
  const list = (obstacles ?? []).filter((o) => o && o.right > o.left && o.bottom > o.top);
  if (!list.length || !bounds || !(size?.width > 0) || !(size?.height > 0)) return today;
  const z = finite(state?.zoom?.value, 1) || 1;
  const top = finite(state?.offsetTop);
  const sy = finite(state?.scrollY);
  const y1 = (bounds.minY + sy) * z + top;
  const y2 = (bounds.maxY + sy) * z + top;
  const above = { x: today.x, y: Math.round(y1 - MARGIN), above: true };
  const below = { x: today.x, y: Math.round(y2 + MARGIN), above: false };
  const tries = [today, below, clearRight(above, size, list), clearRight(below, size, list)];
  for (const cand of tries) {
    const box = spotBox(cand, size);
    if (freeOf(box, list) && withinWindow(box, win)) return cand;
  }
  return today;
}

// Keeps the bar (centred on spot.x) 8 px inside the canvas area. `width` is the bar's own width.
export function clampSpot(spot, width, state, win = {}) {
  if (!spot) return null;
  const left = Number(state?.offsetLeft) || 0;
  const vw = Number(state?.width) || Number(win.width) || 0;
  if (!(width > 0) || !(vw > 0)) return spot;
  const half = width / 2;
  const lo = left + 8 + half;
  const hi = left + vw - 8 - half;
  const x = hi < lo ? (lo + hi) / 2 : Math.min(Math.max(spot.x, lo), hi);
  return { ...spot, x: Math.round(x) };
}

// The three actions that used to sit on the bottom bar and only apply to one kind of selection: edit an embed, frame a
// region with a margin, make a region from a crop. Offered as selection bar actions. Each of `edit`, `frame` and `crop`
// is { can(), run }; `can` is read only when the selection could be of that kind (a cheap look at the element types).
// Returns [{ id, label, title, run }] for the ones that apply, in bar order.
export function movedActions({ elements = [], edit, frame, crop } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  if (!list.length) return [];
  const holds = (...types) => list.some((el) => el && types.includes(el.type));
  const applies = (spec) => {
    if (!spec || typeof spec.run !== "function") return false;
    try { return !!spec.can?.(); } catch { return false; }
  };
  const out = [];
  if (list.length <= 2 && holds("embeddable", "iframe", "rectangle") && applies(edit)) out.push({ id: "bar.edit-embed", label: "Edit embed", title: "Edit embed (F2)", run: edit.run });
  if (holds("frame", "magicframe") && applies(frame)) out.push({ id: "bar.frame-region", label: "Frame region", title: "Frame region (with margin)", run: frame.run });
  if (holds("image") && applies(crop)) out.push({ id: "bar.crop-region", label: "From crop", title: "Region from crop", run: crop.run });
  return out;
}
