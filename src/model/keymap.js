// Pure keymap model for Plexus keyboard shortcuts (no DOM, no Roam).
// Collects every built-in shortcut with a stable id, default key spec, scope and command id,
// normalizes and matches key specs against KeyboardEvent-like objects, manages user overrides
// stored in the `custom-keys` setting, and detects conflicts within a scope and against known
// Excalidraw and Roam shortcuts.

export const SCOPES = Object.freeze(["palette", "canvas", "mindmap"]);

export const SCOPE_LABELS = Object.freeze({
  palette: "Anywhere in Roam",
  canvas: "Open drawing",
  mindmap: "Mind map",
});

// Every built-in Plexus shortcut. Default specs match pre-0.45 behaviour verbatim.
export const DEFAULT_KEYS = Object.freeze([
  // Palette scope (works anywhere in Roam)
  Object.freeze({ id: "mindmap", spec: "alt-shift-m", scope: "palette", command: "mindmap", label: "Mind map" }),
  Object.freeze({ id: "capture", spec: "alt-shift-c", scope: "palette", command: "pack.capture.capture", label: "Capture note\u2026" }),
  Object.freeze({ id: "browse", spec: "alt-shift-b", scope: "palette", command: "pack.browser.browse", label: "Browse\u2026" }),

  // Canvas scope (open drawing, nothing typed in a text field)
  Object.freeze({ id: "region", spec: "alt-shift-r", scope: "canvas", command: "region", label: "Create region from selection" }),
  Object.freeze({ id: "image", spec: "alt-shift-i", scope: "canvas", command: "image", label: "Create image region" }),
  Object.freeze({ id: "present", spec: "alt-shift-p", scope: "canvas", command: "present", label: "Present open drawing" }),
  Object.freeze({ id: "embed", spec: "alt-shift-e", scope: "canvas", command: "embed", label: "Embed page or block\u2026" }),
  Object.freeze({ id: "note", spec: "alt-shift-n", scope: "canvas", command: "note", label: "New note card" }),
  Object.freeze({ id: "dock", spec: "alt-shift-o", scope: "canvas", command: "dock", label: "Toggle outline dock" }),
  Object.freeze({ id: "flip", spec: "alt-shift-f", scope: "canvas", command: "flip", label: "Flip" }),
  Object.freeze({ id: "snip", spec: "alt-shift-s", scope: "canvas", command: "pack.snip.snip", label: "Snip part of drawing" }),
  Object.freeze({ id: "fill", spec: "g", scope: "canvas", command: "pack.colourtools.fill-tool", label: "Fill tool" }),
  Object.freeze({ id: "pick", spec: "alt-shift-d", scope: "canvas", command: "pack.colourtools.pick-colour", label: "Pick colour" }),
  Object.freeze({ id: "find", spec: "mod-f", scope: "canvas", command: "pack.gestures.find", label: "Find on canvas" }),
  Object.freeze({ id: "wrap", spec: "w", scope: "canvas", command: "pack.gestures.wrap-selection", label: "Wrap or unwrap selection" }),
  Object.freeze({ id: "autoresize", spec: "alt-w", scope: "canvas", command: "pack.gestures.toggle-wrapping", label: "Toggle text wrapping" }),
  Object.freeze({ id: "back", spec: "alt-arrowleft", scope: "canvas", command: "back", label: "Back to previous view" }),
  Object.freeze({ id: "edit-embed", spec: "f2", scope: "canvas", command: "edit-embed", label: "Edit embed" }),

  // Mind map scope (a mind map node is selected)
  Object.freeze({ id: "mm-child", spec: "tab", scope: "mindmap", command: "mm-child", label: "Add mind map child" }),
  Object.freeze({ id: "mm-sibling", spec: "enter", scope: "mindmap", command: "mm-sibling", label: "Add mind map sibling" }),
  Object.freeze({ id: "mm-sibling-before", spec: "shift-enter", scope: "mindmap", command: "pack.mindmap.add-above", label: "Add mind map node above" }),
  Object.freeze({ id: "mm-child-follow", spec: "mod-enter", scope: "mindmap", command: "pack.mindmap.add-child-follow", label: "Add mind map child and follow" }),
  Object.freeze({ id: "mm-sibling-follow", spec: "mod-shift-enter", scope: "mindmap", command: "pack.mindmap.add-sibling-follow", label: "Add mind map sibling and follow" }),
  Object.freeze({ id: "mm-parent", spec: "shift-tab", scope: "mindmap", command: "mm-parent", label: "Select parent node" }),
  Object.freeze({ id: "mm-edit", spec: "f2", scope: "mindmap", command: "mm-edit", label: "Edit mind map node" }),
  Object.freeze({ id: "mm-task", spec: "alt-enter", scope: "mindmap", command: "mm-task", label: "Toggle task checkbox" }),
  Object.freeze({ id: "mm-delete-branch", spec: "alt-backspace", scope: "mindmap", command: "mm-delete-branch", label: "Delete mind map branch" }),
  Object.freeze({ id: "mm-fold", spec: "alt-f", scope: "mindmap", command: "mm-fold", label: "Fold or unfold branch" }),
  Object.freeze({ id: "mm-fold-0", spec: "alt-0", scope: "mindmap", command: "pack.mindmap.unfold-all", label: "Mind map: unfold all" }),
  Object.freeze({ id: "mm-fold-1", spec: "alt-1", scope: "mindmap", command: "pack.mindmap.fold-1", label: "Mind map: fold to level 1" }),
  Object.freeze({ id: "mm-fold-2", spec: "alt-2", scope: "mindmap", command: "pack.mindmap.fold-2", label: "Mind map: fold to level 2" }),
  Object.freeze({ id: "mm-fold-3", spec: "alt-3", scope: "mindmap", command: "pack.mindmap.fold-3", label: "Mind map: fold to level 3" }),
  Object.freeze({ id: "mm-layout", spec: "alt-l", scope: "mindmap", command: "mm-layout", label: "Cycle mind map layout" }),
  Object.freeze({ id: "mm-pin", spec: "alt-p", scope: "mindmap", command: "mm-pin", label: "Pin or unpin node" }),
  Object.freeze({ id: "mm-boundary", spec: "alt-b", scope: "mindmap", command: "mm-boundary", label: "Toggle branch boundary" }),
  Object.freeze({ id: "mm-hull", spec: "alt-shift-b", scope: "mindmap", command: "pack.mindmap.subtree-outline", label: "Mind map subtree outline" }),
  Object.freeze({ id: "mm-zoom", spec: "alt-z", scope: "mindmap", command: "pack.mindmap.zoom-cycle", label: "Mind map: cycle zoom" }),
  Object.freeze({ id: "mm-task-meta", spec: "alt-d", scope: "mindmap", command: "pack.mindmap.task-meta", label: "Task date and priority\u2026" }),
  Object.freeze({ id: "mm-embed", spec: "alt-e", scope: "mindmap", command: "pack.mindmap.embed-flip", label: "Flip mind map node to embed" }),
  Object.freeze({ id: "mm-rearrange", spec: "alt-r", scope: "mindmap", command: "pack.mindmap.rearrange", label: "Rearrange mind map" }),
  Object.freeze({ id: "mm-input", spec: "alt-i", scope: "mindmap", command: "pack.mindmap.input-box", label: "Mind map input" }),
  Object.freeze({ id: "mm-copy", spec: "alt-c", scope: "mindmap", command: "pack.mindmap.copy-branch", label: "Copy mind map branch" }),
  Object.freeze({ id: "mm-cut", spec: "alt-x", scope: "mindmap", command: "pack.mindmap.cut-branch", label: "Cut mind map branch" }),
  Object.freeze({ id: "mm-paste", spec: "alt-v", scope: "mindmap", command: "pack.mindmap.paste-branch", label: "Paste mind map branch" }),
  Object.freeze({ id: "mm-reorder-up", spec: "alt-shift-arrowup", scope: "mindmap", command: "mm-reorder-up", label: "Move node up" }),
  Object.freeze({ id: "mm-reorder-down", spec: "alt-shift-arrowdown", scope: "mindmap", command: "mm-reorder-down", label: "Move node down" }),
  Object.freeze({ id: "mm-nav-left", spec: "alt-arrowleft", scope: "mindmap", command: "mm-nav-left", label: "Select node left" }),
  Object.freeze({ id: "mm-nav-right", spec: "alt-arrowright", scope: "mindmap", command: "mm-nav-right", label: "Select node right" }),
  Object.freeze({ id: "mm-nav-up", spec: "alt-arrowup", scope: "mindmap", command: "mm-nav-up", label: "Select node above" }),
  Object.freeze({ id: "mm-nav-down", spec: "alt-arrowdown", scope: "mindmap", command: "mm-nav-down", label: "Select node below" }),
  Object.freeze({ id: "mm-center-left", spec: "mod-alt-arrowleft", scope: "mindmap", command: "mm-center-left", label: "Select and centre node left" }),
  Object.freeze({ id: "mm-center-right", spec: "mod-alt-arrowright", scope: "mindmap", command: "mm-center-right", label: "Select and centre node right" }),
  Object.freeze({ id: "mm-center-up", spec: "mod-alt-arrowup", scope: "mindmap", command: "mm-center-up", label: "Select and centre node above" }),
  Object.freeze({ id: "mm-center-down", spec: "mod-alt-arrowdown", scope: "mindmap", command: "mm-center-down", label: "Select and centre node below" }),
]);

