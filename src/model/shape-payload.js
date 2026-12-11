import { nonce } from "./elements.js";
import { classifyLink } from "./link-tools.js";
import { categoryOf, categoryPageTitle } from "./shape-taxonomy.js";

const SHAPE_NAME_MAX = 60;
const cleanBlockShapeName = (raw, fallback = "") => {
  const clean = String(raw ?? "")
    .replace(/\[\[|\]\]|\(\(|\)\)|#|::|\{\{|\}\}/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SHAPE_NAME_MAX)
    .trim();
  return clean || fallback;
};

// Compact Roam-native shape storage format (plexus-shape/1) and outline plan. Pure: no DOM, no Roam.
// Outline per shape under Plexus/Libraries/<Name>:
//   <Shape name>                           plain-text block, collapsed (open: false)
//     Category:: [[Shapes/<Category name>]]   (omitted when empty)
//     Keywords:: idea, insight, aha           (omitted when empty; plain text, no tag pages)
//     ```plexus-shape
//     plexus-shape/1 <base64(deflate-raw(compact JSON))>
//     ```
export const SHAPE_FENCE_LANG = "plexus-shape";
export const SHAPE_FENCE_START = "```plexus-shape";
export const PAYLOAD_VERSION = 1;
export const PAYLOAD_PREFIX = `plexus-shape/${PAYLOAD_VERSION} `;

const SAFE_LINK = new Set(["page", "block", "url"]);
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const r1 = (n) => Math.round(n * 10) / 10;

// Excalidraw 0.18 element defaults dropped during compaction and restored on read.
const COMMON_DEFAULTS = Object.freeze({
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  frameId: null,
  roundness: null,
  locked: false,
  index: null,
  isDeleted: false,
  boundElements: null,
  link: null,
});

const LINEAR_DEFAULTS = Object.freeze({
  lastCommittedPoint: null,
  startBinding: null,
  endBinding: null,
  startArrowhead: null,
  elbowed: false,
});

const FREEDRAW_DEFAULTS = Object.freeze({
  simulatePressure: true,
  lastCommittedPoint: null,
});

const TEXT_DEFAULTS = Object.freeze({
  fontSize: 20,
  fontFamily: 5,
  textAlign: "left",
  verticalAlign: "top",
  containerId: null,
  autoResize: true,
  lineHeight: 1.25,
});

const ALWAYS_DROP = new Set(["version", "versionNonce", "updated"]);

function sameValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === 0 && b.length === 0;
  return false;
}

function defaultsForType(type) {
  if (type === "line") return { ...COMMON_DEFAULTS, ...LINEAR_DEFAULTS, endArrowhead: null };
  if (type === "arrow") return { ...COMMON_DEFAULTS, ...LINEAR_DEFAULTS, endArrowhead: "arrow" };
  if (type === "freedraw") return { ...COMMON_DEFAULTS, ...FREEDRAW_DEFAULTS };
  if (type === "text") return { ...COMMON_DEFAULTS, ...TEXT_DEFAULTS };
  return COMMON_DEFAULTS;
}

function roundPoints(points) {
  if (!Array.isArray(points)) return points;
  return points.map((pt) => {
    if (!Array.isArray(pt)) return pt;
    const out = [finite(pt[0]) ? r1(pt[0]) : 0, finite(pt[1]) ? r1(pt[1]) : 0];
    if (pt.length > 2 && finite(pt[2])) out.push(r1(pt[2]));
    return out;
  });
}

// Compacts one Excalidraw element for storage: rounds coordinates/sizes to 1 decimal and drops defaults & volatile fields.
export function compactElement(el) {
  if (!el || typeof el !== "object" || typeof el.type !== "string") return null;
  const defs = defaultsForType(el.type);
  const out = {};
  for (const key of Object.keys(el)) {
    if (key === "__proto__" || ALWAYS_DROP.has(key)) continue;
    let val = el[key];
    if (val === undefined) continue;
    if (key === "x" || key === "y" || key === "width" || key === "height") {
      val = finite(val) ? r1(val) : 0;
    } else if (key === "points") {
      val = roundPoints(val);
    } else if (key === "pressures" && Array.isArray(val)) {
      if (val.length === 0) continue;
      val = val.map((p) => (finite(p) ? r1(p) : p));
    } else if (key === "groupIds" && Array.isArray(val) && val.length === 0) {
      continue;
    } else if (key === "originalText" && el.type === "text" && val === el.text) {
      continue;
    }
    if (key in defs && sameValue(val, defs[key])) continue;
    out[key] = val;
  }
  return out;
}

export function compactElements(elements) {
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted) continue;
    const c = compactElement(el);
    if (c) out.push(c);
  }
  return out;
}

