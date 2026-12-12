import { parseImageRefs } from "./image.js";

export const PLACEHOLDER_REGION = "Region";
export const PLACEHOLDER_IMAGE_REGION = "Image region";
export const PLACEHOLDER_IMAGE_CROP = "Image crop";
export const PLACEHOLDER_FRAME = "Frame";
export const PLACEHOLDER_CAPTIONS = Object.freeze([PLACEHOLDER_REGION, PLACEHOLDER_IMAGE_REGION, PLACEHOLDER_IMAGE_CROP, PLACEHOLDER_FRAME]);

// Which kinds each placeholder is a placeholder for (cleanup only).
export const PLACEHOLDER_KINDS = Object.freeze({
  [PLACEHOLDER_REGION]: Object.freeze(["area", "group", "frame", "cframe"]),
  [PLACEHOLDER_FRAME]: Object.freeze(["frame", "cframe"]),
  [PLACEHOLDER_IMAGE_REGION]: Object.freeze(["rect", "poly", "imgrect", "imgpoly"]),
  [PLACEHOLDER_IMAGE_CROP]: Object.freeze(["rect"]),
});

export const KIND_WORDS = Object.freeze({
  area: "area",
  group: "group",
  frame: "frame",
  cframe: "clipped frame",
  rect: "crop",
  poly: "lasso",
  imgrect: "image area",
  imgpoly: "image lasso",
  box: "snip",
});

export const IMAGE_KINDS = new Set(["imgrect", "imgpoly"]);
export const isImageKind = (kind) => IMAGE_KINDS.has(kind);

const MAX_LABEL = 80;
const MAX_TITLE = 40;
const MAX_REF_TEXT = 40;

// True when caption is one of the generic placeholders for this kind. Frame-name checks are the caller's job.
export function isPlaceholderCaption(caption, kind) {
  const text = String(caption ?? "").trim();
  return Object.hasOwn(PLACEHOLDER_KINDS, text) && PLACEHOLDER_KINDS[text].includes(kind);
}

function cut(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(" ");
  const base = text[max - 1] === " " || space <= 0 ? head : head.slice(0, space);
  return `${base.trimEnd()}…`;
}

