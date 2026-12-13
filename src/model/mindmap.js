// Mind-map model (Phase 4, unit A): pure functions over the outline tree. No DOM, no Roam calls.
import { isLinkNote } from "./mm-cross.js";
import { splitTaskMeta } from "./mm-task.js";

export const MAX_TEXT_WIDTH = 240;
export const PAD_X = 14;
export const PAD_Y = 10;
export const LINE_HEIGHT = 1.25;
export const SIBLING_GAP = 18;
export const ORG_SIBLING_GAP = 36;
export const LEVEL_GAP = 70;
export const RADIAL_RADIUS = 220;
export const RADIAL_STEP = 180;
export const MAX_DISPLAY = 280;
export const REF_MAX = 60;
export const ROOT_COLOR = "#ffec99";
export const BRANCH_COLORS = Object.freeze(["#a5d8ff", "#b2f2bb", "#ffc9c9", "#d0bfff", "#ffd8a8"]);
export const LAYOUTS = Object.freeze(["right", "down", "left", "up", "radial"]);
export const EXTRA_LAYOUTS = Object.freeze(["both", "org", "updown"]);
export const CAUSE_LAYOUTS = Object.freeze(["cause", "fishbone"]);
export const isCauseLayout = (layout) => layout === "cause" || layout === "fishbone";
// Phase 13: the flow layout is not in LAYOUTS (no Alt+L cycle) and never reaches layoutTree; flow.js owns it.
export { FLOW_LAYOUT, FLOW_DECISION_WRAP, drawnTree, flowParts, flowEditable, isDecision, laneOf, branchLabel } from "./flow.js";