// Restores one compacted element back to a complete Excalidraw 0.18 element ready for Excalidraw's restoreElements.
export function restoreElement(raw, { now = Date.now(), seedFn = nonce } = {}) {
  if (!raw || typeof raw !== "object" || typeof raw.type !== "string") return null;
  const defs = defaultsForType(raw.type);
  const el = { ...defs };
  el.groupIds = [];
  if (raw.type === "freedraw") el.pressures = [];
  if (raw.type === "line" || raw.type === "arrow") el.points = [[0, 0], [0, 0]];
  if (raw.type === "text") { el.text = ""; el.originalText = ""; }

  for (const key of Object.keys(raw)) {
    if (key === "__proto__") continue;
    el[key] = raw[key];
  }
  el.x = finite(el.x) ? el.x : 0;
  el.y = finite(el.y) ? el.y : 0;
  el.width = finite(el.width) ? el.width : 0;
  el.height = finite(el.height) ? el.height : 0;
  if (!Array.isArray(el.groupIds)) el.groupIds = [];
  if (el.type === "freedraw" && !Array.isArray(el.pressures)) el.pressures = [];
  if (el.type === "text" && raw.originalText === undefined) el.originalText = el.text ?? "";
  if (!finite(el.seed)) el.seed = seedFn();
  el.version = finite(raw.version) ? raw.version : 1;
  el.versionNonce = finite(raw.versionNonce) ? raw.versionNonce : nonce();
  el.updated = finite(raw.updated) ? raw.updated : now;
  el.isDeleted = raw.isDeleted === true;
  if (el.boundElements === undefined) el.boundElements = null;
  if (el.link === undefined) el.link = null;
  if (el.link != null && !SAFE_LINK.has(classifyLink(el.link)?.kind)) el.link = null;
  return el;
}

export function restoreElements(rawList, opts = {}) {
  const out = [];
  for (const raw of Array.isArray(rawList) ? rawList : []) {
    const el = restoreElement(raw, opts);
    if (el) out.push(el);
  }
  return out;
}

// ---- deflate-raw + base64 helpers (browser and Node 20+)

