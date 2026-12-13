// Per-drawing options stored as Roam attributes. Pure: no DOM, no Roam calls.
//
// Layout (Roam's attribute model): the drawing block is the entity. Options are flat attribute blocks
// (`Name:: value`, value as an inline tail) tucked under ONE direct child of the drawing whose text is exactly
// `roam/meta::` (Roam's pass-through container, blank tail). Nothing is ever nested under an option block.
// Reading walks the outline: direct children first, then the children of the first direct `roam/meta::` child.
export const META_STRING = "roam/meta::";
const META_RE = /^\s*roam\/meta::\s*$/i;
const LINE_RE = /^\s*([^:]+?)\s*::\s*([\s\S]*?)\s*$/;
const FORBIDDEN_RE = /\[\[|\(\(|#|::|`|[\r\n]/;
const TEXT_LIMIT = 200;

export const MODES = Object.freeze(["edit", "view", "zen"]);
export const THUMB_ANCHORS = Object.freeze(["center", "top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"]);

export const OPTIONS = Object.freeze({
  thumbnail: Object.freeze({ name: "Drawing thumbnail", kind: "text" }),
  mode: Object.freeze({ name: "Drawing mode", kind: "enum", values: MODES }),
  format: Object.freeze({ name: "Export format", kind: "enum", values: Object.freeze(["png", "svg"]) }),
  area: Object.freeze({ name: "Export area", kind: "enum", values: Object.freeze(["all", "selection", "frame", "box"]) }),
  background: Object.freeze({ name: "Export background", kind: "enum", values: Object.freeze(["transparent", "solid"]) }),
  theme: Object.freeze({ name: "Export theme", kind: "enum", values: Object.freeze(["light", "dark", "follow"]) }),
  padding: Object.freeze({ name: "Export padding", kind: "int", min: 0, max: 500 }),
  scale: Object.freeze({ name: "Export scale", kind: "number", min: 0.5, max: 5 }),
  scene: Object.freeze({ name: "Export scene", kind: "bool" }),
  anchor: Object.freeze({ name: "Drawing thumbnail anchor", kind: "enum", values: THUMB_ANCHORS }),
});
export const OPTION_KEYS = Object.freeze(Object.keys(OPTIONS));

const KEY_BY_NAME = new Map(OPTION_KEYS.map((key) => [OPTIONS[key].name.toLowerCase(), key]));

export const isMetaString = (string) => META_RE.test(String(string ?? ""));

// True when a text value can be stored as a plain attribute tail without turning into references or tags.
export const safeText = (value) => {
  const text = String(value ?? "").trim();
  return !!text && text.length <= TEXT_LIMIT && !FORBIDDEN_RE.test(text);
};

// Typed value from a raw tail, or undefined when it is not valid for this option.
export function parseValue(key, raw) {
  const def = OPTIONS[key];
  if (!def) return undefined;
  const text = String(raw ?? "").trim();
  if (!text) return undefined;
  if (def.kind === "text") return safeText(text) ? text : undefined;
  if (def.kind === "enum") {
    const low = text.toLowerCase();
    return def.values.includes(low) ? low : undefined;
  }
  if (def.kind === "bool") {
    const low = text.toLowerCase();
    if (["yes", "true", "on", "1"].includes(low)) return true;
    if (["no", "false", "off", "0"].includes(low)) return false;
    return undefined;
  }
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) return undefined;
  const n = Number(text);
  if (!Number.isFinite(n) || n < def.min || n > def.max) return undefined;
  if (def.kind === "int") return Number.isInteger(n) ? n : undefined;
  return Math.round(n * 100) / 100;
}

// The tail written for a typed value.
export function formatValue(key, value) {
  const def = OPTIONS[key];
  if (def?.kind === "bool") return value ? "yes" : "no";
  return String(value);
}

const lineOf = (child) => {
  const match = LINE_RE.exec(String(child?.string ?? ""));
  if (!match) return null;
  const key = KEY_BY_NAME.get(match[1].toLowerCase());
  return key ? { key, raw: match[2] } : null;
};

// { options, uids, found }. options holds typed values; uids the block that supplied each; found every block with
// an option's name (valid or not), direct ones first, so a clear can remove them all.
export function readOptions(children, metaChildren) {
  const options = {};
  const uids = {};
  const found = {};
  const walk = (list, where) => {
    for (const child of Array.isArray(list) ? list : []) {
      const line = lineOf(child);
      if (!line) continue;
      const hasChildren = !!child.hasChildren || (Array.isArray(child.children) && child.children.length > 0);
      (found[line.key] ??= []).push({ uid: child.uid, string: String(child.string ?? ""), where, hasChildren });
      if (line.key in options) continue;
      const value = parseValue(line.key, line.raw);
      if (value === undefined) continue;
      options[line.key] = value;
      uids[line.key] = child.uid;
    }
  };
  walk(children, "direct");
  walk(metaChildren, "meta");
  return { options, uids, found };
}

// The write plan for one option. state: { children, metaChildren, metaUid } (metaChildren null when there is no
// roam/meta:: child). Steps: none, refuse, create-meta (then its child), create, update, delete (all blocks of the
// name; deleteMeta set when that empties the meta block).
export function planOption(state, key, value) {
  const def = OPTIONS[key];
  if (!def) return { action: "refuse", reason: "Unknown option" };
  const read = readOptions(state?.children, state?.metaChildren);
  const found = read.found[key] ?? [];
  const clear = value == null || (typeof value === "string" && !value.trim());
  if (clear) {
    if (!found.length) return { action: "none" };
    if (found.some((f) => f.hasChildren)) return { action: "refuse", reason: `${def.name} has blocks nested under it. Move them out first.`, nested: true };
    const uids = found.map((f) => f.uid);
    const meta = state?.metaUid && Array.isArray(state?.metaChildren) ? state.metaChildren : null;
    const emptied = !!meta && meta.length > 0 && meta.every((c) => uids.includes(c.uid));
    return { action: "delete", uids, ...(emptied ? { deleteMeta: state.metaUid } : {}) };
  }
  const typed = typeof value === "string" ? parseValue(key, value) : (def.kind === "bool" ? (typeof value === "boolean" ? value : undefined) : parseValue(key, String(value)));
  if (typed === undefined) return { action: "refuse", reason: `Not a valid value for ${def.name}` };
  const string = `${def.name}:: ${formatValue(key, typed)}`;
  if (found.length) {
    if (read.options[key] === typed && read.uids[key] === found[0].uid) return { action: "none" };
    return { action: "update", uid: found[0].uid, string };
  }
  if (state?.metaUid) return { action: "create", parentUid: state.metaUid, string };
  return { action: "create-meta", string: META_STRING, child: string };
}

// Plans for several changes in order. Later creates reuse a meta block an earlier step makes ("$meta").
// changes: { key: value } (null or "" clears). Returns { steps, refused }.
export function planMany(state, changes) {
  const sim = {
    children: [...(state?.children ?? [])],
    metaChildren: state?.metaChildren ? [...state.metaChildren] : null,
    metaUid: state?.metaUid ?? null,
  };
  const steps = [];
  const refused = [];
  let removed = false;
  let seq = 0;
  const drop = (uids) => {
    sim.children = sim.children.filter((c) => !uids.includes(c.uid));
    if (sim.metaChildren) sim.metaChildren = sim.metaChildren.filter((c) => !uids.includes(c.uid));
  };
  for (const key of OPTION_KEYS) {
    if (!(key in (changes ?? {}))) continue;
    const plan = planOption(sim, key, changes[key]);
    if (plan.action === "refuse") { refused.push({ key, reason: plan.reason, ...(plan.nested ? { nested: true } : {}) }); continue; }
    if (plan.action === "none") continue;
    seq += 1;
    if (plan.action === "delete") {
      removed = removed || sim.metaChildren?.some((c) => plan.uids.includes(c.uid)) || false;
      drop(plan.uids);
      steps.push({ action: "delete", uids: plan.uids });
    } else if (plan.action === "update") {
      const swap = (list) => list.map((c) => (c.uid === plan.uid ? { ...c, string: plan.string } : c));
      sim.children = swap(sim.children);
      if (sim.metaChildren) sim.metaChildren = swap(sim.metaChildren);
      steps.push(plan);
    } else if (plan.action === "create") {
      sim.metaChildren = [...(sim.metaChildren ?? []), { uid: `$new${seq}`, string: plan.string }];
      steps.push(plan);
    } else if (plan.action === "create-meta") {
      sim.metaUid = "$meta";
      sim.metaChildren = [{ uid: `$new${seq}`, string: plan.child }];
      steps.push(plan);
    }
  }
  if (removed && sim.metaUid && sim.metaUid !== "$meta" && sim.metaChildren && sim.metaChildren.length === 0) {
    steps.push({ action: "delete-meta", uid: sim.metaUid });
  }
  return { steps, refused };
}

const PULL = "[:block/uid :block/string {:block/children [:block/uid :block/string :block/order]}]";

// A pullBlock(uid) function over roamAlphaAPI, for views that have no host. Null for a missing block.
export function pullBlockFromApi(api) {
  return (uid) => {
    if (!uid) return null;
    const raw = api.data.pull(PULL, [":block/uid", uid]);
    if (!raw || !raw[":block/uid"]) return null;
    const children = (raw[":block/children"] || [])
      .map((c) => ({ uid: c[":block/uid"], string: c[":block/string"] ?? "", order: c[":block/order"] ?? 0 }))
      .sort((a, b) => a.order - b.order);
    return { uid: raw[":block/uid"], string: raw[":block/string"] ?? "", children };
  };
}

// Reads the drawing block's options. pullBlock(uid) returns { children: [{ uid, string }] } (src/host/roam.js).
// With { nested: true } every option block also carries hasChildren (one more pull each), which a clear needs.
export function readDrawingOptions(pullBlock, drawingUid, { nested = false } = {}) {
  const block = pullBlock(drawingUid);
  const flag = (list) => (nested && Array.isArray(list)
    ? list.map((c) => (lineOf(c) && c.hasChildren === undefined ? { ...c, hasChildren: (pullBlock(c.uid)?.children?.length ?? 0) > 0 } : c))
    : list);
  const children = flag(block?.children ?? []);
  const meta = children.find((c) => isMetaString(c.string)) ?? null;
  const metaChildren = meta ? flag(pullBlock(meta.uid)?.children ?? []) : null;
  return { children, metaChildren, metaUid: meta?.uid ?? null, ...readOptions(children, metaChildren) };
}

// What the thumbnail value for a frame should be: its name when that is safe and unique, else its element id.
export function thumbnailValue(frame, frames) {
  const name = String(frame?.name ?? "").trim();
  if (!name || !safeText(name)) return frame.id;
  const same = (frames ?? []).filter((f) => String(f?.name ?? "").trim() === name);
  return same.length > 1 ? frame.id : name;
}

// Session memory: drawing uid -> { value, id } of the thumbnail frame last seen.
export const thumbMemory = new Map();
export const rememberThumbnail = (uid, value, id) => { if (uid && value && id) thumbMemory.set(uid, { value, id }); };

// The frame a stored value points at: element id first, then the exact name, then the name ignoring case. A value
// that matches nothing but was remembered this session still finds its frame by id (it was renamed).
// Returns { frame, by, renamed } or null.
export function resolveThumbnail(value, frames, remembered = null) {
  const text = String(value ?? "").trim();
  const list = (Array.isArray(frames) ? frames : []).filter((f) => f && !f.isDeleted);
  if (!text) return null;
  const byId = list.find((f) => f.id === text);
  if (byId) return { frame: byId, by: "id", renamed: false };
  const exact = list.find((f) => String(f.name ?? "").trim() === text);
  if (exact) return { frame: exact, by: "name", renamed: false };
  const low = text.toLowerCase();
  const loose = list.find((f) => String(f.name ?? "").trim().toLowerCase() === low);
  if (loose) return { frame: loose, by: "name", renamed: false };
  if (remembered && remembered.value === text) {
    const known = list.find((f) => f.id === remembered.id);
    if (known) return { frame: known, by: "memory", renamed: true };
  }
  return null;
}

// What to do about a renamed thumbnail frame, given the thumbRename setting. null when nothing was renamed.
export function renameAction(resolved, frames, policy) {
  if (!resolved?.renamed) return null;
  const mode = policy === "never" || policy === "ask" ? policy : "always";
  return { policy: mode, value: thumbnailValue(resolved.frame, frames), frame: resolved.frame };
}

// CSS percentages that show only a frame's area of a whole-drawing image. bounds: [x1, y1, x2, y2] of what the
// image covers without padding; pad is the image's padding in scene units. Null for degenerate input.
export function frameCrop({ bounds, frame, pad = 10 } = {}) {
  if (!Array.isArray(bounds) || bounds.length < 4 || !frame) return null;
  const [x1, y1, x2, y2] = bounds.map(Number);
  const p = Number.isFinite(Number(pad)) ? Number(pad) : 0;
  const cw = x2 - x1 + 2 * p;
  const ch = y2 - y1 + 2 * p;
  const fw = Number(frame.width);
  const fh = Number(frame.height);
  const fx = Number(frame.x);
  const fy = Number(frame.y);
  if (![x1, y1, x2, y2, cw, ch, fw, fh, fx, fy].every(Number.isFinite) || cw <= 0 || ch <= 0 || fw <= 0 || fh <= 0) return null;
  const rw = fw / cw;
  const rh = fh / ch;
  const round = (n) => (Math.round(n * 1000) / 1000) || 0;
  return {
    aspect: round(fw / fh),
    width: round(100 / rw),
    left: round(-(((fx - x1 + p) / cw) / rw) * 100),
    top: round(-(((fy - y1 + p) / ch) / rh) * 100),
  };
}

// Whether a picture kept from this drawing is drawn dark: the drawing's "Export theme" option when it says light or dark,
// else whatever Roam shows now (hostDark).
export function exportDark(optionTheme, hostDark) {
  if (optionTheme === "dark") return true;
  if (optionTheme === "light") return false;
  return hostDark === true;
}

// SET-11: the point of a thumbnail anchor as fractions of the width and height: top-left is { x: 0, y: 0 }, center
// (and anything unknown) { x: 0.5, y: 0.5 }.
export function anchorPoint(anchor) {
  const a = THUMB_ANCHORS.includes(anchor) ? anchor : "center";
  const x = a.endsWith("left") || a === "left" ? 0 : a.endsWith("right") || a === "right" ? 1 : 0.5;
  const y = a.startsWith("top") ? 0 : a.startsWith("bottom") ? 1 : 0.5;
  return { x, y };
}

// CSS object-position / background-position for an anchor, e.g. "0% 100%" for bottom-left.
export function anchorPosition(anchor) {
  const { x, y } = anchorPoint(anchor);
  return `${x * 100}% ${y * 100}%`;
}

// SET-11: where content of contentW x contentH goes in a boxW x boxH thumbnail. "cover" fills the box and crops the
// overflow away from the anchor; "contain" shows it all and leaves the spare room away from the anchor.
// Returns { x, y, width, height } in box pixels, or null for degenerate input.
export function fitAnchored({ contentW, contentH, boxW, boxH, anchor = "center", mode = "cover" } = {}) {
  const cw = Number(contentW);
  const ch = Number(contentH);
  const bw = Number(boxW);
  const bh = Number(boxH);
  if (![cw, ch, bw, bh].every((n) => Number.isFinite(n) && n > 0)) return null;
  const scale = mode === "contain" ? Math.min(bw / cw, bh / ch) : Math.max(bw / cw, bh / ch);
  const width = cw * scale;
  const height = ch * scale;
  const { x, y } = anchorPoint(anchor);
  const round = (n) => Math.round(n * 1000) / 1000 || 0;
  return { x: round((bw - width) * x), y: round((bh - height) * y), width: round(width), height: round(height) };
}

// SET-11: a frameCrop result moved so a thumbnail box of `boxAspect` (width / height) that is not the frame's shape
// shows the frame from the anchor: the crop is scaled to cover the box and the spare part trimmed away from the anchor.
// Percentages as in frameCrop. Unchanged when the shapes match or the input is unusable.
export function anchoredCrop(crop, { anchor = "center", boxAspect } = {}) {
  const aspect = Number(crop?.aspect);
  const box = Number(boxAspect);
  if (!crop || !(aspect > 0) || !(box > 0) || Math.abs(aspect - box) < 0.001) return crop ?? null;
  const fit = fitAnchored({ contentW: aspect, contentH: 1, boxW: box, boxH: 1, anchor, mode: "cover" });
  if (!fit) return crop;
  const sx = fit.width / box;
  const sy = fit.height;
  const round = (n) => Math.round(n * 1000) / 1000 || 0;
  return {
    aspect: round(box),
    width: round(crop.width * sx),
    left: round(crop.left * sx + (fit.x / box) * 100),
    top: round(crop.top * sy + fit.y * 100),
  };
}