const EXCLUDED_RE = /^\s*(?:\{\{\[\[excalidraw\]\]\}\}|\{\{excalidraw\}\}|\{\{\[\[plexus-)/;
export const isExcludedString = (s) => typeof s === "string" && EXCLUDED_RE.test(s);

// Better Tasks attribute blocks: never drawn (rendering only; the writer still moves and deletes them with their task).
const HIDDEN_RE = /^\s*BT_attr[A-Za-z0-9_]*::/;
// Also the block a cross-link leaves under its source node ("Linked to ((uid)): label"): the map draws it as an arrow.
export const isHiddenString = (s) => typeof s === "string" && (HIDDEN_RE.test(s) || isLinkNote(s));

const TASK_RE = /^\{\{\[\[(TODO|DONE)\]\]\}\} ?/;
/** `{state: "TODO"|"DONE"|null, prefix, rest}`; the prefix is the macro plus at most one following space. */
export function taskParts(s) {
  if (typeof s !== "string") return { state: null, prefix: "", rest: "" };
  const m = TASK_RE.exec(s);
  if (!m) return { state: null, prefix: "", rest: s };
  return { state: m[1], prefix: m[0], rest: s.slice(m[0].length) };
}
export const taskState = (s) => taskParts(s).state;

export const fontSizeForDepth = (depth) => (depth === 0 ? 24 : depth === 1 ? 20 : 16);

function pick(obj, name) {
  if (!obj || typeof obj !== "object") return undefined;
  const v = obj[`:block/${name}`];
  return v !== undefined ? v : obj[name];
}

/**
 * Roam pull result -> `{uid, string, open, children}` (children sorted by order, excluded subtrees dropped).
 * opts.prune: Set of uids to drop with their subtrees; opts.maxVisible: cap on visible nodes in DFS order
 * (sets `truncated: true` on the root when the cap cut something).
 */
export function treeFromPull(pull, opts = {}) {
  const prune = opts.prune instanceof Set ? opts.prune : null;
  const cap = Number.isFinite(opts.maxVisible) ? opts.maxVisible : Infinity;
  let visible = 0;
  let truncated = false;
  function conv(p, isRoot) {
    const uid = pick(p, "uid");
    if (typeof uid !== "string") return null;
    const string = pick(p, "string");
    const title = isRoot && p && typeof p === "object" ? p[":node/title"] : undefined;
    const str = typeof string === "string" ? string : typeof title === "string" ? title : "";
    if (isExcludedString(str)) return null;
    if (!isRoot && isHiddenString(str)) return null;
    if (!isRoot && prune && prune.has(uid)) return null;
    if (visible >= cap) { truncated = true; return null; }
    visible += 1;
    const open = pick(p, "open") !== false;
    const raw = pick(p, "children");
    const kids = Array.isArray(raw) ? raw.slice() : [];
    kids.sort((a, b) => (pick(a, "order") ?? 0) - (pick(b, "order") ?? 0));
    const node = { uid, string: str, open, children: [] };
    for (const k of kids) {
      const c = conv(k, false);
      if (c) node.children.push(c);
    }
    return node;
  }
  if (!pull || typeof pull !== "object") return null;
  const tree = conv(pull, true);
  if (tree && truncated) tree.truncated = true;
  return tree;
}

export const isFolded = (node) => node.open === false && node.children.length > 0;

/** Descendant count of a node (all levels, folded or not). */
export function countHidden(node) {
  let n = 0;
  const stack = [...node.children];
  while (stack.length) {
    const c = stack.pop();
    n += 1;
    for (const k of c.children) stack.push(k);
  }
  return n;
}

export const visibleChildren = (node) => (node.open === false ? [] : node.children);

export const MAP_BUDGET = 45;

/**
 * Initial-view budget: uids to fold so a fresh map of a big outline stays readable. Fills breadth-first: the root,
 * every depth-1 branch (never hidden, even past the budget), then deeper levels round-robin across the branches.
 * A node opens whole (all its children) or stays folded, until `budget` nodes are visible. Nodes the user already
 * folded are not touched. Empty when the map already fits.
 */
export function budgetFolds(tree, budget = MAP_BUDGET) {
  const folds = new Set();
  if (!tree || visibleNodes(tree).length <= budget) return folds;
  const rootKids = visibleChildren(tree);
  let count = 1 + rootKids.length;
  // parents[i]: nodes of the current depth in branch i, in order, that are shown and have children to open.
  let parents = rootKids.map((k) => [k]);
  while (parents.some((l) => l.length > 0)) {
    const opened = parents.map(() => []);
    const cursor = parents.map(() => 0);
    let progress = true;
    while (progress) {
      progress = false;
      for (let i = 0; i < parents.length; i++) {
        while (cursor[i] < parents[i].length) {
          const n = parents[i][cursor[i]];
          cursor[i] += 1;
          const kids = visibleChildren(n);
          if (kids.length === 0) continue;
          if (count + kids.length > budget) { folds.add(n.uid); continue; }
          count += kids.length;
          opened[i].push(...kids);
          progress = true;
          break;
        }
      }
    }
    parents = opened;
  }
  return folds;
}

/**
 * Fold to a level (SCR-34). Level 0 opens every node. Level N opens every node above depth N and closes the nodes at
 * depth N that have children. keepNested: false closes their whole subtree too (the original behaviour); true leaves
 * every node below depth N as it is, so a branch opened later shows its own inner folds again. Returns the changed
 * nodes only, as {uid, open}.
 */
export function levelFoldChanges(tree, level, { keepNested = false } = {}) {
  const out = [];
  if (!tree) return out;
  const lvl = Number.isInteger(level) && level > 0 ? level : 0;
  const stack = [{ node: tree, depth: 0 }];
  while (stack.length) {
    const { node, depth } = stack.pop();
    if (node.children.length) {
      let want = null;
      if (lvl === 0 || depth < lvl) want = true;
      else if (depth === lvl || !keepNested) want = false;
      if (want !== null && (node.open !== false) !== want) out.push({ uid: node.uid, open: want });
    }
    for (const c of node.children) stack.push({ node: c, depth: depth + 1 });
  }
  return out;
}

/** Descendants a fold of `node` hides, counted the way the map draws them (every level, nested folds included). */
export const foldBadgeCount = (node) => (node && Array.isArray(node.children) ? countHidden(node) : 0);

// ---- boundary labels and styles (SCR-25) ----

export const BOUNDARY_KINDS = Object.freeze(["boundary", "outline"]);
export const BOUNDARY_LINES = Object.freeze(["solid", "dashed", "dotted"]);
export const BOUNDARY_LABEL_FONT = 16;
const LABEL_PREFIX = "pmmlbl-";
const HEX_RE = /^#[0-9a-f]{6}$/i;

/** Id of the free text that names a boundary ("b") or a subtree outline ("h"); never inside the map's own id prefix. */
export const boundaryLabelId = (root, uid, kind) => `${LABEL_PREFIX}${root}-${uid}-${kind === "outline" || kind === "h" ? "h" : "b"}`;
export const boundaryLabelOf = (el) => {
  const m = el && el.customData && el.customData.plexus && el.customData.plexus.mmLabel;
  return m && typeof m.map === "string" && typeof m.uid === "string" && (m.kind === "b" || m.kind === "h") ? m : null;
};

/**
 * Clean boundary style from a form: {kind, strokeColor?, strokeStyle?, backgroundColor?, opacity?, label?}; null when
 * the kind is unknown. Blank colours mean "keep"; "none" means transparent fill.
 */
export function sanitizeBoundaryStyle(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = BOUNDARY_KINDS.includes(raw.kind) ? raw.kind : null;
  if (!kind) return null;
  const out = { kind };
  const stroke = typeof raw.strokeColor === "string" ? raw.strokeColor.trim() : "";
  if (HEX_RE.test(stroke)) out.strokeColor = stroke.toLowerCase();
  if (BOUNDARY_LINES.includes(raw.strokeStyle)) out.strokeStyle = raw.strokeStyle;
  const fill = typeof raw.backgroundColor === "string" ? raw.backgroundColor.trim() : "";
  if (fill.toLowerCase() === "none") out.backgroundColor = "transparent";
  else if (HEX_RE.test(fill)) out.backgroundColor = fill.toLowerCase();
  const op = Number(raw.opacity);
  if (raw.opacity !== undefined && raw.opacity !== "" && Number.isFinite(op)) out.opacity = Math.max(5, Math.min(100, Math.round(op)));
  if (typeof raw.label === "string") out.label = raw.label.replace(/\s+/g, " ").trim().slice(0, 80);
  return out;
}

/** Element patch for the boundary or outline element from a sanitized style (geometry and markers untouched). */
export function boundaryStylePatch(style) {
  const p = {};
  if (!style) return p;
  if (style.strokeColor) p.strokeColor = style.strokeColor;
  if (style.strokeStyle) p.strokeStyle = style.strokeStyle;
  if (style.backgroundColor) { p.backgroundColor = style.backgroundColor; if (style.kind === "boundary" && style.backgroundColor !== "transparent") p.fillStyle = "solid"; }
  if (style.opacity !== undefined) p.opacity = style.opacity;
  return p;
}

/** Where a boundary's label sits: just above its top-left corner. */
export const boundaryLabelPlace = (el) => ({ x: el.x + 4, y: el.y - Math.round(BOUNDARY_LABEL_FONT * 1.25) - 4 });

/**
 * Labels that must follow their boundary after a relayout: [{id, patch}] for map `root`. A label whose boundary is
 * gone (deleted or turned off) is deleted. ids: {boundary(root, uid), hull(root, uid)}.
 */
export function boundaryLabelPatches(elements, root, ids) {
  const out = [];
  const byId = new Map();
  for (const el of elements || []) if (el && typeof el.id === "string") byId.set(el.id, el);
  for (const el of elements || []) {
    if (!el || el.isDeleted || el.type !== "text") continue;
    const m = boundaryLabelOf(el);
    if (!m || m.map !== root) continue;
    const owner = byId.get(m.kind === "h" ? ids.hull(root, m.uid) : ids.boundary(root, m.uid));
    if (!owner || owner.isDeleted) { out.push({ id: el.id, patch: { isDeleted: true } }); continue; }
    const at = boundaryLabelPlace(owner);
    if (Math.abs(el.x - at.x) > 0.5 || Math.abs(el.y - at.y) > 0.5) out.push({ id: el.id, patch: { x: at.x, y: at.y } });
  }
  return out;
}

/** Tree with `open: false` on the uids in `folds` (structure shared where nothing changes). */
export function foldUids(tree, folds) {
  if (!tree || !folds || folds.size === 0) return tree;
  function conv(n) {
    let changed = false;
    const children = n.children.map((c) => { const cc = conv(c); if (cc !== c) changed = true; return cc; });
    const fold = folds.has(n.uid) && n.open !== false && n.children.length > 0;
    if (!changed && !fold) return n;
    return { ...n, children: changed ? children : n.children, ...(fold ? { open: false } : {}) };
  }
  return conv(tree);
}

/** DFS list of visible nodes: {node, parent, depth, branch (depth-1 ancestor uid or null), branchIndex}. */
export function visibleNodes(tree) {
  const out = [];
  function walk(node, parent, depth, branch, branchIndex) {
    out.push({ node, parent, depth, branch, branchIndex });
    const kids = visibleChildren(node);
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      if (depth === 0) walk(k, node, 1, k.uid, i);
      else walk(k, node, depth + 1, branch, branchIndex);
    }
  }
  if (tree) walk(tree, null, 0, null, -1);
  return out;
}

export const allUids = (tree) => {
  const set = new Set();
  const stack = tree ? [tree] : [];
  while (stack.length) {
    const n = stack.pop();
    set.add(n.uid);
    for (const c of n.children) stack.push(c);
  }
  return set;
};

// ---- display text ----

const RE_IMG = /!\[([^\]]*)\]\([^)]*\)/g;
const RE_LINK = /\[([^\]]*)\]\([^)]*\)/g;
const RE_REF = /\(\(([^()\s]+)\)\)/g;
const RE_TAG_BR = /#\[\[([^\]]+)\]\]/g;
const RE_PAGE = /\[\[([^\]]+)\]\]/g;
const RE_TAG = /(^|[\s(])#([\p{L}\p{N}_/-]+(?:[.:][\p{L}\p{N}_/-]+)*)/gu;
const RE_BOLD = /\*\*(.+?)\*\*/g;
const RE_ITAL = /__(.+?)__/g;
const RE_HL = /\^\^(.+?)\^\^/g;
const RE_STRIKE = /~~(.+?)~~/g;

function hasComponent(s) {
  return s.indexOf("{{") !== -1 && s.indexOf("}}", s.indexOf("{{")) !== -1;
}

// Replace balanced {{...}} (nesting allowed) with the component glyph.
function replaceComponents(s) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    if (s[i] === "{" && s[i + 1] === "{") {
      let depth = 0;
      let j = i;
      let end = -1;
      while (j < s.length) {
        if (s[j] === "{" && s[j + 1] === "{") { depth += 1; j += 2; continue; }
        if (s[j] === "}" && s[j + 1] === "}") {
          depth -= 1;
          j += 2;
          if (depth === 0) { end = j; break; }
          continue;
        }
        j += 1;
      }
      if (end === -1) { out += s.slice(i); break; }
      out += "⧉";
      i = end;
    } else {
      out += s[i];
      i += 1;
    }
  }
  return out;
}

