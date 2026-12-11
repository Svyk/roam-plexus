import { nonce } from "./elements.js";
import { classifyLink } from "./link-tools.js";
import { cleanLibraryName, cleanShapeName, libraryNameFromTitle, libraryTitle } from "./library-store.js";
import { commonBounds } from "./scene.js";
import { cleanKeywords, formatCategoryLine, parseCategoryLine, restoreElement } from "./shape-payload.js";
import { categoryById, categoryOf, categoryPageTitle } from "./shape-taxonomy.js";
import { C, HAND_FONT, LINE_HEIGHT, round2 } from "./starter/kit.js";

// Pure logic for "Make a shape from words":
// - Request blocks on `Plexus/Shape requests` (plan creation, map open requests, plan completion)
// - Validation & house-style normalisation for `px_library_add` (matching test/starter-library.test.js)
export const SHAPE_REQUESTS_PAGE = "Plexus/Shape requests";
export const REQUEST_DESCRIPTION_MAX = 200;
export const MAX_SHAPE_ELEMENTS = 500;
export const MIN_SHAPE_LONGEST = 60;
export const MAX_SHAPE_LONGEST = 400;

export const ALLOWED_SHAPE_TYPES = Object.freeze(new Set([
  "rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text",
]));

const SAFE_LINK = new Set(["page", "block", "url"]);
const TODO_RE = /^\{\{(?:\[\[TODO\]\]|TODO)\}\}\s*/i;
const DONE_RE = /^\{\{(?:\[\[DONE\]\]|DONE)\}\}\s*/i;
const REQUEST_PREFIX_RE = /^Shape request:\s*/i;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

const STROKE_PALETTE = Object.freeze([
  C.ink, C.subtle, C.muted, C.teal, C.blueInk, C.redInk, C.amberInk,
]);

const FILL_PALETTE = Object.freeze([
  C.yellow, C.blue, C.green, C.coral, C.sand, C.paper, C.ink,
]);

const finite = (n) => typeof n === "number" && Number.isFinite(n);