export const DEFAULT_BY_ID = new Map(DEFAULT_KEYS.map((k) => [k.id, k]));
export const DEFAULT_BY_COMMAND = new Map(DEFAULT_KEYS.map((k) => [k.command, k]));

// Known Excalidraw tool and action keys (warned in canvas scope).
export const EXCALIDRAW_KEYS = Object.freeze({
  v: "Excalidraw Selection tool",
  r: "Excalidraw Rectangle tool",
  d: "Excalidraw Diamond tool",
  o: "Excalidraw Ellipse tool",
  a: "Excalidraw Arrow tool",
  l: "Excalidraw Line tool",
  p: "Excalidraw Draw tool",
  t: "Excalidraw Text tool",
  e: "Excalidraw Eraser tool",
  h: "Excalidraw Hand tool",
  k: "Excalidraw Laser pointer",
  x: "Excalidraw Draw tool",
  i: "Excalidraw Eyedropper tool",
  0: "Excalidraw Eraser tool",
  1: "Excalidraw Selection tool",
  2: "Excalidraw Rectangle tool",
  3: "Excalidraw Diamond tool",
  4: "Excalidraw Ellipse tool",
  5: "Excalidraw Arrow tool",
  6: "Excalidraw Line tool",
  7: "Excalidraw Draw tool",
  8: "Excalidraw Text tool",
  9: "Excalidraw Insert image",
  "mod-z": "Excalidraw Undo",
  "mod-y": "Excalidraw Redo",
  "mod-c": "Excalidraw Copy",
  "mod-v": "Excalidraw Paste",
  "mod-x": "Excalidraw Cut",
  "mod-d": "Excalidraw Duplicate",
  "mod-a": "Excalidraw Select all",
  "mod-g": "Excalidraw Group",
  "mod-s": "Excalidraw Save",
});