function bytesToBase64(bytes) {
  if (typeof Buffer === "function" && typeof globalThis.btoa !== "function") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  const CHUNK = 0x8000;
  let bin = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const clean = String(b64 ?? "").replace(/\s+/g, "");
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer === "function" && typeof globalThis.atob !== "function") {
    const buf = Buffer.from(clean, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function runStream(bytes, stream) {
  const writer = stream.writable.getWriter();
  const writeDone = writer.write(bytes).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writeDone;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function deflateRaw(text) {
  const bytes = new TextEncoder().encode(text);
  return runStream(bytes, new CompressionStream("deflate-raw"));
}

async function inflateRaw(bytes) {
  const raw = await runStream(bytes, new DecompressionStream("deflate-raw"));
  return new TextDecoder().decode(raw);
}

// Encodes elements to `plexus-shape/1 <base64(deflate-raw(compact JSON))>`.
export async function encodeShapePayload(elements) {
  const compact = compactElements(elements);
  const json = JSON.stringify({ v: PAYLOAD_VERSION, elements: compact });
  const compressed = await deflateRaw(json);
  return `${PAYLOAD_PREFIX}${bytesToBase64(compressed)}`;
}

// Wraps a payload in a Roam code fence for the shape data block.
export function formatShapeCodeBlock(payload) {
  return `\`\`\`${SHAPE_FENCE_LANG}\n${String(payload ?? "").trim()}\n\`\`\``;
}

export function isShapeCodeBlock(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed.startsWith("```")) return false;
  return extractShapePayload(trimmed) !== null;
}

// Extracts the payload text from any fenced code block (```<lang>\n...\n```) whose first content line starts with
// `plexus-shape/` (or plain JSON inside a ```plexus-shape fence), or returns a bare payload string as-is.
export function extractShapePayload(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("```")) {
    const m = /^```([^\r\n]*)\r?\n([\s\S]*?)\r?\n?```$/.exec(trimmed);
    if (!m) return null;
    const lang = m[1].trim();
    const body = m[2].trim();
    if (!body) return null;
    const firstLine = body.split(/\r?\n/, 1)[0].trim();
    if (firstLine.startsWith("plexus-shape/")) return body;
    if (lang === SHAPE_FENCE_LANG && firstLine.startsWith("{")) return body;
    return null;
  }
  if (trimmed.startsWith("plexus-shape/") || trimmed.startsWith("{")) return trimmed;
  return null;
}

function parseDecodedObject(jsonText, opts) {
  let data;
  try { data = JSON.parse(jsonText); } catch (error) { throw new Error(`Invalid shape JSON: ${error.message}`); }
  if (!data || typeof data !== "object" || !Array.isArray(data.elements)) {
    throw new Error("Invalid shape payload: missing elements array");
  }
  const v = data.v === undefined ? 1 : Number(data.v);
  if (v !== PAYLOAD_VERSION) {
    throw new Error(`Unsupported shape JSON version: ${data.v}`);
  }
  return { v, elements: restoreElements(data.elements, opts) };
}

// Synchronous decoder for plain JSON payloads (starts with `{`). Returns null for compressed payloads.
export function decodePlainShapePayload(input, opts = {}) {
  const payload = extractShapePayload(input);
  if (!payload || !payload.startsWith("{")) return null;
  return parseDecodedObject(payload, opts);
}

// Decodes a plexus-shape code block or bare payload (compressed `plexus-shape/1 ...` or plain `{...}` JSON).
export async function decodeShapePayload(input, opts = {}) {
  const payload = extractShapePayload(input);
  if (!payload) throw new Error("Invalid plexus-shape payload");
  if (payload.startsWith("{")) return parseDecodedObject(payload, opts);
  const header = /^plexus-shape\/([^\s]+)(?:\s+([\s\S]+))?$/.exec(payload);
  if (!header) throw new Error("Invalid plexus-shape header");
  const ver = header[1];
  if (ver !== String(PAYLOAD_VERSION)) {
    throw new Error(`Unsupported plexus-shape version: ${ver}`);
  }
  const b64 = (header[2] ?? "").trim();
  if (!b64) throw new Error("Empty plexus-shape payload");
  let bytes;
  try { bytes = base64ToBytes(b64); } catch (error) { throw new Error(`Invalid base64 in plexus-shape payload: ${error.message}`); }
  let jsonText;
  try { jsonText = await inflateRaw(bytes); } catch (error) { throw new Error(`Could not decompress plexus-shape payload: ${error.message}`); }
  return parseDecodedObject(jsonText, opts);
}

// ---- Roam attribute lines (Category:: and Keywords::)

export function cleanKeywords(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const clean = String(entry ?? "")
      .replace(/\[\[|\]\]|\(\(|\)\)|#|::|\{\{|\}\}|[\r\n]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

// `Category:: [[Shapes/<Category name>]]`, or null when there is no valid category.
export function formatCategoryLine(category) {
  if (!category) return null;
  const cat = categoryOf(category);
  if (!cat) return null;
  return `Category:: [[${categoryPageTitle(cat.id)}]]`;
}

// `Keywords:: idea, insight, aha` (plain text tail, no tag pages), or null when empty.
export function formatKeywordsLine(keywords) {
  const list = cleanKeywords(keywords);
  return list.length ? `Keywords:: ${list.join(", ")}` : null;
}

// Parses `Category:: [[Shapes/Arrows]]` -> category id (`"connector"`), or null.
export function parseCategoryLine(line) {
  const m = /^Category::\s*(.*)$/i.exec(String(line ?? "").trim());
  if (!m) return null;
  const cat = categoryOf(m[1].trim());
  return cat ? cat.id : null;
}

// Parses `Keywords:: idea, insight, aha` -> `["idea", "insight", "aha"]`.
export function parseKeywordsLine(line) {
  const m = /^Keywords::\s*(.*)$/i.exec(String(line ?? "").trim());
  if (!m) return [];
  return cleanKeywords(m[1]);
}

// Pure write plan for one shape in the new format:
//   shape block (plain text, open: false)
//     Category:: [[Shapes/<name>]]   (only when category is valid)
//     Keywords:: a, b, c             (only when keywords are non-empty)
//     ```plexus-shape\n<payload>\n```
export function planShapeBlocks({ name, fallbackName = "Shape 1", category = null, keywords = [], payload, blockUid = null, newUid } = {}) {
  const gen = typeof newUid === "function" ? newUid : () => `plx${Math.random().toString(36).slice(2, 11)}`;
  const uid = blockUid || String(gen());
  const shapeName = cleanBlockShapeName(name, fallbackName);
  const children = [];
  const catLine = formatCategoryLine(category);
  if (catLine) children.push({ uid: String(gen()), string: catLine, role: "category" });
  const kwLine = formatKeywordsLine(keywords);
  if (kwLine) children.push({ uid: String(gen()), string: kwLine, role: "keywords" });
  const dataUid = String(gen());
  children.push({ uid: dataUid, string: formatShapeCodeBlock(payload), role: "data" });
  return {
    block: { uid, string: shapeName, open: false },
    children,
    dataUid,
  };
}

// Outliner-shaped markdown for one shape, suitable for roamAlphaAPI.data.block.fromMarkdown.
export function formatShapeMarkdown({ name, fallbackName = "Shape 1", category = null, keywords = [], payload } = {}) {
  const shapeName = String(name ?? "").replace(/[\r\n]+/g, " ").trim() || fallbackName;
  const lines = [`- ${shapeName}`];
  const catLine = formatCategoryLine(category);
  if (catLine) lines.push(`  - ${catLine}`);
  const kwLine = formatKeywordsLine(keywords);
  if (kwLine) lines.push(`  - ${kwLine}`);
  const cleanPayload = String(payload ?? "").trim();
  lines.push(`  - \`\`\`${SHAPE_FENCE_LANG}`);
  lines.push(`    ${cleanPayload}`);
  lines.push("    ```");
  return lines.join("\n");
}

// Outliner-shaped markdown for a chunk of shapes, joined with newlines.
export function formatShapesMarkdown(shapes) {
  return (Array.isArray(shapes) ? shapes : [])
    .map((s, i) => formatShapeMarkdown({ ...s, fallbackName: s?.fallbackName ?? `Shape ${i + 1}` }))
    .join("\n");
}