function fresh(re) { re.lastIndex = 0; return re; }

/** True when the string contains any construct that plainText rewrites (or is empty / over the cap). */
export function hasMarkup(s) {
  if (typeof s !== "string" || s === "" || s.length > MAX_DISPLAY) return true;
  if (hasComponent(s) && replaceComponents(s) !== s) return true;
  for (const re of [RE_IMG, RE_LINK, RE_REF, RE_TAG_BR, RE_PAGE, RE_TAG, RE_BOLD, RE_ITAL, RE_HL, RE_STRIKE]) {
    if (fresh(re).test(s)) return true;
  }
  return false;
}

function rewrite(s, resolveRef, depthLimit) {
  let t = s;
  if (hasComponent(t)) t = replaceComponents(t);
  t = t.replace(RE_IMG, (_, alt) => `▣ ${alt}`);
  t = t.replace(RE_LINK, (_, txt) => txt);
  t = t.replace(RE_REF, (_, uid) => {
    if (depthLimit <= 0) return "…";
    let ref;
    try { ref = resolveRef ? resolveRef(uid) : null; } catch { ref = null; }
    if (typeof ref !== "string") return "…";
    let r = rewrite(ref, () => "…", 0);
    if (r.length > REF_MAX) r = `${r.slice(0, REF_MAX - 1)}…`;
    return r;
  });
  t = t.replace(RE_TAG_BR, (_, x) => x);
  t = t.replace(RE_PAGE, (_, x) => x);
  t = t.replace(RE_TAG, (_, pre, x) => pre + x);
  t = t.replace(RE_BOLD, (_, x) => x);
  t = t.replace(RE_ITAL, (_, x) => x);
  t = t.replace(RE_HL, (_, x) => x);
  t = t.replace(RE_STRIKE, (_, x) => x);
  return t;
}