// Known Roam Research core shortcuts (warned in palette scope).
export const ROAM_KEYS = Object.freeze({
  "mod-k": "Roam Quick link",
  "mod-u": "Roam Search or create page",
  "mod-p": "Roam Command palette",
  "mod-shift-p": "Roam Command palette",
  "alt-shift-o": "Roam Open block",
  "mod-enter": "Roam Toggle TODO",
  "mod-z": "Roam Undo",
  "mod-shift-z": "Roam Redo",
  "mod-b": "Roam Bold",
  "mod-i": "Roam Italic",
  "mod-/": "Roam Slash menu",
  "mod-\\": "Roam Toggle left sidebar",
  "mod-shift-\\": "Roam Toggle right sidebar",
  "mod-shift-d": "Roam Daily notes",
  "mod-arrowup": "Roam Collapse block",
  "mod-arrowdown": "Roam Expand block",
});

const MOD_ORDER = ["mod", "ctrl", "meta", "alt", "shift"];

const BARE_MODIFIER_KEYS = new Set([
  "shift", "control", "ctrl", "alt", "option", "meta", "cmd", "command", "os",
  "altgraph", "capslock", "numlock", "scrolllock", "fn", "fnlock", "hyper", "super",
  "dead", "unidentified", "process",
]);

const BARE_MODIFIER_CODE_RE = /^(?:Shift|Control|Alt|Meta|OS)(?:Left|Right)?$/;