function parseHexRgb(hex) {
  const m = HEX_COLOR_RE.exec(String(hex ?? "").trim());
  if (!m) return null;
  const raw = m[1];
  if (raw.length === 3) {
    return [
      parseInt(raw[0] + raw[0], 16),
      parseInt(raw[1] + raw[1], 16),
      parseInt(raw[2] + raw[2], 16),
    ];
  }
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

function nearestPaletteColor(color, palette, fallback) {
  const raw = String(color ?? "").trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === "transparent") return fallback === "transparent" ? "transparent" : C.ink;
  const exact = palette.find((c) => c.toLowerCase() === raw);
  if (exact) return exact;
  const rgb = parseHexRgb(raw);
  if (!rgb) return fallback;
  let best = fallback;
  let bestDist = Infinity;
  for (const candidate of palette) {
    const crgb = parseHexRgb(candidate);
    if (!crgb) continue;
    const dr = rgb[0] - crgb[0];
    const dg = rgb[1] - crgb[1];
    const db = rgb[2] - crgb[2];
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

// ---- Shape requests on Plexus/Shape requests

export function cleanRequestDescription(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, REQUEST_DESCRIPTION_MAX)
    .trim();
}

export function formatLibraryLine(libraryName) {
  const clean = cleanLibraryName(libraryName);
  return clean ? `Library:: [[${libraryTitle(clean)}]]` : null;
}

export function parseLibraryLine(line) {
  const m = /^Library::\s*(.*)$/i.exec(String(line ?? "").trim());
  if (!m) return null;
  const bare = m[1].trim().replace(/^\[\[|\]\]$/g, "").trim();
  if (!bare) return null;
  return libraryNameFromTitle(bare) ?? cleanLibraryName(bare) ?? null;
}

// Pure write plan for a new request block on `Plexus/Shape requests`.
export function planShapeRequest({ description, category, library, newUid } = {}) {
  const desc = cleanRequestDescription(description);
  if (!desc) return { error: "Describe the shape you want" };
  const cat = categoryOf(category);
  if (!cat) return { error: "Choose a valid category" };
  const lib = cleanLibraryName(library);
  if (!lib) return { error: "Choose a target library" };
  const gen = typeof newUid === "function" ? newUid : () => `plx${Math.random().toString(36).slice(2, 11)}`;
  const uid = String(gen());
  return {
    error: null,
    page: SHAPE_REQUESTS_PAGE,
    block: {
      uid,
      string: `{{[[TODO]]}} Shape request: ${desc}`,
    },
    children: [
      { uid: String(gen()), string: formatCategoryLine(cat.id) },
      { uid: String(gen()), string: formatLibraryLine(lib) },
    ],
    description: desc,
    category: cat.id,
    categoryName: cat.name,
    library: lib,
  };
}

// Maps blocks from `Plexus/Shape requests` (each `{ uid, string, order?, children: [{ string }] }`)
// into open shape requests: [{ uid, description, category, categoryName, library }].
export function mapShapeRequests(blocks) {
  const out = [];
  const list = [...(Array.isArray(blocks) ? blocks : [])]
    .sort((a, b) => (Number(a?.order) || 0) - (Number(b?.order) || 0));
  for (const block of list) {
    const uid = typeof block?.uid === "string" ? block.uid.trim() : "";
    const raw = String(block?.string ?? "").trim();
    if (!uid || !TODO_RE.test(raw)) continue;
    const body = raw.replace(TODO_RE, "").replace(REQUEST_PREFIX_RE, "").trim();
    if (!body) continue;
    let category = null;
    let library = null;
    for (const child of Array.isArray(block.children) ? block.children : []) {
      const s = String(child?.string ?? "").trim();
      if (!category) {
        const cat = parseCategoryLine(s);
        if (cat) { category = cat; continue; }
      }
      if (!library) {
        const lib = parseLibraryLine(s);
        if (lib) { library = lib; }
      }
    }
    const catObj = category ? categoryById(category) : null;
    out.push({
      uid,
      description: body,
      category: catObj ? catObj.id : null,
      categoryName: catObj ? catObj.name : null,
      library: library ?? null,
    });
  }
  return out;
}

// Pure plan to mark a shape request block DONE and link the new shape block under it.
export function planRequestCompletion(blockString, shapeUid) {
  const uid = String(shapeUid ?? "").trim();
  if (!uid) return { error: "Missing new shape uid" };
  const raw = String(blockString ?? "").trim();
  let nextString;
  if (TODO_RE.test(raw)) {
    nextString = raw.replace(TODO_RE, "{{[[DONE]]}} ");
  } else if (DONE_RE.test(raw)) {
    nextString = raw;
  } else {
    nextString = raw ? `{{[[DONE]]}} ${raw}` : "{{[[DONE]]}} Shape request";
  }
  return {
    error: null,
    string: nextString,
    childString: `Shape:: ((${uid}))`,
  };
}

// ---- Validation and house-style normalisation for px_library_add

function measureTextBox(str, fontSize, lineHeight = LINE_HEIGHT) {
  const lines = String(str ?? "").split("\n");
  let maxLen = 1;
  for (const l of lines) if (l.length > maxLen) maxLen = l.length;
  return {
    width: Math.max(12, Math.ceil(maxLen * fontSize * 0.58)),
    height: Math.ceil(lines.length * fontSize * lineHeight),
  };
}

function pointBounds(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt[0] < minX) minX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] > maxY) maxY = pt[1];
  }
  return { width: maxX - minX, height: maxY - minY };
}

