// A flat, schematic drawing of a scene for the compare view. Shapes, lines and text only; no fonts, images or
// hand-drawn strokes. One pass over the elements, built as a string.
import { isMarker, isMarkerTitle } from "../model/marker-tools.js";
import { elementBounds } from "../model/scene.js";

const SVG_NS = "http://www.w3.org/2000/svg";
export const STATUS_COLORS = Object.freeze({ added: "#2f9e44", removed: "#e03131", changed: "#f08c00" });
const BOX = new Set(["rectangle", "frame", "magicframe", "embeddable", "iframe", "image"]);

const n2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isInk = (c) => !c || c === "transparent" || c === "#1e1e1e" || c === "#000000" || c === "black";
const strokeOf = (c) => (isInk(c) ? "currentColor" : esc(c));
const fillOf = (c) => (!c || c === "transparent" ? "none" : esc(c));

export function viewBoxOf(bounds, pad = 40) {
  if (!bounds) return [0, 0, 400, 300];
  const [x1, y1, x2, y2] = bounds;
  return [n2(x1 - pad), n2(y1 - pad), n2(Math.max(x2 - x1, 1) + pad * 2), n2(Math.max(y2 - y1, 1) + pad * 2)];
}

function arrowHead(el, pts) {
  if (el.type !== "arrow" || el.endArrowhead === null || pts.length < 2) return "";
  const [bx, by] = pts[pts.length - 2];
  const [tx, ty] = pts[pts.length - 1];
  const a = Math.atan2(ty - by, tx - bx);
  const len = 12;
  const p = (d) => `${n2(tx - len * Math.cos(a + d))},${n2(ty - len * Math.sin(a + d))}`;
  return `<polygon points="${n2(tx)},${n2(ty)} ${p(0.4)} ${p(-0.4)}" fill="currentColor" stroke="none"/>`;
}

// The middle point of an arrow's path in scene coordinates, or null when it has no usable points.
function arrowMidpoint(arrow) {
  const pts = (Array.isArray(arrow.points) ? arrow.points : []).filter((p) => Array.isArray(p) && p.length >= 2);
  if (pts.length < 2) return null;
  const ax = Number(arrow.x) || 0;
  const ay = Number(arrow.y) || 0;
  const m = pts.length >> 1;
  const [px, py] = pts.length % 2 ? pts[m] : [(pts[m - 1][0] + pts[m][0]) / 2, (pts[m - 1][1] + pts[m][1]) / 2];
  return [ax + px, ay + py];
}

function textNode(el, x, y, w, attrs) {
  const size = Number(el.fontSize) > 0 ? Number(el.fontSize) : 20;
  const lh = size * 1.25;
  const align = el.textAlign === "center" ? "middle" : el.textAlign === "right" ? "end" : "start";
  const ax = align === "middle" ? x + w / 2 : align === "end" ? x + w : x;
  const lines = String(el.text ?? el.originalText ?? "").split("\n");
  const spans = lines.map((line, i) => `<tspan x="${n2(ax)}" y="${n2(y + (i + 0.8) * lh)}">${esc(line)}</tspan>`).join("");
  return `<text font-size="${size}" text-anchor="${align}"${attrs}>${spans}</text>`;
}