const KEY_ALIASES = Object.freeze({
  esc: "escape",
  return: "enter",
  del: "delete",
  bs: "backspace",
  " ": "space",
  spacebar: "space",
  left: "arrowleft",
  right: "arrowright",
  up: "arrowup",
  down: "arrowdown",
  "\u2190": "arrowleft",
  "\u2192": "arrowright",
  "\u2191": "arrowup",
  "\u2193": "arrowdown",
  "-": "minus",
  "minus": "minus",
  "+": "equal",
});

const CODE_TO_KEY = Object.freeze({
  Space: "space",
  Minus: "minus",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  Enter: "enter",
  NumpadEnter: "enter",
  Tab: "tab",
  Escape: "escape",
  Backspace: "backspace",
  Delete: "delete",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  Insert: "insert",
});

const KEY_TO_CODE = Object.freeze(
  Object.fromEntries(Object.entries(CODE_TO_KEY).filter(([c]) => c !== "NumpadEnter").map(([c, k]) => [k, c])),
);

const KEY_LABELS = Object.freeze({
  arrowleft: "\u2190",
  arrowright: "\u2192",
  arrowup: "\u2191",
  arrowdown: "\u2193",
  backspace: "Backspace",
  delete: "Delete",
  enter: "Enter",
  escape: "Escape",
  tab: "Tab",
  space: "Space",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  insert: "Insert",
  minus: "-",
});

const NAMED_KEYS = new Set([
  "enter", "tab", "escape", "backspace", "delete", "space", "minus",
  "arrowleft", "arrowright", "arrowup", "arrowdown",
  "home", "end", "pageup", "pagedown", "insert",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12",
]);

function normalizeKeyToken(raw) {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (BARE_MODIFIER_KEYS.has(lower)) return null;
  const mapped = KEY_ALIASES[lower] ?? lower;
  if (NAMED_KEYS.has(mapped)) return mapped;
  if (/^[a-z0-9]$/.test(mapped)) return mapped;
  if (/^[=[\]\\;',./`]$/.test(mapped)) return mapped;
  return null;
}

// Normalizes a shortcut spec string into canonical lowercase hyphen form (e.g. "alt-shift-r", "mod-f", "g"),
// "" for an empty/off string, or null if invalid / modifier-only.
export function normalizeSpec(raw) {
  if (raw === "") return "";
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "-") return "minus";
  if (trimmed === "+") return "=";
  // Split on "+" or "-" while preserving a literal trailing "-" or "+" if needed.
  const sep = trimmed.includes("+") ? "+" : "-";
  const rawParts = trimmed.split(sep).map((p) => p.trim()).filter(Boolean);
  if (!rawParts.length) return "";
  const mods = new Set();
  let key = null;
  for (const part of rawParts) {
    const p = part.toLowerCase();
    if (p === "mod" || p === "cmd/ctrl" || p === "ctrl/cmd") mods.add("mod");
    else if (p === "ctrl" || p === "control") mods.add("ctrl");
    else if (p === "meta" || p === "cmd" || p === "command") mods.add("meta");
    else if (p === "alt" || p === "option" || p === "opt") mods.add("alt");
    else if (p === "shift") mods.add("shift");
    else {
      const k = normalizeKeyToken(part);
      if (!k || key !== null) return null;
      key = k;
    }
  }
  if (!key) return null;
  if (mods.has("mod")) {
    mods.delete("ctrl");
    mods.delete("meta");
  }
  const ordered = MOD_ORDER.filter((m) => mods.has(m));
  return [...ordered, key].join("-");
}

const parsedCache = new Map();

export function parseSpec(spec) {
  if (typeof spec !== "string" || !spec) return null;
  const cached = parsedCache.get(spec);
  if (cached !== undefined) return cached;
  const norm = normalizeSpec(spec);
  if (!norm) {
    parsedCache.set(spec, null);
    return null;
  }
  const parts = norm.split("-");
  const key = parts.pop();
  const set = new Set(parts);
  const parsed = Object.freeze({
    spec: norm,
    mod: set.has("mod"),
    ctrl: set.has("ctrl"),
    meta: set.has("meta"),
    alt: set.has("alt"),
    shift: set.has("shift"),
    key,
  });
  parsedCache.set(spec, parsed);
  if (norm !== spec) parsedCache.set(norm, parsed);
  return parsed;
}

// Formats a canonical spec into Excalidraw/Roam wording ("Shift+Alt+R" / "Shift+Option+R" on Mac).
export function formatKeySpec(spec, { mac = false } = {}) {
  const parsed = parseSpec(spec);
  if (!parsed) return "";
  const mods = [];
  if (parsed.mod) mods.push(mac ? "Cmd" : "Ctrl");
  if (parsed.ctrl) mods.push("Ctrl");
  if (parsed.meta) mods.push(mac ? "Cmd" : "Ctrl");
  if (parsed.shift) mods.push("Shift");
  if (parsed.alt) mods.push(mac ? "Option" : "Alt");
  const order = ["Ctrl", "Cmd", "Shift", "Alt", "Option"];
  mods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  let keyLabel = KEY_LABELS[parsed.key];
  if (!keyLabel) {
    if (/^f\d{1,2}$/.test(parsed.key)) keyLabel = parsed.key.toUpperCase();
    else if (parsed.key.length === 1) keyLabel = parsed.key.toUpperCase();
    else keyLabel = parsed.key;
  }
  return [...new Set(mods), keyLabel].filter(Boolean).join("+");
}

// Converts a KeyboardEvent (or fake test event) into a canonical spec string, or null for bare modifiers / composing.
// With `mac` given, the platform's main modifier (Cmd on Mac, Ctrl elsewhere) is stored as "mod" so one setting works on
// every device the graph opens on.
export function specFromEvent(event, { mac } = {}) {
  if (!event || event.isComposing || event.keyCode === 229) return null;
  const rawCode = typeof event.code === "string" ? event.code : "";
  const rawKey = typeof event.key === "string" ? event.key : "";
  if (rawCode && BARE_MODIFIER_CODE_RE.test(rawCode)) return null;
  if (rawKey && BARE_MODIFIER_KEYS.has(rawKey.toLowerCase())) return null;

  let key = null;
  const typed = !event.altKey ? normalizeKeyToken(rawKey) : null;
  if (typed && /^[a-z]$/.test(typed)) key = typed;
  else if (typed && /^[0-9]$/.test(typed) && !event.shiftKey) key = typed;
  else if (/^Key([A-Z])$/.test(rawCode)) key = rawCode.slice(3).toLowerCase();
  else if (/^Digit([0-9])$/.test(rawCode)) key = rawCode.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(rawCode)) key = rawCode.toLowerCase();
  else if (rawCode && Object.hasOwn(CODE_TO_KEY, rawCode)) key = CODE_TO_KEY[rawCode];
  else key = normalizeKeyToken(rawKey);
  if (!key) return null;

  const mods = [];
  const primary = mac === undefined ? null : (mac ? "metaKey" : "ctrlKey");
  if (primary && event[primary]) mods.push("mod");
  if (event.ctrlKey && primary !== "ctrlKey") mods.push("ctrl");
  if (event.metaKey && primary !== "metaKey") mods.push("meta");
  if (event.altKey) mods.push("alt");
  if (event.shiftKey) mods.push("shift");
  return [...mods, key].join("-");
}

