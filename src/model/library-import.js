import { cleanLibraryName, cleanShapeName } from "./library-store.js";
import { parseLibraryFile } from "./library-tools.js";
import { cleanKeywords } from "./shape-payload.js";
import { SHAPE_CATEGORIES, categoryById, categoryOf } from "./shape-taxonomy.js";

// Pure logic for importing shared Excalidraw libraries (.excalidrawlib files or URLs / addLibrary links):
// URL decoding, cleaned library names, taxonomy category guessing, shape names & keywords, and Source:: line formatting.
export const IMPORT_PREVIEW_LIMIT = 24;
export const IMPORT_KEYWORDS_MIN = 3;
export const IMPORT_KEYWORDS_MAX = 8;

const STOP_WORDS = new Set([
  "a", "an", "and", "at", "by", "for", "from", "in", "into", "of", "on", "or", "the", "to", "with", "my", "excalidraw", "excalidrawlib", "library", "lib",
]);

// Extra domain hints keyed by taxonomy id so common shared Excalidraw libraries guess accurately.
const EXTRA_HINTS = Object.freeze({
  book: ["book", "reading", "chapter", "note", "summary", "marginalia"],
  layout: ["layout", "template", "wireframe", "grid", "column", "canvas", "slide", "board", "storyboard"],
  container: ["container", "card", "box", "frame", "callout", "speech", "bubble", "badge", "ribbon", "banner", "sticky"],
  connector: ["arrow", "connector", "flow", "pointer", "curve", "branch", "cycle", "link"],
  diagram: ["diagram", "uml", "architecture", "flowchart", "system", "sequence", "state", "erd", "entity", "process", "bpmn", "c4", "mindmap", "roadmap", "funnel", "pyramid", "venn", "matrix", "timeline", "swot"],
  chart: ["chart", "graph", "plot", "bar", "pie", "gauge", "metric", "kpi", "dashboard", "table", "scale", "sparkline"],
  people: ["people", "person", "human", "user", "avatar", "character", "team", "actor", "face", "hand", "stick", "figure", "persona"],
  thinking: ["idea", "thinking", "brain", "mind", "lightbulb", "bulb", "puzzle", "concept", "strategy", "focus", "question"],
  objects: ["object", "tool", "office", "home", "desk", "furniture", "supply", "everyday", "item", "bookcase", "lamp"],
  nature: ["nature", "plant", "tree", "weather", "cloud", "sun", "building", "city", "house", "map", "travel", "vehicle", "car", "landscape"],
  tech: ["tech", "technology", "aws", "azure", "gcp", "cloud", "kubernetes", "k8s", "docker", "server", "database", "db", "network", "code", "dev", "software", "hardware", "device", "laptop", "phone", "mobile", "web", "ui", "ux", "icon", "api", "microservice", "infra", "devops", "git", "linux", "computer", "screen", "data"],
  science: ["science", "health", "bio", "biology", "chemistry", "chem", "lab", "molecule", "cell", "dna", "medical", "medicine", "body", "anatomy", "physics", "math", "flask"],
  symbols: ["symbol", "mark", "emoji", "check", "cross", "star", "number", "stamp", "badge", "sign", "alert", "warning", "decoration", "doodle"],
});