function dropMacros(text) {
  let out = text;
  for (let i = 0; i < 5; i++) {
    const next = out.replace(/\{\{(?:(?!\{\{)[\s\S])*?\}\}/g, " ");
    if (next === out) break;
    out = next;
  }
  return out;
}

function stripMarkup(input) {
  let text = dropMacros(String(input ?? ""));
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => ` ${alt} `);
  text = text.replace(/\[([^\]]*)\]\((?:\(\([^)]*\)\)|[^)]*)\)/g, " $1 ");
  text = text.replace(/#?\[\[/g, "[[");
  for (let pass = 0; pass < 3 && text.includes("[["); pass++) text = text.replace(/\[\[([^[\]]*)\]\]/g, "$1");
  text = text.replace(/(^|\s)#([^\s#[\]()]+)/g, "$1$2");
  return text.replace(/\*\*|__|\^\^|~~|`/g, "");
}

function collapseSeparators(text) {
  const parts = text.replace(/\s+/g, " ").trim().split(/(?:^|\s)[;·](?=\s|$)/).map((p) => p.trim()).filter(Boolean);
  return parts.join(" · ");
}

function blockText(uid, resolveBlock) {
  if (typeof resolveBlock !== "function") return "";
  let string;
  try { string = resolveBlock(uid); } catch { return ""; }
  if (typeof string !== "string" || /^\s*\{\{/.test(string)) return "";
  const plain = collapseSeparators(stripMarkup(string.replace(/\(\([\w-]+\)\)/g, " ")));
  return plain.slice(0, MAX_REF_TEXT).trim();
}

// Plain one-line text of a caption: markup stripped, block refs resolved through resolveBlock or dropped.
export function plainCaption(caption, resolveBlock) {
  const withRefs = String(caption ?? "").replace(/(\[[^\]]*\]\()?\(\(([\w-]+)\)\)/g, (whole, alias, uid) => (alias ? whole : ` ${blockText(uid, resolveBlock)} `));
  return collapseSeparators(stripMarkup(withRefs));
}

const MAX_MEMBER_TEXTS = 6;

// What a region's own scene elements say: the frame's name and the text inside it. Text counts when it is a member
// or its centre sits inside the members' box (an area around a shape still reads the words drawn on it). Shape labels
// come first, then free text, then arrow labels, each in reading order. Pure; pass the result to regionLabel.
export function regionContext(elements, region) {
  try {
    const live = (Array.isArray(elements) ? elements : []).filter((e) => e && !e.isDeleted);
    const byId = new Map(live.map((e) => [e.id, e]));
    const frameId = region?.frameId ?? region?.fr;
    const groupId = region?.groupId ?? region?.g;
    const ids = new Set(Array.isArray(region?.ids) ? region.ids : []);
    let frameName = "";
    let members;
    let box = null;
    if (region?.kind === "frame" || region?.kind === "cframe") {
      const frame = live.find((e) => e.id === frameId && e.type === "frame");
      frameName = frame?.name || "";
      members = live.filter((e) => e.frameId === frameId);
      if (frame) box = [frame.x, frame.y, frame.x + frame.width, frame.y + frame.height];
    } else if (region?.kind === "group") {
      members = live.filter((e) => Array.isArray(e.groupIds) && e.groupIds.includes(groupId));
    } else if (region?.kind === "box" && Array.isArray(region.b) && region.b.length === 4) {
      const [x, y, w, h] = region.b.map(Number);
      box = [x, y, x + w, y + h];
      members = [];
    } else if (ids.size) {
      members = live.filter((e) => ids.has(e.id));
    } else {
      members = [];
    }
    if (!box && members.length) {
      const num = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
      box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const e of members) {
        const x = num(e.x), y = num(e.y), w = Math.abs(num(e.width)), h = Math.abs(num(e.height));
        box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + w), Math.max(box[3], y + h)];
      }
    }
    const memberIds = new Set(members.map((e) => e.id));
    const inside = (e) => {
      if (!box) return false;
      const cx = Number(e.x) + Number(e.width || 0) / 2;
      const cy = Number(e.y) + Number(e.height || 0) / 2;
      return cx >= box[0] && cx <= box[2] && cy >= box[1] && cy <= box[3];
    };
    const reading = (p, q) => (p.y - q.y) || (p.x - q.x);
    const texts = live.filter((e) => e.type === "text" && typeof e.text === "string" && e.text.trim()
      && (memberIds.has(e.id) || (e.containerId && memberIds.has(e.containerId)) || inside(e)));
    const rank = (e) => {
      if (!e.containerId) return 1;
      return byId.get(e.containerId)?.type === "arrow" ? 2 : 0;
    };
    texts.sort((p, q) => rank(p) - rank(q) || reading(p, q));
    return { frameName, memberText: texts.map((e) => e.text) };
  } catch {
    return { frameName: "", memberText: [] };
  }
}

export function regionLabel(input) {
  try {
    const { kind, caption, drawingTitle, imageAlt, resolveBlock, frameName, memberText } = input || {};
    const own = plainCaption(caption, resolveBlock);
    if (own && own !== PLACEHOLDER_REGION) return cut(own, MAX_LABEL);
    const image = isImageKind(kind);
    if (!image) {
      if (kind === "frame" || kind === "cframe") {
        const name = collapseSeparators(stripMarkup(frameName));
        if (name) return cut(name, MAX_LABEL);
      }
      const texts = (Array.isArray(memberText) ? memberText : memberText ? [memberText] : [])
        .slice(0, MAX_MEMBER_TEXTS)
        .map((t) => collapseSeparators(stripMarkup(t)))
        .filter(Boolean);
      if (texts.length) return cut(texts.join(" · "), MAX_LABEL);
    }
    if (image) {
      const alt = collapseSeparators(stripMarkup(imageAlt));
      if (alt) return cut(alt, MAX_LABEL);
    }
    const title = collapseSeparators(stripMarkup(drawingTitle)) || (image ? "Image" : "Drawing");
    return cut(`${title} · ${KIND_WORDS[kind] || "region"}`, MAX_LABEL);
  } catch {
    return "Drawing · region";
  }
}

export function imageAltAt(blockString, index) {
  try {
    return parseImageRefs(blockString).find((r) => r.index === index)?.alt.trim() || null;
  } catch {
    return null;
  }
}

const DRAWING_RE = /\{\{\s*(?:\[\[excalidraw\]\]|excalidraw)\s*\}\}/;

// Name of the drawing an owner block holds. pageTitle is passed only when the owner sits directly on a page.
export function drawingTitleOf(ownerString, pageTitle) {
  try {
    const page = collapseSeparators(stripMarkup(pageTitle));
    if (page) return cut(page, MAX_TITLE);
    const string = String(ownerString ?? "");
    if (DRAWING_RE.test(string)) {
      const info = /Text elements in drawing:\s*([^;}]*)/.exec(string);
      const first = info ? collapseSeparators(stripMarkup(info[1])) : "";
      return first ? cut(first, MAX_TITLE) : "Drawing";
    }
    const plain = collapseSeparators(stripMarkup(string.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")));
    return plain ? cut(plain, MAX_TITLE) : "Image";
  } catch {
    return "Drawing";
  }
}