// Fast match of a KeyboardEvent (or minimal fake event) against a canonical key spec.
export function matchesSpec(event, spec) {
  if (!event || !spec || event.isComposing || event.keyCode === 229) return false;
  const p = parseSpec(spec);
  if (!p) return false;
  if (p.mod) {
    if (!(event.ctrlKey || event.metaKey)) return false;
  } else {
    if (!!event.ctrlKey !== p.ctrl) return false;
    if (!!event.metaKey !== p.meta) return false;
  }
  if (!!event.altKey !== p.alt) return false;
  if (!!event.shiftKey !== p.shift) return false;

  const code = typeof event.code === "string" ? event.code : "";
  const key = typeof event.key === "string" ? event.key : "";

  // Alt changes event.key on macOS (Option+R gives "®"), so Alt combinations match the physical key; without Alt the
  // typed letter wins, as the built-in G, W and Ctrl/Cmd+F keys always did on non-QWERTY layouts.
  if (/^[a-z]$/.test(p.key)) {
    const wantCode = `Key${p.key.toUpperCase()}`;
    if (p.alt) return code ? code === wantCode : key.toLowerCase() === p.key;
    return key ? key.toLowerCase() === p.key : code === wantCode;
  }
  if (/^[0-9]$/.test(p.key)) {
    const wantCode = `Digit${p.key}`;
    if (p.alt || p.shift) return code ? code === wantCode : key === p.key;
    return key ? key === p.key : code === wantCode;
  }
  if (p.key === "space") return code === "Space" || key === " ";
  if (p.key === "minus") return code === "Minus" || key === "-";
  if (p.key === "enter") return key === "Enter" || code === "Enter" || code === "NumpadEnter";
  if (Object.hasOwn(KEY_TO_CODE, p.key)) {
    if (code && code === KEY_TO_CODE[p.key]) return true;
    return key.toLowerCase() === p.key || (KEY_ALIASES[key.toLowerCase()] === p.key);
  }
  return key.toLowerCase() === p.key || code.toLowerCase() === p.key;
}

