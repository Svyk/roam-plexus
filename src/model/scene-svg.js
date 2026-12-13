// Full-fidelity vector SVG of an Excalidraw scene, built from the element JSON alone (no DOM, no rough.js, no Excalidraw
// export), so a closed drawing or region can be drawn without opening an editor. Pure string building and deterministic:
// the same input gives the same bytes. Clean-room: hand-written geometry, no code taken from Excalidraw or perfect-freehand.
// renderSceneSvg(elements, appState, opts) -> { ok, svg, width, height, bbox } or { ok: false, code, error }.
import { elementBounds, exportBounds, FRAME_LABEL_HEIGHT, liveElements } from "./scene.js";
import { withoutMarkerIds } from "./marker-tools.js";
import { absPoints } from "./elements.js";

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d = 0) => (finite(Number(v)) && v !== null && v !== "" ? Number(v) : d);
const n2 = (v) => String(Math.round(v * 100) / 100);
const slug = (s) => String(s ?? "").replace(/[^A-Za-z0-9_-]/g, "_");

const FONT_FAMILIES = Object.freeze({
  1: "Virgil, 'Segoe Print', cursive, sans-serif",
  2: "Helvetica, Arial, sans-serif",
  3: "Cascadia, 'SFMono-Regular', Menlo, monospace",
  4: "system-ui, sans-serif",
  5: "Excalifont, 'Segoe Print', cursive, sans-serif",
  6: "Nunito, system-ui, sans-serif",
  7: "'Lilita One', system-ui, sans-serif",
  8: "'Comic Shanns', cursive, sans-serif",
});