// Structural validation matching test/starter-library.test.js:
// native types only, finite coordinates & dimensions, non-empty text, valid points starting at [0,0], no deleted/locked elements, no duplicate ids.
export function validateShapeElements(elements) {
  const errors = [];
  if (!Array.isArray(elements) || elements.length === 0) {
    return { ok: false, errors: ["elements must be a non-empty array"] };
  }
  if (elements.length > MAX_SHAPE_ELEMENTS) {
    return { ok: false, errors: [`At most ${MAX_SHAPE_ELEMENTS} elements per shape`] };
  }
  const seenIds = new Set();
  for (let i = 0; i < elements.length; i += 1) {
    const el = elements[i];
    const at = `elements[${i}]`;
    if (!el || typeof el !== "object" || Array.isArray(el)) {
      errors.push(`${at} must be an object`);
      continue;
    }
    if (typeof el.type !== "string" || !ALLOWED_SHAPE_TYPES.has(el.type)) {
      errors.push(`${at}.type must be one of: ${[...ALLOWED_SHAPE_TYPES].join(", ")}`);
      continue;
    }
    if (el.id !== undefined) {
      if (typeof el.id !== "string" || !el.id.trim()) {
        errors.push(`${at}.id must be a non-empty string`);
      } else if (seenIds.has(el.id)) {
        errors.push(`${at}.id "${el.id}" is duplicated`);
      } else {
        seenIds.add(el.id);
      }
    }
    if (!finite(el.x) || !finite(el.y)) {
      errors.push(`${at} needs finite x and y`);
    }
    if (el.isDeleted === true) errors.push(`${at}.isDeleted must be false`);
    if (el.locked === true) errors.push(`${at}.locked must be false`);
    if (el.angle !== undefined && !finite(el.angle)) errors.push(`${at}.angle must be finite`);
    if (el.strokeWidth !== undefined && (!finite(el.strokeWidth) || el.strokeWidth <= 0)) errors.push(`${at}.strokeWidth must be > 0`);
    if (el.roughness !== undefined && (!finite(el.roughness) || el.roughness < 0 || el.roughness > 2)) errors.push(`${at}.roughness must be 0 to 2`);
    if (el.opacity !== undefined && (!finite(el.opacity) || el.opacity < 0 || el.opacity > 100)) errors.push(`${at}.opacity must be 0 to 100`);
    if (el.link != null && !SAFE_LINK.has(classifyLink(el.link)?.kind)) errors.push(`${at}.link is not an allowed link`);

    if (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") {
      if (!finite(el.width) || !finite(el.height) || el.width <= 0 || el.height <= 0) {
        errors.push(`${at} (${el.type}) needs positive finite width and height`);
      }
    } else if (el.type === "text") {
      if (typeof el.text !== "string" || !el.text.trim()) {
        errors.push(`${at} (text) needs a non-empty text string`);
      }
      if (el.fontSize !== undefined && (!finite(el.fontSize) || el.fontSize <= 0)) {
        errors.push(`${at}.fontSize must be > 0`);
      }
      if (el.width !== undefined && (!finite(el.width) || el.width < 0)) errors.push(`${at}.width must be finite >= 0`);
      if (el.height !== undefined && (!finite(el.height) || el.height < 0)) errors.push(`${at}.height must be finite >= 0`);
    } else if (el.type === "line" || el.type === "arrow" || el.type === "freedraw") {
      if (!Array.isArray(el.points) || el.points.length < 2) {
        errors.push(`${at} (${el.type}) needs points array with at least 2 points`);
      } else {
        let badPoint = false;
        for (const pt of el.points) {
          if (!Array.isArray(pt) || pt.length < 2 || !finite(pt[0]) || !finite(pt[1])) {
            badPoint = true;
            break;
          }
        }
        if (badPoint) {
          errors.push(`${at}.points must contain [x, y] finite number pairs`);
        } else if (el.points[0][0] !== 0 || el.points[0][1] !== 0) {
          errors.push(`${at}.points must start at [0, 0]`);
        }
      }
      if (el.width !== undefined && !finite(el.width)) errors.push(`${at}.width must be finite`);
      if (el.height !== undefined && !finite(el.height)) errors.push(`${at}.height must be finite`);
    }
  }
  return { ok: errors.length === 0, errors };
}

