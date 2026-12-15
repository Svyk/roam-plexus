// Pen notes and typed notes on a PDF page, read from the PDF's highlight tree. Ported from Plexus Diagram
// src/model/pdf-annotate.js (pdfAnnotationsOnPage and what it needs), keep in step. Pure: no Roam calls, no DOM.
//
// A note is a Roam PDF highlight block; its first child that carries `plexus-ink` or `plexus-note` props holds the pen
// strokes (SVG path strings in page space, 0..INK_SPACE on both axes) or the typed note (text = child string, x/y in
// page fractions). Colour comes from the highlight block's `#h/<colour>` tag.

export const ANNOT_COLORS = ["yellow", "red", "green", "blue", "purple"];
export const ANNOT_HEX = { yellow: "#e0a800", red: "#d9363e", green: "#29a35a", blue: "#2f6fde", purple: "#8a4fd6" };
export const INK_KEY = "plexus-ink";
export const NOTE_KEY = "plexus-note";
export const INK_SPACE = 1000;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function flatKeys(value, depth = 0) {
  if (Array.isArray(value)) return value.map((v) => flatKeys(v, depth + 1));
  if (!isObject(value) || depth > 12) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k.startsWith(":") ? k.slice(1) : k] = flatKeys(v, depth + 1);
  return out;
}

function propsOf(props) {
  let value = props;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return isObject(value) ? flatKeys(value) : null;
}

export function rectFractions(rect) {
  if (!isObject(rect)) return null;
  const r = flatKeys(rect);
  const w = Number(r.width);
  const h = Number(r.height);
  const vals = [r.x1, r.y1, r.x2, r.y2].map(Number);
  if (!(w > 0) || !(h > 0) || !vals.every(Number.isFinite)) return null;
  return { x1: clamp01(vals[0] / w), y1: clamp01(vals[1] / h), x2: clamp01(vals[2] / w), y2: clamp01(vals[3] / h) };
}

const PATH_RE = /^M[0-9.\s-]+(L[0-9.\s-]+)?$/;
// Only M/L commands with numbers: anything else in a stored prop is dropped.
export function safeInkPath(d) {
  return typeof d === "string" && d.length <= 60000 && PATH_RE.test(d) ? d : "";
}

function recordOf(props) {
  const flat = propsOf(props);
  const raw = flat?.["pdf-highlight"];
  return isObject(raw) ? raw : null;
}

function walk(nodes, visit, depth = 0) {
  if (!Array.isArray(nodes) || depth > 6) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    if (visit(node) === false) continue;
    walk(node.children, visit, depth + 1);
  }
}

function childMarker(node) {
  const flat = propsOf(node?.props);
  if (!flat) return null;
  if (isObject(flat[INK_KEY])) return { kind: "ink", data: flat[INK_KEY] };
  if (isObject(flat[NOTE_KEY])) return { kind: "note", data: flat[NOTE_KEY] };
  return null;
}

function colorOfString(string) {
  const m = /#h\/([A-Za-z]+)/.exec(String(string ?? ""));
  const name = m ? m[1].toLowerCase() : "";
  return ANNOT_COLORS.includes(name) ? name : "yellow";
}

// Saved pen notes and typed notes on one page of the PDF's highlight tree, as items in page fractions.
// tree: [{ uid, string, props, children: [{ uid, string, props }] }].
export function pdfAnnotationsOnPage(tree, pageNumber) {
  const want = Number(pageNumber);
  const out = [];
  if (!Number.isInteger(want) || want < 1) return out;
  walk(tree, (node) => {
    const rec = recordOf(node.props);
    if (!rec) return true;
    const pos = isObject(rec.position) ? rec.position : null;
    const rect = isObject(pos?.boundingRect) ? pos.boundingRect : null;
    if (!rect || Number(rect.pageNumber) !== want) return false;
    const box = rectFractions(rect);
    if (!box) return false;
    const color = colorOfString(node.string);
    for (const child of Array.isArray(node.children) ? node.children : []) {
      const mark = childMarker(child);
      if (!mark) continue;
      if (mark.kind === "ink") {
        const paths = (Array.isArray(mark.data.paths) ? mark.data.paths : []).map(safeInkPath).filter(Boolean);
        if (paths.length) out.push({ kind: "ink", uid: node.uid || "", childUid: child.uid || "", color, paths, box });
      } else {
        const x = finite(mark.data.x) ? clamp01(mark.data.x) : (box.x1 + box.x2) / 2;
        const y = finite(mark.data.y) ? clamp01(mark.data.y) : (box.y1 + box.y2) / 2;
        out.push({ kind: "note", uid: node.uid || "", childUid: child.uid || "", color, text: String(child.string ?? ""), x, y, box });
      }
      break;
    }
    return false;
  });
  return out;
}