const EMPTY_OVERRIDES = Object.freeze({});
let parseMemo = { raw: undefined, value: EMPTY_OVERRIDES };

// Parses the `custom-keys` setting (JSON string or plain object) into `{ id -> canonicalSpec | "" }`.
// Memoized on raw string so hot keydown handlers pay zero parse cost.
export function parseCustomKeys(raw) {
  if (raw == null || raw === "" || raw === "{}") return EMPTY_OVERRIDES;
  if (typeof raw === "string" && parseMemo.raw === raw) return parseMemo.value;
  let obj = raw;
  if (typeof raw === "string") {
    try { obj = JSON.parse(raw); } catch { return EMPTY_OVERRIDES; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return EMPTY_OVERRIDES;
  const out = {};
  let count = 0;
  for (const [rawId, val] of Object.entries(obj)) {
    if (typeof rawId !== "string" || !rawId.trim()) continue;
    const id = DEFAULT_BY_COMMAND.get(rawId)?.id ?? rawId;
    if (val === "") {
      out[id] = "";
      count += 1;
      continue;
    }
    const norm = normalizeSpec(val);
    if (norm !== null) {
      out[id] = norm;
      count += 1;
    }
  }
  const frozen = count ? Object.freeze(out) : EMPTY_OVERRIDES;
  if (typeof raw === "string") parseMemo = { raw, value: frozen };
  return frozen;
}

export function serializeCustomKeys(overrides) {
  if (!overrides || typeof overrides !== "object") return "{}";
  const clean = {};
  for (const [rawId, val] of Object.entries(overrides)) {
    if (typeof rawId !== "string" || !rawId.trim()) continue;
    const def = DEFAULT_BY_ID.get(rawId) ?? DEFAULT_BY_COMMAND.get(rawId) ?? null;
    const id = def ? def.id : rawId;
    const defaultSpec = def ? def.spec : "";
    const norm = val === "" ? "" : normalizeSpec(val);
    if (norm === null) continue;
    if (norm === defaultSpec) continue;
    clean[id] = norm;
  }
  return JSON.stringify(clean);
}

// Effective canonical spec for a keymap id (or command id): override if present, else default spec, else "".
export function resolveKey(id, overrides) {
  const def = DEFAULT_BY_ID.get(id) ?? DEFAULT_BY_COMMAND.get(id) ?? null;
  const keyId = def ? def.id : id;
  if (overrides && typeof overrides === "object") {
    if (Object.hasOwn(overrides, keyId)) return overrides[keyId];
    if (def && Object.hasOwn(overrides, def.command)) return overrides[def.command];
  }
  return def ? def.spec : "";
}

export function hasCustomOverride(id, overrides) {
  if (!overrides || typeof overrides !== "object") return false;
  const def = DEFAULT_BY_ID.get(id) ?? DEFAULT_BY_COMMAND.get(id) ?? null;
  const keyId = def ? def.id : id;
  const defaultSpec = def ? def.spec : "";
  if (Object.hasOwn(overrides, keyId)) return overrides[keyId] !== defaultSpec;
  if (def && Object.hasOwn(overrides, def.command)) return overrides[def.command] !== defaultSpec;
  return false;
}

const PALETTE_COMMAND_IDS = new Set([
  "newDrawingHere", "newDrawingBelow", "newDrawingPage", "newDrawingToday",
  "newFromTemplate", "drawingGallery", "settings", "showInCompass",
  "auditPage", "auditGraph", "clearCache", "copyDiagnostics",
  "pack.shortcuts.open", "pack.browser.drawings", "pack.browser.frames", "pack.browser.icons",
  "pack.capture.undo", "pack.library.upgradeLibrary",
]);

const MINDMAP_NON_NODE_IDS = new Set([
  "mindmap", "mindMapFromOutline", "chartFromJson",
  "pack.mindmap.tree-right", "pack.mindmap.tree-down", "pack.mindmap.look-remove",
]);

// Infers which scope a registry command belongs to when it has no entry in DEFAULT_KEYS.
export function scopeForCommand(cmd) {
  if (!cmd) return "canvas";
  const def = DEFAULT_BY_COMMAND.get(cmd.id);
  if (def) return def.scope;
  if (PALETTE_COMMAND_IDS.has(cmd.id)) return "palette";
  if ((cmd.pack === "mindmap" || cmd.group === "Mind map") && !MINDMAP_NON_NODE_IDS.has(cmd.id)) return "mindmap";
  return "canvas";
}

// Builds the full keymap entry list across all scopes: every DEFAULT_KEYS entry plus every other registry command.
export function buildKeymapEntries(commands = [], overrides = null) {
  const ov = overrides && typeof overrides === "object" ? overrides : EMPTY_OVERRIDES;
  const cmdById = new Map();
  for (const c of Array.isArray(commands) ? commands : []) {
    if (c?.id) cmdById.set(c.id, c);
  }
  const seenCommands = new Set();
  const entries = [];

  for (const def of DEFAULT_KEYS) {
    seenCommands.add(def.command);
    const cmd = cmdById.get(def.command);
    const spec = resolveKey(def.id, ov);
    entries.push({
      id: def.id,
      command: def.command,
      label: cmd?.label ?? def.label,
      group: cmd?.group ?? (def.scope === "mindmap" ? "Mind map" : ""),
      keywords: Array.isArray(cmd?.keywords) ? cmd.keywords : [],
      scope: def.scope,
      defaultSpec: def.spec,
      spec,
      customized: spec !== def.spec,
      disabled: spec === "",
    });
  }

  for (const cmd of Array.isArray(commands) ? commands : []) {
    if (!cmd?.id || seenCommands.has(cmd.id)) continue;
    seenCommands.add(cmd.id);
    const spec = resolveKey(cmd.id, ov);
    entries.push({
      id: cmd.id,
      command: cmd.id,
      label: cmd.label,
      group: cmd.group ?? "",
      keywords: Array.isArray(cmd.keywords) ? cmd.keywords : [],
      scope: scopeForCommand(cmd),
      defaultSpec: "",
      spec,
      customized: spec !== "",
      disabled: false,
    });
  }

  return entries;
}

// Returns true when two canonical specs could fire on the same keypress (including mod vs ctrl/meta overlap).
export function specsCollide(a, b) {
  const pa = parseSpec(a);
  const pb = parseSpec(b);
  if (!pa || !pb) return false;
  if (pa.key !== pb.key || pa.alt !== pb.alt || pa.shift !== pb.shift) return false;
  if (pa.spec === pb.spec) return true;
  // mod matches either ctrl or meta (without the other required)
  const aPrimary = pa.mod ? "mod" : (pa.ctrl && !pa.meta ? "ctrl" : (!pa.ctrl && pa.meta ? "meta" : (pa.ctrl && pa.meta ? "both" : "none")));
  const bPrimary = pb.mod ? "mod" : (pb.ctrl && !pb.meta ? "ctrl" : (!pb.ctrl && pb.meta ? "meta" : (pb.ctrl && pb.meta ? "both" : "none")));
  if (aPrimary === bPrimary) return true;
  if (aPrimary === "mod" && (bPrimary === "ctrl" || bPrimary === "meta")) return true;
  if (bPrimary === "mod" && (aPrimary === "ctrl" || aPrimary === "meta")) return true;
  return false;
}

// Checks whether assigning `spec` to `id` in `scope` conflicts with another Plexus key in the same scope
// or with known Excalidraw (canvas) / Roam (palette) shortcuts.
export function findConflicts({ id, spec, scope, entries = [] } = {}) {
  const norm = normalizeSpec(spec);
  if (!norm) return { plexus: [], host: null };
  const plexus = [];
  for (const entry of entries) {
    if (!entry || entry.id === id || entry.scope !== scope || !entry.spec) continue;
    if (specsCollide(norm, entry.spec)) plexus.push(entry);
  }
  let host = null;
  if (scope === "canvas") {
    for (const [hostSpec, label] of Object.entries(EXCALIDRAW_KEYS)) {
      if (specsCollide(norm, hostSpec)) { host = { kind: "excalidraw", spec: hostSpec, label }; break; }
    }
  } else if (scope === "palette") {
    for (const [hostSpec, label] of Object.entries(ROAM_KEYS)) {
      if (specsCollide(norm, hostSpec)) { host = { kind: "roam", spec: hostSpec, label }; break; }
    }
  }
  return { plexus, host };
}

// Pure override update. Setting a key back to its default clears the override entry.
// When removeConflicts is true, any conflicting Plexus entry in the same scope is turned off (if default) or cleared.
export function applyKeyOverride(overrides, id, spec, { entries = [], removeConflicts = false } = {}) {
  const next = { ...(overrides && typeof overrides === "object" ? overrides : {}) };
  const def = DEFAULT_BY_ID.get(id) ?? DEFAULT_BY_COMMAND.get(id) ?? null;
  const keyId = def ? def.id : id;
  const defaultSpec = def ? def.spec : "";
  const norm = spec === "" ? "" : normalizeSpec(spec);
  if (norm === null) return next;

  if (removeConflicts && norm) {
    const scope = def ? def.scope : (entries.find((e) => e.id === keyId)?.scope ?? "canvas");
    const { plexus } = findConflicts({ id: keyId, spec: norm, scope, entries });
    for (const other of plexus) {
      if (other.defaultSpec) next[other.id] = "";
      else delete next[other.id];
    }
  }

  if (norm === defaultSpec) delete next[keyId];
  else next[keyId] = norm;
  return next;
}

export function resetKeyOverride(overrides, id) {
  const next = { ...(overrides && typeof overrides === "object" ? overrides : {}) };
  const def = DEFAULT_BY_ID.get(id) ?? DEFAULT_BY_COMMAND.get(id) ?? null;
  delete next[id];
  if (def) {
    delete next[def.id];
    delete next[def.command];
  }
  return next;
}

export function resetAllOverrides() {
  return {};
}

export function filterKeymapEntries(entries, query, { mac = false } = {}) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((entry) => {
    const hay = [
      entry.label,
      entry.group,
      entry.id,
      SCOPE_LABELS[entry.scope] ?? entry.scope,
      ...(entry.keywords ?? []),
      entry.spec ? formatKeySpec(entry.spec, { mac }) : "",
      entry.spec ? formatKeySpec(entry.spec, { mac: false }) : "",
      entry.defaultSpec ? formatKeySpec(entry.defaultSpec, { mac }) : "",
      entry.defaultSpec ? formatKeySpec(entry.defaultSpec, { mac: false }) : "",
    ].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// Applies user overrides to a command list's `.hotkey` labels. Returns the original list untouched when no overrides exist.
export function applyHotkeysToCommands(commands, overrides, { mac = false } = {}) {
  if (!Array.isArray(commands) || !overrides || !Object.keys(overrides).length) return commands;
  let changed = false;
  const out = commands.map((cmd) => {
    if (!cmd?.id) return cmd;
    const def = DEFAULT_BY_COMMAND.get(cmd.id);
    const keyId = def ? def.id : cmd.id;
    const has = Object.hasOwn(overrides, keyId) || (def && Object.hasOwn(overrides, def.command));
    if (!has) return cmd;
    const spec = resolveKey(keyId, overrides);
    const nextHotkey = spec ? formatKeySpec(spec, { mac }) : undefined;
    if (cmd.hotkey === nextHotkey) return cmd;
    changed = true;
    if (nextHotkey === undefined) {
      const copy = { ...cmd };
      delete copy.hotkey;
      return copy;
    }
    return { ...cmd, hotkey: nextHotkey };
  });
  return changed ? out : commands;
}

// Returns custom bindings for commands that are NOT already dispatched by built-in DEFAULT_KEYS handlers.
export function extraCommandBindings(commands, overrides) {
  if (!overrides || !Object.keys(overrides).length) return [];
  const cmdById = new Map();
  for (const c of Array.isArray(commands) ? commands : []) {
    if (c?.id) cmdById.set(c.id, c);
  }
  const out = [];
  for (const [id, spec] of Object.entries(overrides)) {
    if (!spec || DEFAULT_BY_ID.has(id) || DEFAULT_BY_COMMAND.has(id)) continue;
    const cmd = cmdById.get(id);
    if (!cmd) continue;
    out.push({ id, command: cmd.id, spec, scope: scopeForCommand(cmd) });
  }
  return out;
}