/** Block string -> display text. Pure; resolveRef(uid) returns the referenced block's string or null. */
export function plainText(s, resolveRef) {
  if (typeof s !== "string" || s === "") return "·";
  const tp = taskParts(s);
  let t;
  if (tp.state) {
    const glyph = tp.state === "DONE" ? "☑" : "☐";
    t = tp.rest === "" ? glyph : `${glyph} ${rewrite(tp.rest, resolveRef, 1)}`;
  } else t = rewrite(s, resolveRef, 1);
  if (t.length > MAX_DISPLAY) t = `${t.slice(0, MAX_DISPLAY - 1)}…`;
  if (t === "") return "·";
  return t;
}

// ---- tags, editing, attribute carriers (Phase 12) ----

const RE_TAG_SCAN = /#\[\[([^\]]+)\]\]|(^|[\s(])#([\p{L}\p{N}_/-]+(?:[.:][\p{L}\p{N}_/-]+)*)/gu;

/** First `#tag`, `#[[tag]]` or task macro (tag todo / done) in text order that has a colour in `map` (lowercase keys). */
export function tagColor(s, map) {
  if (typeof s !== "string" || !map || typeof map.get !== "function" || map.size === 0) return undefined;
  const tp = taskParts(s);
  if (tp.state) {
    const c = map.get(tp.state.toLowerCase());
    if (c) return c;
  }
  const re = new RegExp(RE_TAG_SCAN.source, "gu");
  let m;
  while ((m = re.exec(s)) !== null) {
    const name = (m[1] !== undefined ? m[1] : m[3]).toLowerCase();
    const c = map.get(name);
    if (c) return c;
  }
  return undefined;
}

/**
 * New block string for a node whose bound text now shows `displayed`, or null when it cannot be written back
 * (markup in the block, empty text, unchanged). Strips the fold suffix, a leading star and a task glyph; puts the
 * task prefix back.
 */
export function editableText(node, displayed, { star = false } = {}) {
  if (!node || typeof displayed !== "string") return null;
  let text = displayed;
  if (isFolded(node)) {
    const suffix = ` (+${countHidden(node)})`;
    if (!text.endsWith(suffix)) return null;
    text = text.slice(0, -suffix.length);
  }
  if (star && text.startsWith("★ ")) text = text.slice(2);
  const tp = taskParts(node.string);
  const meta = tp.state ? splitTaskMeta(tp.rest) : { body: tp.rest, suffix: "" };
  if (tp.state) {
    if (text.startsWith("☐ ") || text.startsWith("☑ ")) text = text.slice(2);
    else if (text === "☐" || text === "☑") text = "";
  }
  if (hasMarkup(meta.body)) return null;
  if (text === "" || text === "·") return null;
  const next = tp.prefix + text + meta.suffix;
  return next === node.string ? null : next;
}