function splitWords(raw) {
  return String(raw ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function singular(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("es") && !word.endsWith("ses")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

const CATEGORY_TOKENS = Object.freeze(
  SHAPE_CATEGORIES.map((cat) => {
    const raw = [
      cat.id,
      ...splitWords(cat.name),
      ...splitWords(cat.hint),
      ...(EXTRA_HINTS[cat.id] ?? []),
    ];
    const exact = new Set();
    const stems = new Set();
    for (const w of raw) {
      if (w.length < 2 || STOP_WORDS.has(w)) continue;
      exact.add(w);
      stems.add(singular(w));
    }
    return { id: cat.id, name: cat.name, exact, stems };
  }),
);

function isHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function extractAddLibraryParam(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const sources = [];
  if (u.hash && u.hash.length > 1) sources.push(u.hash.slice(1));
  if (u.search && u.search.length > 1) sources.push(u.search.slice(1));
  for (const part of sources) {
    // Handle both `#addLibrary=...&token=...` and `#?addLibrary=...`
    const trimmed = part.startsWith("?") ? part.slice(1) : part;
    const params = new URLSearchParams(trimmed);
    const inner = params.get("addLibrary");
    if (inner && inner.trim()) return inner.trim();
  }
  return null;
}

// Decodes a direct .excalidrawlib URL or a libraries.excalidraw.com "Add to Excalidraw" link
// (`...#addLibrary=<encoded url>&token=...`). Returns { url, original, fromAddLink, suggestedName, error }.
export function decodeLibraryUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return { url: null, original: "", fromAddLink: false, suggestedName: "", error: "Paste a library URL" };
  if (!isHttpUrl(text)) {
    return { url: null, original: text, fromAddLink: false, suggestedName: "", error: "Enter a full http:// or https:// URL" };
  }
  const inner = extractAddLibraryParam(text);
  if (inner !== null) {
    let decoded = inner;
    // URLSearchParams decodes once; decode once more only if double-encoded.
    if (!isHttpUrl(decoded)) {
      try { decoded = decodeURIComponent(decoded); } catch { /* keep as-is */ }
    }
    if (!isHttpUrl(decoded)) {
      return { url: null, original: text, fromAddLink: true, suggestedName: "", error: "The addLibrary link does not contain a valid http(s) URL" };
    }
    return {
      url: decoded,
      original: text,
      fromAddLink: true,
      suggestedName: libraryNameFromSource(decoded),
      error: null,
    };
  }
  return {
    url: text,
    original: text,
    fromAddLink: false,
    suggestedName: libraryNameFromSource(text),
    error: null,
  };
}

// Turns a file name or URL into a clean default library name.
export function libraryNameFromSource(source) {
  const raw = String(source ?? "").trim();
  if (!raw) return "Imported library";
  let base = raw;
  if (isHttpUrl(raw)) {
    try {
      const u = new URL(raw);
      const segments = u.pathname.split("/").filter(Boolean);
      base = segments.length ? segments[segments.length - 1] : u.hostname;
    } catch { /* fall back */ }
  } else {
    const parts = raw.split(/[\\/]/).filter(Boolean);
    base = parts.length ? parts[parts.length - 1] : raw;
  }
  try { base = decodeURIComponent(base); } catch { /* malformed percent-encoding */ }
  base = base
    .replace(/\.(excalidrawlib|json)$/i, "")
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cleaned = cleanLibraryName(base);
  if (!cleaned) return "Imported library";
  if (cleaned === cleaned.toLowerCase()) {
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
}

// Guesses a taxonomy category id from a library name by matching words against SHAPE_CATEGORIES hints.
// Returns a category id or null when no words match.
export function guessCategoryForLibrary(libraryName) {
  const words = splitWords(libraryName);
  if (!words.length) return null;
  let bestId = null;
  let bestScore = 0;
  for (const cat of CATEGORY_TOKENS) {
    let score = 0;
    for (const w of words) {
      if (w.length < 2 || STOP_WORDS.has(w)) continue;
      const stem = singular(w);
      if (cat.exact.has(w)) score += 3;
      else if (cat.stems.has(stem)) score += 2;
      else if (w.length >= 4) {
        for (const token of cat.stems) {
          if (token.length >= 4 && (w.includes(token) || token.includes(w))) {
            score += 1;
            break;
          }
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = cat.id;
    }
  }
  return bestScore > 0 ? bestId : null;
}

// Builds 3 to 8 lowercased, deduplicated keywords from the library name and item name (padded from category/fallbacks when short).
export function buildImportKeywords(libraryName, itemName, { category = null, min = IMPORT_KEYWORDS_MIN, max = IMPORT_KEYWORDS_MAX } = {}) {
  const out = [];
  const seen = new Set();
  const pushWords = (text, { allowStop = false } = {}) => {
    for (const w of splitWords(text)) {
      if (out.length >= max) return;
      if (w.length < 2) continue;
      if (!allowStop && STOP_WORDS.has(w)) continue;
      if (seen.has(w)) continue;
      seen.add(w);
      out.push(w);
    }
  };
  pushWords(libraryName);
  pushWords(itemName);
  if (out.length < min && category) {
    const cat = categoryById(category) ?? categoryOf(category);
    if (cat) {
      pushWords(cat.name);
      pushWords(cat.hint);
    }
  }
  if (out.length < min) {
    for (const fallback of ["shape", "stencil", "drawing", "diagram", "visual"]) {
      if (out.length >= min) break;
      if (!seen.has(fallback)) {
        seen.add(fallback);
        out.push(fallback);
      }
    }
  }
  return cleanKeywords(out).map((w) => w.toLowerCase()).slice(0, max);
}

// Parses a v1 (`library`) or v2 (`libraryItems`) .excalidrawlib file and strips deleted elements; skips empty items.
export function parseImportedLibrary(text, opts = {}) {
  const parsed = parseLibraryFile(text, opts);
  if (parsed.error) return parsed;
  const items = [];
  for (const item of parsed.items) {
    const live = (item.elements ?? []).filter((el) => el && !el.isDeleted && el.type !== "image");
    if (!live.length) continue;
    items.push({ ...item, elements: live });
  }
  if (!items.length) return { items: [], error: "The library has no usable shapes" };
  return { items, error: null };
}

// Resolves shape names (`item.name` else `<Library> <n>`), category, and keywords for a list of parsed library items.
export function prepareImportedShapes(items, { libraryName = "Imported library", category = null } = {}) {
  const cleanLib = cleanLibraryName(libraryName) || "Imported library";
  const cat = category ? categoryOf(category)?.id ?? null : null;
  const out = [];
  let index = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const live = (item?.elements ?? []).filter((el) => el && !el.isDeleted && el.type !== "image");
    if (!live.length) continue;
    index += 1;
    const name = cleanShapeName(item.name, `${cleanLib} ${index}`);
    const keywords = buildImportKeywords(cleanLib, name, { category: cat });
    out.push({
      id: item.id ?? `imp-${index}`,
      name,
      category: cat,
      keywords,
      elements: live,
    });
  }
  return out;
}

// Formats the library page's first-child attribute `Source:: <url or file name>` as a plain-text Roam attribute value.
export function formatSourceLine(source) {
  const raw = String(source ?? "").trim();
  if (!raw) return null;
  const cleaned = raw
    .replace(/[\r\n]+/g, " ")
    .replace(/\[\[|\]\]|\(\(|\)\)|\{\{|\}\}|::/g, " ")
    .replace(/#[^\s]*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300)
    .trim();
  return cleaned ? `Source:: ${cleaned}` : null;
}

// Parses `Source:: <value>` -> `<value>` or null.
export function parseSourceLine(line) {
  const m = /^Source::\s*(.*)$/i.exec(String(line ?? "").trim());
  if (!m) return null;
  const val = m[1].trim();
  return val || null;
}