const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const esc = (s) => String(s ?? "").replace(XML_INVALID, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function ptExtents(pts) {
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  return { minX, maxX, minY, maxY };
}

function attrs(map) {
  let out = "";
  for (const [k, v] of Object.entries(map)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    out += ` ${k}="${esc(typeof v === "number" ? n2(v) : v)}"`;
  }
  return out;
}

// ---- colour ----

function parseColor(c) {
  if (typeof c !== "string") return null;
  const s = c.trim().toLowerCase();
  if (s === "black") return [0, 0, 0];
  if (s === "white") return [255, 255, 255];
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((ch) => ch + ch).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s);
  return m ? [Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])] : null;
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex([h, s, l]) {
  const f = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let r; let g; let b;
  if (s === 0) { r = g = b = l; } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = f(p, q, h + 1 / 3); g = f(p, q, h); b = f(p, q, h - 1 / 3);
  }
  return `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
}

// Dark export: lightness flipped, hue and saturation kept, kept off pure black and white like Excalidraw's dark mode.
export function invertColor(c) {
  const rgb = parseColor(c);
  if (!rgb) return c;
  const [h, s, l] = rgbToHsl(rgb);
  return hslToHex([h, s, Math.min(0.89, Math.max(0.07, 1 - l))]);
}

// ---- geometry ----

const rotAttr = (angle, cx, cy) => (angle ? `rotate(${n2((angle * 180) / Math.PI)} ${n2(cx)} ${n2(cy)})` : "");

function dashFor(style, sw) {
  if (style === "dashed") return `${n2(Math.max(sw * 4, 6))} ${n2(Math.max(sw * 3, 5))}`;
  if (style === "dotted") return `${n2(Math.max(sw, 1.5))} ${n2(sw * 2.5 + 2)}`;
  return "";
}

function cornerRadius(el) {
  const r = el.roundness;
  if (!r) return 0;
  const m = Math.min(Math.abs(num(el.width)), Math.abs(num(el.height)));
  if (m <= 0) return 0;
  return r.type === 3 ? Math.min(32, 0.25 * m) : 0.25 * m;
}

const lineD = (pts, close) => pts.map((p, i) => `${i ? "L" : "M"}${n2(p[0])} ${n2(p[1])}`).join(" ") + (close ? " Z" : "");

function roundedPolyD(vs, rr) {
  const n = vs.length;
  const cuts = vs.map((v, i) => {
    const prev = vs[(i + n - 1) % n];
    const next = vs[(i + 1) % n];
    const d1 = Math.hypot(prev[0] - v[0], prev[1] - v[1]) || 1;
    const d2 = Math.hypot(next[0] - v[0], next[1] - v[1]) || 1;
    const r = Math.min(rr, d1 / 2, d2 / 2);
    return [[v[0] + ((prev[0] - v[0]) * r) / d1, v[1] + ((prev[1] - v[1]) * r) / d1], [v[0] + ((next[0] - v[0]) * r) / d2, v[1] + ((next[1] - v[1]) * r) / d2]];
  });
  return `${cuts.map(([a, b], i) => `${i ? "L" : "M"}${n2(a[0])} ${n2(a[1])} Q${n2(vs[i][0])} ${n2(vs[i][1])} ${n2(b[0])} ${n2(b[1])}`).join(" ")} Z`;
}

// Catmull-Rom through the points as cubic segments [p0, c1, c2, p3]; 3 points pass through the middle one.
function curveSegments(pts) {
  const segs = [];
  const q = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i + 2 < q.length; i += 1) {
    const [a, b, c, d] = [q[i - 1], q[i], q[i + 1], q[i + 2]];
    segs.push([b, [b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6], [c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6], c]);
  }
  return segs;
}

const curveD = (segs, close) => `M${n2(segs[0][0][0])} ${n2(segs[0][0][1])} ${segs.map(([, c1, c2, p]) => `C${n2(c1[0])} ${n2(c1[1])} ${n2(c2[0])} ${n2(c2[1])} ${n2(p[0])} ${n2(p[1])}`).join(" ")}${close ? " Z" : ""}`;

// ---- arrowheads ----

const HEADS = new Set(["arrow", "bar", "dot", "circle", "circle_outline", "triangle", "triangle_outline", "diamond", "diamond_outline", "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many"]);

function arrowhead(type, from, tip, size, style, hole) {
  if (!HEADS.has(type)) return "";
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return "";
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const at = (back, side) => [tip[0] - ux * back + px * side, tip[1] - uy * back + py * side];
  const pt = (p) => `${n2(p[0])} ${n2(p[1])}`;
  const s = size;
  const common = { stroke: style.stroke, "stroke-width": style.sw, "stroke-linecap": "round", "stroke-linejoin": "round" };
  const poly = (ps, fill) => `<polygon${attrs({ points: ps.map((p) => `${n2(p[0])},${n2(p[1])}`).join(" "), fill, ...common })}/>`;
  const path = (d) => `<path${attrs({ d, fill: "none", ...common })}/>`;
  const bar = (back, half) => `M${pt(at(back, half))} L${pt(at(back, -half))}`;
  const foot = (back) => `M${pt(at(back, 0))} L${pt(at(0, s * 0.5))} M${pt(at(back, 0))} L${pt(tip)} M${pt(at(back, 0))} L${pt(at(0, -s * 0.5))}`;
  switch (type) {
    case "arrow": return path(`M${pt(at(s, s * 0.5))} L${pt(tip)} L${pt(at(s, -s * 0.5))}`);
    case "bar": return path(bar(0, s * 0.5));
    case "dot":
    case "circle":
    case "circle_outline": {
      const c = at(s * 0.45, 0);
      return `<circle${attrs({ cx: c[0], cy: c[1], r: s * 0.45, fill: type === "circle_outline" ? hole : style.stroke, ...common })}/>`;
    }
    case "triangle": return poly([tip, at(s, s * 0.45), at(s, -s * 0.45)], style.stroke);
    case "triangle_outline": return poly([tip, at(s, s * 0.45), at(s, -s * 0.45)], hole);
    case "diamond": return poly([tip, at(s * 0.5, s * 0.4), at(s, 0), at(s * 0.5, -s * 0.4)], style.stroke);
    case "diamond_outline": return poly([tip, at(s * 0.5, s * 0.4), at(s, 0), at(s * 0.5, -s * 0.4)], hole);
    case "crowfoot_one": return path(`${bar(s * 0.25, s * 0.5)} ${bar(s * 0.6, s * 0.5)}`);
    case "crowfoot_many": return path(foot(s));
    default: return path(`${foot(s)} ${bar(s * 1.25, s * 0.5)}`);
  }
}

// ---- freedraw ----

function freedrawOutline(el, pts) {
  const sw = Math.max(0.5, num(el.strokeWidth, 2));
  const given = Array.isArray(el.pressures) && el.pressures.length >= pts.length && el.simulatePressure !== true;
  const half = [];
  let pressure = 0.5;
  for (let i = 0; i < pts.length; i += 1) {
    if (given) pressure = Math.min(1, Math.max(0, num(el.pressures[i], 0.5)));
    else {
      const d = i ? Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) : 0;
      pressure += (Math.min(1, Math.max(0.1, 1 - d / (sw * 8))) - pressure) * 0.3;
    }
    half.push(sw * (0.6 + 0.8 * pressure));
  }
  const dirs = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  });
  const left = pts.map((p, i) => [p[0] - dirs[i][1] * half[i], p[1] + dirs[i][0] * half[i]]);
  const right = pts.map((p, i) => [p[0] + dirs[i][1] * half[i], p[1] - dirs[i][0] * half[i]]);
  const last = pts.length - 1;
  const cap = (c, u, h, sign) => [Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4].map((a) => [c[0] + sign * h * (-u[1] * Math.cos(a) + u[0] * Math.sin(a)), c[1] + sign * h * (u[0] * Math.cos(a) + u[1] * Math.sin(a))]);
  const ring = [...left, ...cap(pts[last], dirs[last], half[last], 1), ...right.reverse(), ...cap(pts[0], dirs[0], half[0], -1)];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(ring[0], ring[1]);
  let d = `M${n2(m0[0])} ${n2(m0[1])}`;
  for (let i = 1; i <= ring.length; i += 1) {
    const p = ring[i % ring.length];
    const m = mid(p, ring[(i + 1) % ring.length]);
    d += ` Q${n2(p[0])} ${n2(p[1])} ${n2(m[0])} ${n2(m[1])}`;
  }
  return `${d} Z`;
}

// ---- scene ----

const isFrame = (el) => el.type === "frame" || el.type === "magicframe";
const shortText = (s, max = 40) => (String(s).length > max ? `${String(s).slice(0, max - 1)}...` : String(s));

export function renderSceneSvg(elements, appState = {}, opts = {}) {
  const state = appState && typeof appState === "object" ? appState : {};
  const all = liveElements(elements);
  const visible = new Set(withoutMarkerIds(all, all.map((el) => el.id)));
  const pool = all.filter((el) => visible.has(el.id));
  const dark = opts.theme === "dark";
  const col = (c) => (typeof c === "string" && c && c !== "transparent" ? (dark ? invertColor(c) : c) : "none");
  const sceneBg = dark ? "#121212" : (typeof state.viewBackgroundColor === "string" && state.viewBackgroundColor !== "transparent" ? state.viewBackgroundColor : "#ffffff");
  let bg = null;
  if (typeof opts.background === "string") bg = opts.background;
  else if (opts.background !== false) bg = sceneBg;
  const hole = bg && bg !== "transparent" ? bg : sceneBg;
  const showNames = state.frameRendering?.name !== false;
  const clipFrames = state.frameRendering?.clip !== false;
  const nothing = { ok: false, code: "NOT_FOUND", error: "Nothing to draw" };

  let picked = pool;
  let view = null;
  let clip = null;
  const pad = finite(opts.padding) ? opts.padding : 10;
  const margin = finite(opts.margin) ? opts.margin : 0;
  const grow = (b, g) => [b[0] - g, b[1] - g, b[2] + g, b[3] + g];
  let skipFrameId = null;

  if (Array.isArray(opts.poly) && opts.poly.length >= 3) {
    const poly = opts.poly.filter((p) => Array.isArray(p) && finite(p[0]) && finite(p[1]));
    if (poly.length < 3) return nothing;
    const ext = ptExtents(poly);
    view = grow([ext.minX, ext.minY, ext.maxX, ext.maxY], pad);
    clip = { id: "clip-poly", shape: `<polygon points="${poly.map((p) => `${n2(p[0])},${n2(p[1])}`).join(" ")}"/>` };
  } else if (opts.frame !== undefined && opts.frame !== null) {
    const frame = pool.find((el) => el.id === opts.frame && isFrame(el));
    if (!frame) return nothing;
    const fx = num(frame.x); const fy = num(frame.y); const fw = num(frame.width); const fh = num(frame.height);
    const fr = [fx, fy, fx + fw, fy + fh];
    if (opts.clipFrame) {
      view = grow(fr, margin);
      clip = { id: "clip-view", shape: `<rect${attrs({ x: fr[0], y: fr[1], width: fr[2] - fr[0], height: fr[3] - fr[1] })}/>` };
      skipFrameId = frame.id;
    } else {
      view = grow(fr, margin);
      if (showNames) view[1] -= FRAME_LABEL_HEIGHT;
    }
  } else if (opts.rect && finite(opts.rect.x) && finite(opts.rect.y) && finite(opts.rect.width) && finite(opts.rect.height)) {
    view = grow([opts.rect.x, opts.rect.y, opts.rect.x + opts.rect.width, opts.rect.y + opts.rect.height], margin);
  } else {
    if (Array.isArray(opts.ids)) {
      const want = new Set(opts.ids.filter((id) => visible.has(id)));
      for (const el of pool) if (el.frameId && want.has(el.frameId) && !isFrame(el)) want.add(el.id);
      for (const el of pool) if (el.containerId && want.has(el.containerId)) want.add(el.id);
      picked = pool.filter((el) => want.has(el.id));
    }
    const b = exportBounds(picked, state);
    if (!b) return nothing;
    view = grow(b, pad);
  }
  if (!clip && !picked.length) return nothing;

  let culled = picked;
  if (clip || opts.rect || opts.frame !== undefined) {
    const slack = 8;
    culled = picked.filter((el) => {
      const b = elementBounds(el);
      const top = isFrame(el) && showNames ? b[1] - FRAME_LABEL_HEIGHT : b[1];
      return b[2] + slack >= view[0] && b[0] - slack <= view[2] && b[3] + slack >= view[1] && top - slack <= view[3];
    });
    if (!culled.length) return nothing;
  }

  const vw = Math.max(1, view[2] - view[0]);
  const vh = Math.max(1, view[3] - view[1]);
  const defs = new Map();
  const byId = new Map(all.map((el) => [el.id, el]));
  const frameIds = new Set(culled.filter(isFrame).map((el) => el.id));
  const files = opts.files && typeof opts.files === "object" ? opts.files : {};

  function fillOf(el) {
    const c = el.backgroundColor;
    if (typeof c !== "string" || !c || c === "transparent") return "none";
    const color = col(c);
    const style = el.fillStyle;
    if (style !== "hachure" && style !== "cross-hatch" && style !== "zigzag" && style !== "zigzag-line") return color;
    const cross = style === "cross-hatch";
    const id = `${cross ? "cross" : "hatch"}-${slug(color)}`;
    if (!defs.has(id)) {
      const line = (x1, y1, x2, y2) => `<line${attrs({ x1, y1, x2, y2, stroke: color, "stroke-width": 1.5 })}/>`;
      defs.set(id, `<pattern${attrs({ id, patternUnits: "userSpaceOnUse", width: 8, height: 8, patternTransform: "rotate(-45)" })}>${line(0, 0, 0, 8)}${cross ? line(0, 0, 8, 0) : ""}</pattern>`);
    }
    return `url(#${id})`;
  }

  const lineStyle = (el) => {
    const sw = Math.max(0.5, num(el.strokeWidth, 2));
    return { sw, stroke: col(el.strokeColor), dash: dashFor(el.strokeStyle, sw) };
  };

  function placeholder(el, label) {
    const w = Math.max(num(el.width), 1);
    const h = Math.max(num(el.height), 1);
    return `<rect${attrs({ x: el.x, y: el.y, width: w, height: h, fill: col("#f1f3f5"), stroke: col("#adb5bd"), "stroke-width": 1, "stroke-dasharray": "4 3" })}/>`
      + `<text${attrs({ x: el.x + w / 2, y: el.y + h / 2, fill: col("#495057"), "font-size": 14, "font-family": FONT_FAMILIES[2], "text-anchor": "middle", "dominant-baseline": "central" })}>${esc(shortText(label))}</text>`;
  }

  function draw(el) {
    const x = num(el.x);
    const y = num(el.y);
    const w = num(el.width);
    const h = num(el.height);
    const { sw, stroke, dash } = lineStyle(el);
    const base = { fill: fillOf(el), stroke, "stroke-width": sw, "stroke-linejoin": "round", "stroke-dasharray": dash };
    let transform = "";
    let body = "";
    const angle = num(el.angle);
    const box = () => { transform = rotAttr(angle, x + w / 2, y + h / 2); };

    switch (el.type) {
      case "rectangle": {
        box();
        const rx = cornerRadius(el);
        body = `<rect${attrs({ x, y, width: Math.abs(w), height: Math.abs(h), rx: rx || "", ry: rx || "", ...base })}/>`;
        break;
      }
      case "diamond": {
        box();
        const vs = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
        body = el.roundness
          ? `<path${attrs({ d: roundedPolyD(vs, Math.min(32, 0.25 * Math.min(Math.abs(w), Math.abs(h)))), ...base })}/>`
          : `<polygon${attrs({ points: vs.map((p) => `${n2(p[0])},${n2(p[1])}`).join(" "), ...base })}/>`;
        break;
      }
      case "ellipse":
        box();
        body = `<ellipse${attrs({ cx: x + w / 2, cy: y + h / 2, rx: Math.abs(w) / 2, ry: Math.abs(h) / 2, ...base })}/>`;
        break;
      case "line":
      case "arrow": {
        const pts = absPoints(el).filter((p) => finite(p[0]) && finite(p[1]));
        if (pts.length < 2) return "";
        const ext = ptExtents(pts);
        transform = rotAttr(angle, (ext.minX + ext.maxX) / 2, (ext.minY + ext.maxY) / 2);
        const first = pts[0];
        const last = pts[pts.length - 1];
        const closed = el.type === "line" && pts.length >= 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1;
        const curved = el.roundness != null && el.elbowed !== true && pts.length >= 3;
        const segs = curved ? curveSegments(pts) : null;
        const d = curved ? curveD(segs, closed) : lineD(pts, closed);
        body = `<path${attrs({ d, ...base, fill: closed ? base.fill : "none", "stroke-linecap": "round" })}/>`;
        if (el.type === "arrow") {
          const n = pts.length;
          const style = { stroke, sw };
          const sizeFor = (a, b) => Math.max(3, Math.min(10 + 2 * sw, Math.hypot(a[0] - b[0], a[1] - b[1]) / 3));
          if (el.endArrowhead) {
            const from = segs && Math.hypot(segs.at(-1)[2][0] - last[0], segs.at(-1)[2][1] - last[1]) > 1e-6 ? segs.at(-1)[2] : pts[n - 2];
            body += arrowhead(el.endArrowhead, from, last, sizeFor(pts[n - 2], last), style, hole);
          }
          if (el.startArrowhead) {
            const from = segs && Math.hypot(segs[0][1][0] - first[0], segs[0][1][1] - first[1]) > 1e-6 ? segs[0][1] : pts[1];
            body += arrowhead(el.startArrowhead, from, first, sizeFor(pts[1], first), style, hole);
          }
        }
        break;
      }
      case "freedraw": {
        const pts = absPoints(el).filter((p) => finite(p[0]) && finite(p[1]));
        if (!pts.length) return "";
        const fill = stroke === "none" ? col("#1e1e1e") : stroke;
        const ext = ptExtents(pts);
        transform = rotAttr(angle, (ext.minX + ext.maxX) / 2, (ext.minY + ext.maxY) / 2);
        const spread = Math.max(ext.maxX - ext.minX, ext.maxY - ext.minY);
        body = pts.length === 1 || spread < 0.01
          ? `<circle${attrs({ cx: pts[0][0], cy: pts[0][1], r: sw * 0.8, fill })}/>`
          : `<path${attrs({ d: freedrawOutline(el, pts), fill })}/>`;
        break;
      }
      case "text": {
        const raw = String(el.text ?? "");
        if (!raw.trim()) return "";
        box();
        const fs = Math.max(1, num(el.fontSize, 20));
        const step = fs * num(el.lineHeight, 1.25);
        const lines = raw.split("\n");
        const anchor = el.textAlign === "center" ? "middle" : el.textAlign === "right" ? "end" : "start";
        const tx = el.textAlign === "center" ? x + w / 2 : el.textAlign === "right" ? x + w : x;
        const total = lines.length * step;
        const top = el.verticalAlign === "middle" ? y + (h - total) / 2 : el.verticalAlign === "bottom" ? y + h - total : y;
        const spans = lines.map((line, i) => `<tspan${attrs({ x: tx, y: top + (i + 0.5) * step })}>${esc(line)}</tspan>`).join("");
        const color = stroke === "none" ? col("#1e1e1e") : stroke;
        const container = el.containerId ? byId.get(el.containerId) : null;
        const label = container?.type === "arrow" ? `<rect${attrs({ x, y, width: Math.abs(w), height: Math.abs(h), fill: hole })}/>` : "";
        body = `${label}<text${attrs({ fill: color, "font-size": fs, "font-family": FONT_FAMILIES[el.fontFamily] ?? FONT_FAMILIES[5], "text-anchor": anchor, "dominant-baseline": "central", "xml:space": "preserve" })}>${spans}</text>`;
        break;
      }
      case "frame":
      case "magicframe": {
        if (el.id === skipFrameId) return "";
        body = `<rect${attrs({ x, y, width: Math.abs(w), height: Math.abs(h), rx: 8, ry: 8, fill: "none", stroke: col("#bbbbbb"), "stroke-width": 1 })}/>`;
        if (showNames) body += `<text${attrs({ x, y: y - 6, fill: col("#999999"), "font-size": 14, "font-family": FONT_FAMILIES[2] })}>${esc(el.name || "Frame")}</text>`;
        break;
      }
      case "image": {
        box();
        const file = el.fileId ? files[el.fileId] : null;
        const url = file?.dataURL;
        if (typeof url === "string" && /^data:image\//i.test(url)) {
          const [sx, sy] = Array.isArray(el.scale) ? el.scale : [1, 1];
          const flip = sx === -1 || sy === -1 ? ` translate(${n2(x + w / 2)} ${n2(y + h / 2)}) scale(${sx === -1 ? -1 : 1} ${sy === -1 ? -1 : 1}) translate(${n2(-x - w / 2)} ${n2(-y - h / 2)})` : "";
          transform = `${transform}${flip}`.trim();
          body = `<image${attrs({ x, y, width: Math.abs(w), height: Math.abs(h), href: url, "xlink:href": url, preserveAspectRatio: "none" })}/>`;
        } else {
          body = placeholder(el, el.customData?.fileName || el.link || "image");
        }
        break;
      }
      case "embeddable":
      case "iframe":
        box();
        body = placeholder(el, el.link || el.customData?.url || el.type);
        break;
      default:
        return "";
    }
    if (!body) return "";
    const opacity = num(el.opacity, 100) < 100 ? Math.max(0, num(el.opacity, 100)) / 100 : "";
    return transform || opacity !== "" ? `<g${attrs({ transform, opacity })}>${body}</g>` : body;
  }

  let content = "";
  for (const el of culled) {
    let piece = draw(el);
    if (!piece) continue;
    if (el.frameId && frameIds.has(el.frameId) && clipFrames) {
      const frame = byId.get(el.frameId);
      const id = `clip-${slug(frame.id)}`;
      if (!defs.has(id)) defs.set(id, `<clipPath id="${esc(id)}"><rect${attrs({ x: frame.x, y: frame.y, width: Math.abs(num(frame.width)), height: Math.abs(num(frame.height)) })}/></clipPath>`);
      piece = `<g clip-path="url(#${id})">${piece}</g>`;
    }
    content += piece;
  }
  if (!content) return nothing;

  const gridSize = finite(opts.gridSize) ? opts.gridSize : opts.grid === true ? num(state.gridSize, 20) : 0;
  let grid = "";
  if (gridSize > 0) {
    const gc = col(dark ? "#2c2c2c" : "#e9ecef");
    defs.set("grid", `<pattern${attrs({ id: "grid", patternUnits: "userSpaceOnUse", width: gridSize, height: gridSize })}><path${attrs({ d: `M${n2(gridSize)} 0 L0 0 L0 ${n2(gridSize)}`, fill: "none", stroke: gc, "stroke-width": 1 })}/></pattern>`);
    grid = `<rect${attrs({ x: view[0], y: view[1], width: vw, height: vh, fill: "url(#grid)" })}/>`;
  }
  if (clip) {
    defs.set(clip.id, `<clipPath id="${clip.id}">${clip.shape}</clipPath>`);
    content = `<g clip-path="url(#${clip.id})">${content}</g>`;
  }

  const scale = finite(opts.scale) && opts.scale > 0 ? opts.scale : 1;
  const width = Math.round(vw * scale * 100) / 100;
  const height = Math.round(vh * scale * 100) / 100;
  const background = bg && bg !== "transparent" ? `<rect${attrs({ x: view[0], y: view[1], width: vw, height: vh, fill: bg })}/>` : "";
  const defsText = defs.size ? `<defs>${[...defs.values()].join("")}</defs>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${attrs({ width, height, viewBox: `${n2(view[0])} ${n2(view[1])} ${n2(vw)} ${n2(vh)}` })}>${defsText}${background}${grid}${content}</svg>`;
  return { ok: true, svg, width, height, bbox: [view[0], view[1], view[2], view[3]] };
}