const CARRIER_RE = /^([^:\n`{]{1,60})::$/;
const carrierName = (s) => {
  if (typeof s !== "string") return null;
  const m = CARRIER_RE.exec(s.trim());
  if (!m) return null;
  const name = m[1].trim();
  return name === "" || name.startsWith("BT_attr") ? null : name;
};

/**
 * Attribute-edge transform (MM-7): a `Name::` child with drawable children and an open state is not drawn; its
 * children are spliced into its parent's children at its position with `edgeLabel` and `via`. Pure; returns the
 * input tree itself when off. Folded nodes keep their raw children.
 */
export function visualTree(tree, { attrEdges = false } = {}) {
  if (!tree || !attrEdges) return tree;
  function conv(node) {
    if (node.open === false || node.children.length === 0) return node;
    const out = [];
    let changed = false;
    for (const c of node.children) {
      const name = c.open !== false && c.children.length > 0 ? carrierName(c.string) : null;
      if (name !== null) {
        changed = true;
        const label = plainText(name);
        for (const k of c.children) {
          const kk = conv(k);
          out.push({ ...kk, edgeLabel: label, via: c.uid });
        }
      } else {
        const cc = conv(c);
        if (cc !== c) changed = true;
        out.push(cc);
      }
    }
    return changed ? { ...node, children: out } : node;
  }
  return conv(tree);
}

// ---- wrapping and sizing ----

/** Split on \n, wrap greedily on spaces, break words wider than maxWidth by character. measure(str) -> width. */
export function wrapLines(text, maxWidth, measure) {
  const out = [];
  for (const para of String(text).split("\n")) {
    if (para === "") { out.push(""); continue; }
    let line = "";
    const flush = () => { out.push(line); line = ""; };
    for (const word of para.split(" ")) {
      const cand = line === "" ? word : `${line} ${word}`;
      if (measure(cand) <= maxWidth) { line = cand; continue; }
      if (line !== "") flush();
      if (measure(word) <= maxWidth) { line = word; continue; }
      let chunk = "";
      for (const ch of Array.from(word)) {
        if (chunk !== "" && measure(chunk + ch) > maxWidth) { out.push(chunk); chunk = ch; } else chunk += ch;
      }
      line = chunk;
    }
    out.push(line);
  }
  return out;
}

/** measure(str, fontSize) -> width. Returns container and bound-text geometry. */
export function nodeSize(text, fontSize, measure, maxWidth = MAX_TEXT_WIDTH, pad = PAD_Y) {
  const padY = Number.isFinite(pad) ? pad : PAD_Y;
  const padX = padY + (PAD_X - PAD_Y);
  const m = (s) => measure(s, fontSize);
  const lines = wrapLines(text, maxWidth, m);
  let tw = 0;
  for (const l of lines) tw = Math.max(tw, m(l));
  const textWidth = Math.max(1, Math.ceil(tw));
  const textHeight = lines.length * fontSize * LINE_HEIGHT;
  return {
    width: textWidth + 2 * padX,
    height: textHeight + 2 * padY,
    textWidth,
    textHeight,
    lines,
    text: lines.join("\n"),
  };
}

// ---- layout ----

/**
 * Pure O(n) layout. sizes: uid -> {width, height}; pinned: uid -> {x, y} (subtrees lay out relative to them);
 * root: top-left the root keeps. Returns uid -> {x, y} (top-left, scene coordinates) for visible nodes only.
 */
export function layoutTree({ tree, sizes, layout = "right", pinned = {}, root = { x: 0, y: 0 }, gapOf = () => LEVEL_GAP, siblingGap: siblingGapIn, levelGap = LEVEL_GAP }) {
  const pos = {};
  if (!tree) return pos;
  const siblingGap = siblingGapIn ?? SIBLING_GAP;
  const sz = (n) => sizes[n.uid] || { width: 0, height: 0 };
  const isPinned = (n) => n.uid !== tree.uid && pinned[n.uid] && Number.isFinite(pinned[n.uid].x) && Number.isFinite(pinned[n.uid].y);
  if (layout === "radial") return radial(tree, sz, isPinned, pinned, root, pos, levelGap);
  if (layout === "fishbone") return fishboneLayout({ tree, sizes, pinned, root, gapOf, siblingGap: siblingGapIn }).positions;
  if (layout === "org") return layoutTree({ tree, sizes, layout: "down", pinned, root, gapOf, siblingGap: siblingGapIn ?? ORG_SIBLING_GAP });
  if (layout === "both") return layoutSplit(tree, sizes, pinned, root, gapOf, siblingGapIn, "right", "left");
  if (layout === "updown") return layoutSplit(tree, sizes, pinned, root, gapOf, siblingGapIn, "down", "up");
  const dirL = layout === "cause" ? "left" : layout;

  const horizontal = dirL === "right" || dirL === "left";
  const cross = (n) => (horizontal ? sz(n).height : sz(n).width);
  const ext = new Map();
  const free = (n) => visibleChildren(n).filter((k) => !isPinned(k));
  function extent(n) {
    let span = 0;
    const kids = free(n);
    for (let i = 0; i < kids.length; i++) span += extent(kids[i]) + (i ? siblingGap : 0);
    for (const k of visibleChildren(n)) if (isPinned(k)) extent(k);
    const e = Math.max(cross(n), span);
    ext.set(n, { e, span });
    return e;
  }
  function place(n, x, y) {
    pos[n.uid] = { x, y };
    const s = sz(n);
    const { span } = ext.get(n);
    const kids = free(n);
    let cursor = (horizontal ? y + s.height / 2 : x + s.width / 2) - span / 2;
    for (const k of kids) {
      const ks = sz(k);
      const e = ext.get(k).e;
      const c = cursor + (e - cross(k)) / 2;
      const gap = gapOf(k.uid);
      let kx;
      let ky;
      if (dirL === "right") { kx = x + s.width + gap; ky = c; }
      else if (dirL === "left") { kx = x - gap - ks.width; ky = c; }
      else if (dirL === "down") { kx = c; ky = y + s.height + gap; }
      else { kx = c; ky = y - gap - ks.height; }
      place(k, kx, ky);
      cursor += e + siblingGap;
    }
    for (const k of visibleChildren(n)) if (isPinned(k)) place(k, pinned[k.uid].x, pinned[k.uid].y);
  }
  extent(tree);
  place(tree, root.x, root.y);
  return pos;
}

/** Even children go one way (right, or down), odd children go the other (left, or up). Deeper nodes follow that side. */
function layoutSplit(tree, sizes, pinned, rootPos, gapOf, siblingGap, evenSide, oddSide) {
  const pos = {};
  if (!tree) return pos;
  const even = [];
  const odd = [];
  visibleChildren(tree).forEach((k, i) => (i % 2 === 0 ? even : odd).push(k));
  const merge = (list, side) => {
    if (!list.length) return;
    const rel = layoutTree({ tree: { ...tree, children: list }, sizes, layout: side, pinned, root: rootPos, gapOf, siblingGap });
    Object.assign(pos, rel);
  };
  merge(even, evenSide);
  merge(odd, oddSide);
  pos[tree.uid] = { x: rootPos.x, y: rootPos.y };
  return pos;
}

export const FISH_BONE_OFFSET = 50;
export const FISH_SLOT_PAD = 60;
export const FISH_RIB_GAP = 40;

/**
 * Fishbone (MM-11): the root is the head at `root`; the spine runs left from the middle of its left edge. Level-1
 * causes alternate above (even) and below (odd); each subtree lays out as `left` and sits wholly on one side.
 * Returns {positions, spine: {x1, x2, y} | null, slotX: uid -> spine x of that bone}.
 */
export function fishboneLayout({ tree, sizes, pinned = {}, root = { x: 0, y: 0 }, gapOf = () => LEVEL_GAP, siblingGap }) {
  const positions = {};
  const slotX = {};
  if (!tree) return { positions, spine: null, slotX };
  const sz = (uid) => sizes[uid] || { width: 0, height: 0 };
  const rs = sz(tree.uid);
  positions[tree.uid] = { x: root.x, y: root.y };
  const spineY = root.y + rs.height / 2;
  const kids = visibleChildren(tree);
  if (kids.length === 0) return { positions, spine: null, slotX };
  const isPinned = (k) => pinned[k.uid] && Number.isFinite(pinned[k.uid].x) && Number.isFinite(pinned[k.uid].y);
  const free = kids.filter((k) => !isPinned(k));
  const parts = free.map((k) => {
    const rel = layoutTree({ tree: k, sizes, layout: "left", pinned, gapOf, siblingGap, root: { x: 0, y: 0 } });
    const abs = new Set();
    const mark = (n, inside) => {
      for (const c of visibleChildren(n)) {
        const p = inside || isPinned(c);
        if (p) abs.add(c.uid);
        mark(c, p);
      }
    };
    mark(k, false);
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const uid of Object.keys(rel)) {
      if (abs.has(uid)) continue;
      const s = sz(uid);
      minX = Math.min(minX, rel[uid].x); maxX = Math.max(maxX, rel[uid].x + s.width);
      minY = Math.min(minY, rel[uid].y); maxY = Math.max(maxY, rel[uid].y + s.height);
    }
    return { k, rel, abs, minX, maxX, minY, maxY, width: maxX - minX };
  });
  let cursor = root.x;
  for (let j = 0; j * 2 < parts.length; j++) {
    const above = parts[2 * j];
    const below = parts[2 * j + 1];
    const maxw = Math.max(above.width, below ? below.width : 0);
    const spineX = cursor - 20;
    const right = spineX - FISH_RIB_GAP;
    for (const part of [above, below]) {
      if (!part) continue;
      const dx = right - part.maxX;
      const dy = part === above ? spineY - FISH_BONE_OFFSET - part.maxY : spineY + FISH_BONE_OFFSET - part.minY;
      for (const uid of Object.keys(part.rel)) positions[uid] = part.abs.has(uid) ? { ...part.rel[uid] } : { x: part.rel[uid].x + dx, y: part.rel[uid].y + dy };
      slotX[part.k.uid] = spineX;
    }
    cursor -= maxw + FISH_SLOT_PAD;
  }
  const x1 = free.length ? cursor : root.x - 80;
  for (const k of kids) {
    if (!isPinned(k)) continue;
    const rel = layoutTree({ tree: k, sizes, layout: "left", pinned, gapOf, siblingGap, root: pinned[k.uid] });
    for (const uid of Object.keys(rel)) positions[uid] = rel[uid];
    slotX[k.uid] = Math.min(root.x, Math.max(x1, pinned[k.uid].x + sz(k.uid).width));
  }
  return { positions, spine: { x1, x2: root.x, y: spineY }, slotX };
}

const OVERLAP_PAD = 2;

/** True when two boxes of a placed map overlap. Uniform grid, so linear in the node count. */
export function anyOverlap(rects) {
  let cell = 0;
  for (const r of rects) cell = Math.max(cell, r.width, r.height);
  if (!(cell > 0)) return false;
  const grid = new Map();
  const key = (i, j) => `${i},${j}`;
  for (let n = 0; n < rects.length; n++) {
    const r = rects[n];
    const x1 = r.x + OVERLAP_PAD;
    const y1 = r.y + OVERLAP_PAD;
    const x2 = r.x + r.width - OVERLAP_PAD;
    const y2 = r.y + r.height - OVERLAP_PAD;
    if (!(x2 > x1) || !(y2 > y1)) continue;
    const i0 = Math.floor(x1 / cell); const i1 = Math.floor(x2 / cell);
    const j0 = Math.floor(y1 / cell); const j1 = Math.floor(y2 / cell);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j);
        let list = grid.get(k);
        if (!list) { list = []; grid.set(k, list); }
        for (const o of list) {
          if (o.x1 < x2 && x1 < o.x2 && o.y1 < y2 && y1 < o.y2) return true;
        }
        list.push({ x1, y1, x2, y2 });
      }
    }
  }
  return false;
}

// Children of n fan out inside the wedge [angle - width/2, angle + width/2], each at `r` from its parent's centre.
function fanSubtree(n, ncx, ncy, angle, width, c) {
  const kids = visibleChildren(n);
  const m = kids.length;
  for (let i = 0; i < m; i++) {
    const k = kids[i];
    const ks = c.sz(k);
    const a = angle - width / 2 + (width * (i + 0.5)) / m;
    const w = width / m;
    if (c.isPinned(k)) {
      const kcx = c.pinned[k.uid].x + ks.width / 2;
      const kcy = c.pinned[k.uid].y + ks.height / 2;
      c.pos[k.uid] = { x: c.pinned[k.uid].x, y: c.pinned[k.uid].y };
      fanSubtree(k, kcx, kcy, Math.atan2(kcy - c.cy, kcx - c.cx), w, c);
      continue;
    }
    const kcx = ncx + c.step * Math.cos(a);
    const kcy = ncy + c.step * Math.sin(a);
    c.pos[k.uid] = { x: kcx - ks.width / 2, y: kcy - ks.height / 2 };
    fanSubtree(k, kcx, kcy, a, w, c);
  }
}

function radialFan(tree, sz, isPinned, pinned, rootPos, pos) {
  const rs = sz(tree);
  const cx = rootPos.x + rs.width / 2;
  const cy = rootPos.y + rs.height / 2;
  pos[tree.uid] = { x: rootPos.x, y: rootPos.y };
  const c = { sz, isPinned, pinned, pos, cx, cy, step: RADIAL_STEP };
  const kids = visibleChildren(tree);
  const m = kids.length;
  for (let i = 0; i < m; i++) {
    const k = kids[i];
    const ks = sz(k);
    const a = -Math.PI / 2 + (2 * Math.PI * i) / m;
    const w = (2 * Math.PI) / m;
    if (isPinned(k)) {
      const kcx = pinned[k.uid].x + ks.width / 2;
      const kcy = pinned[k.uid].y + ks.height / 2;
      pos[k.uid] = { x: pinned[k.uid].x, y: pinned[k.uid].y };
      fanSubtree(k, kcx, kcy, Math.atan2(kcy - cy, kcx - cx), w, c);
      continue;
    }
    const kcx = cx + RADIAL_RADIUS * Math.cos(a);
    const kcy = cy + RADIAL_RADIUS * Math.sin(a);
    pos[k.uid] = { x: kcx - ks.width / 2, y: kcy - ks.height / 2 };
    fanSubtree(k, kcx, kcy, a, w, c);
  }
  return pos;
}

/**
 * Rings: every node of a depth sits on one circle round the root, in a wedge as wide as its share of the leaves.
 * Each ring is far enough out that neighbours in a wedge and nodes on the next ring cannot touch.
 */
function radialRings(tree, sz, isPinned, pinned, rootPos, levelGap) {
  const pos = {};
  const rs = sz(tree);
  const cx = rootPos.x + rs.width / 2;
  const cy = rootPos.y + rs.height / 2;
  pos[tree.uid] = { x: rootPos.x, y: rootPos.y };
  const gap = Math.max(8, levelGap / 2);
  const diag = (n) => { const s = sz(n); return Math.hypot(s.width, s.height); };
  const free = (n) => visibleChildren(n).filter((k) => !isPinned(k));
  const leaves = new Map();
  function count(n) {
    const kids = free(n);
    let l = 0;
    for (const k of kids) l += count(k);
    if (kids.length === 0) l = 1;
    leaves.set(n, l);
    return l;
  }
  count(tree);
  const wedge = new Map();
  const angle = new Map();
  const depthOf = new Map();
  const rings = [];
  const place = (n, a, w, d) => {
    wedge.set(n, w);
    angle.set(n, a);
    depthOf.set(n, d);
    if (d > 0) (rings[d] || (rings[d] = [])).push(n);
    const kids = free(n);
    if (!kids.length) return;
    const total = leaves.get(n);
    if (d === 0) {
      const widths = kids.map((k) => Math.min(Math.PI, (2 * Math.PI * leaves.get(k)) / total));
      let cursor = -Math.PI / 2 - widths[0] / 2;
      kids.forEach((k, i) => { place(k, cursor + widths[i] / 2, widths[i], 1); cursor += widths[i]; });
      return;
    }
    let cursor = a - w / 2;
    for (const k of kids) {
      const kw = (w * leaves.get(k)) / total;
      place(k, cursor + kw / 2, kw, d + 1);
      cursor += kw;
    }
  };
  place(tree, 0, 2 * Math.PI, 0);
  const radius = [0];
  let prevDiag = diag(tree);
  for (let d = 1; d < rings.length; d++) {
    const list = rings[d] || [];
    let maxDiag = 0;
    let need = 0;
    for (const n of list) {
      const dg = diag(n);
      maxDiag = Math.max(maxDiag, dg);
      const half = Math.sin(Math.max(wedge.get(n), 1e-6) / 2);
      need = Math.max(need, (dg + gap) / (2 * half));
    }
    const out = radius[d - 1] + (prevDiag + maxDiag) / 2 + gap;
    radius[d] = Math.max(d === 1 ? RADIAL_RADIUS : 0, out, need);
    prevDiag = maxDiag;
  }
  const c = { sz, isPinned, pinned, pos, cx, cy, step: RADIAL_STEP };
  for (const [n, d] of depthOf) {
    if (d === 0) continue;
    const s = sz(n);
    const a = angle.get(n);
    pos[n.uid] = { x: cx + radius[d] * Math.cos(a) - s.width / 2, y: cy + radius[d] * Math.sin(a) - s.height / 2 };
  }
  const pend = [tree];
  while (pend.length) {
    const n = pend.pop();
    for (const k of visibleChildren(n)) {
      if (isPinned(k)) {
        const ks = sz(k);
        const kcx = pinned[k.uid].x + ks.width / 2;
        const kcy = pinned[k.uid].y + ks.height / 2;
        pos[k.uid] = { x: pinned[k.uid].x, y: pinned[k.uid].y };
        const dirA = Math.atan2(kcy - cy, kcx - cx);
        c.step = RADIAL_STEP;
        fanSubtree(k, kcx, kcy, dirA, Math.PI / 2, c);
      } else pend.push(k);
    }
  }
  return pos;
}

function radial(tree, sz, isPinned, pinned, rootPos, pos, levelGap) {
  radialFan(tree, sz, isPinned, pinned, rootPos, pos);
  const rects = [];
  const stack = [tree];
  while (stack.length) {
    const n = stack.pop();
    const p = pos[n.uid];
    const s = sz(n);
    if (p) rects.push({ x: p.x, y: p.y, width: s.width, height: s.height });
    for (const k of visibleChildren(n)) stack.push(k);
  }
  if (!anyOverlap(rects)) return pos;
  return radialRings(tree, sz, isPinned, pinned, rootPos, levelGap);
}

/**
 * Nearest candidate whose center lies in the 90-degree cone of `dir` from `from`'s center; lowest distance wins.
 * from/candidates: {id, x, y, width, height}. Returns the id or null.
 */
export function nearestInDirection(from, candidates, dir) {
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  let best = null;
  let bestD = Infinity;
  for (const c of candidates) {
    if (c.id === from.id) continue;
    const dx = c.x + c.width / 2 - fx;
    const dy = c.y + c.height / 2 - fy;
    const inCone =
      dir === "right" ? dx > 0 && Math.abs(dy) <= dx
      : dir === "left" ? dx < 0 && Math.abs(dy) <= -dx
      : dir === "down" ? dy > 0 && Math.abs(dx) <= dy
      : dir === "up" ? dy < 0 && Math.abs(dx) <= -dy
      : false;
    if (!inCone) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = c.id; }
  }
  return best;
}