// Normalises validated elements into complete Excalidraw 0.18 elements.
// Unless `keepStyle` is true, applies Visual notes house style:
// - roughness 1
// - Excalifont (fontFamily 5)
// - Visual notes palette colours (strokes & fills snapped to nearest palette hex from kit.js)
// - one shared groupId across all elements
// - origin at (0, 0) and longest side scaled into 60..400 px
export function normalizeShapeElements(elements, { keepStyle = false, newId = null, now = Date.now() } = {}) {
  let seq = 0;
  const genId = typeof newId === "function" ? newId : () => `sh${Date.now().toString(36)}${(++seq).toString(36)}`;
  const idMap = new Map();
  const base = elements.map((raw) => {
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : String(genId());
    if (raw.id) idMap.set(raw.id, id);
    const restored = restoreElement({ ...raw, id }, { now });
    restored.isDeleted = false;
    restored.locked = false;
    restored.frameId = null;
    restored.version = 1;
    restored.seed = Number.isInteger(restored.seed) && restored.seed > 0 ? restored.seed : nonce();
    restored.versionNonce = Number.isInteger(restored.versionNonce) && restored.versionNonce > 0 ? restored.versionNonce : nonce();
    restored.updated = finite(raw.updated) ? raw.updated : now;
    if (restored.type === "line" || restored.type === "arrow" || restored.type === "freedraw") {
      const pb = pointBounds(restored.points);
      if (!finite(raw.width)) restored.width = round2(pb.width);
      if (!finite(raw.height)) restored.height = round2(pb.height);
    }
    if (restored.type === "text") {
      restored.originalText = restored.text;
      if (!finite(raw.width) || !finite(raw.height)) {
        const measured = measureTextBox(restored.text, restored.fontSize, restored.lineHeight);
        if (!finite(raw.width)) restored.width = measured.width;
        if (!finite(raw.height)) restored.height = measured.height;
      }
    }
    return restored;
  });

  if (keepStyle) return base;

  const groupId = String(genId());
  const bounds = commonBounds(base);
  const ox = bounds ? bounds[0] : 0;
  const oy = bounds ? bounds[1] : 0;
  const bw = bounds ? Math.max(0, bounds[2] - bounds[0]) : 0;
  const bh = bounds ? Math.max(0, bounds[3] - bounds[1]) : 0;
  const longest = Math.max(bw, bh);
  let scale = 1;
  if (longest > 0 && longest < MIN_SHAPE_LONGEST) scale = MIN_SHAPE_LONGEST / longest;
  else if (longest > MAX_SHAPE_LONGEST) scale = MAX_SHAPE_LONGEST / longest;

  return base.map((el) => {
    const next = {
      ...el,
      x: round2((el.x - ox) * scale),
      y: round2((el.y - oy) * scale),
      width: round2(el.width * scale),
      height: round2(el.height * scale),
      roughness: 1,
      groupIds: [groupId],
      strokeColor: nearestPaletteColor(el.strokeColor, STROKE_PALETTE, C.ink),
      backgroundColor: nearestPaletteColor(el.backgroundColor, FILL_PALETTE, C.none),
    };
    if (Array.isArray(el.points)) {
      next.points = el.points.map((pt) => {
        const p = [round2(pt[0] * scale), round2(pt[1] * scale)];
        if (pt.length > 2 && finite(pt[2])) p.push(pt[2]);
        return p;
      });
    }
    if (el.type === "text") {
      next.fontFamily = HAND_FONT;
      next.fontSize = Math.max(10, Math.round((el.fontSize || 20) * scale));
      next.lineHeight = LINE_HEIGHT;
      next.backgroundColor = C.none;
    }
    return next;
  });
}

// Validates and cleans all fields of a `px_library_add` call (pure, no graph writes).
export function prepareLibraryAdd({ library, name, category = null, keywords = [], elements, keepStyle = false, newId = null, now = Date.now() } = {}) {
  const libName = cleanLibraryName(library);
  if (!libName) return { ok: false, error: "library must be a non-empty library name" };
  if (/^(device|this device|this computer)$/i.test(libName)) {
    return { ok: false, error: "library must name a graph library, not This device" };
  }
  const shapeName = cleanShapeName(name);
  if (!shapeName) return { ok: false, error: "name must be a non-empty shape name" };

  let catId = null;
  if (category != null && String(category).trim() !== "") {
    const cat = categoryOf(category);
    if (!cat) {
      return { ok: false, error: `Unknown category "${category}". Use one of: ${categoryPageTitleList()}` };
    }
    catId = cat.id;
  }

  if (keywords !== undefined && !Array.isArray(keywords)) {
    return { ok: false, error: "keywords must be an array of strings" };
  }
  const cleanedKeywords = cleanKeywords(keywords ?? []).map((k) => k.toLowerCase()).slice(0, 12);

  const check = validateShapeElements(elements);
  if (!check.ok) {
    return { ok: false, error: check.errors[0], errors: check.errors };
  }

  const normalized = normalizeShapeElements(elements, { keepStyle: !!keepStyle, newId, now });
  const bounds = commonBounds(normalized);
  return {
    ok: true,
    library: libName,
    name: shapeName,
    category: catId,
    keywords: cleanedKeywords,
    elements: normalized,
    keepStyle: !!keepStyle,
    bounds: bounds
      ? { width: round2(bounds[2] - bounds[0]), height: round2(bounds[3] - bounds[1]) }
      : { width: 0, height: 0 },
  };
}

function categoryPageTitleList() {
  return ["book", "layout", "container", "connector", "diagram", "chart", "people", "thinking", "objects", "nature", "tech", "science", "symbols"]
    .map((id) => `${id} (${categoryPageTitle(id).replace(/^Shapes\//, "")})`)
    .join(", ");
}