// elements: the version to draw. status: Map id -> "added" | "removed" | "changed" | "same" (missing = same).
// Returns the inside of the svg, each shape a node tagged data-id.
export function schematicMarkup(elements, { status = new Map() } = {}) {
  const list = (Array.isArray(elements) ? elements : []).filter((e) => e && !e.isDeleted);
  const byId = new Map(list.map((e) => [e.id, e]));
  const out = [];
  for (const el of list) {
    if (isMarker(el) || isMarkerTitle(el)) continue;
    const st = status.get(el.id) ?? "same";
    const hot = STATUS_COLORS[st];
    const x = Number(el.x) || 0;
    const y = Number(el.y) || 0;
    const w = Number(el.width) || 0;
    const h = Number(el.height) || 0;
    const stroke = hot ?? strokeOf(el.strokeColor);
    const fill = hot ? hot : fillOf(el.backgroundColor);
    const fillOpacity = hot ? 0.14 : 0.18;
    const opacity = hot ? 1 : 0.55;
    const dash = st === "removed" ? ' stroke-dasharray="6 4"' : "";
    const common = `data-id="${esc(el.id)}" data-status="${st}"`;
    const rot = el.angle ? ` transform="rotate(${n2((el.angle * 180) / Math.PI)} ${n2(x + w / 2)} ${n2(y + h / 2)})"` : "";
    const paint = `stroke="${stroke}" stroke-width="${hot ? 2.5 : 1.5}" fill="${fill}" fill-opacity="${fillOpacity}" opacity="${opacity}"${dash}`;
    const type = el.type;
    if (BOX.has(type)) {
      const round = el.roundness ? ' rx="8"' : "";
      let label = "";
      if (type === "image") label = `<text font-size="14" text-anchor="middle" x="${n2(x + w / 2)}" y="${n2(y + h / 2 + 5)}" fill="currentColor" stroke="none">image</text>`;
      if ((type === "frame" || type === "magicframe") && el.name) label = `<text font-size="14" x="${n2(x)}" y="${n2(y - 6)}" fill="currentColor" stroke="none">${esc(el.name)}</text>`;
      out.push(`<g ${common}${rot}><rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}"${round} ${paint}/>${label}</g>`);
    } else if (type === "diamond") {
      out.push(`<polygon ${common}${rot} points="${n2(x + w / 2)},${n2(y)} ${n2(x + w)},${n2(y + h / 2)} ${n2(x + w / 2)},${n2(y + h)} ${n2(x)},${n2(y + h / 2)}" ${paint}/>`);
    } else if (type === "ellipse") {
      out.push(`<ellipse ${common}${rot} cx="${n2(x + w / 2)}" cy="${n2(y + h / 2)}" rx="${n2(w / 2)}" ry="${n2(h / 2)}" ${paint}/>`);
    } else if (type === "line" || type === "arrow" || type === "freedraw") {
      const pts = (Array.isArray(el.points) ? el.points : []).filter((p) => Array.isArray(p) && p.length >= 2).map(([px, py]) => [x + px, y + py]);
      if (pts.length < 2) continue;
      const path = pts.map(([px, py]) => `${n2(px)},${n2(py)}`).join(" ");
      out.push(`<g ${common}${rot}><polyline points="${path}" ${paint.replace(/fill="[^"]*" fill-opacity="[^"]*"/, 'fill="none"')}/>${arrowHead(el, pts)}</g>`);
    } else if (type === "text") {
      const box = el.containerId ? byId.get(el.containerId) : null;
      const color = hot ?? strokeOf(el.strokeColor);
      const attrs = ` ${common} fill="${color}" stroke="none" opacity="${hot ? 1 : 0.75}"`;
      const mid = box?.type === "arrow" ? arrowMidpoint(box) : null;
      if (mid) {
        const size = Number(el.fontSize) > 0 ? Number(el.fontSize) : 20;
        const lines = String(el.text ?? "").split("\n");
        const tw = Math.max(...lines.map((l) => l.length), 1) * size * 0.6;
        const th = lines.length * size * 1.25;
        const bg = `<rect class="plexus-vdiff-labelbg" data-for="${esc(el.id)}" x="${n2(mid[0] - tw / 2 - 3)}" y="${n2(mid[1] - th / 2 - 2)}" width="${n2(tw + 6)}" height="${n2(th + 4)}" rx="3" fill="#fff" stroke="none"/>`;
        out.push(bg + textNode({ ...el, textAlign: "center" }, mid[0] - tw / 2, mid[1] - th / 2, tw, attrs));
      } else if (box) {
        const [bx1, by1, bx2, by2] = elementBounds(box);
        const lines = String(el.text ?? "").split("\n").length;
        const size = Number(el.fontSize) > 0 ? Number(el.fontSize) : 20;
        out.push(textNode({ ...el, textAlign: "center" }, bx1, (by1 + by2) / 2 - (lines * size * 1.25) / 2, bx2 - bx1, attrs));
      } else {
        out.push(textNode(el, x, y, w, `${attrs}${rot}`));
      }
    }
  }
  return out.join("");
}

// A detached svg element holding the markup. setViewBox([x, y, w, h]) moves the view; setMarkup(string) redraws.
export function schematicSvg(doc, elements, { status, viewBox } = {}) {
  const svg = doc.createElementNS ? doc.createElementNS(SVG_NS, "svg") : doc.createElement("svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("class", "plexus-vdiff-svg");
  const setViewBox = (vb) => svg.setAttribute("viewBox", vb.join(" "));
  setViewBox(viewBox ?? [0, 0, 400, 300]);
  svg.innerHTML = schematicMarkup(elements, { status });
  svg.setViewBox = setViewBox;
  svg.setMarkup = (markup) => { svg.innerHTML = markup; };
  return svg;
}
