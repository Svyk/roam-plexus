// Speech bubble geometry: body outlines, tails, thought dots, text sizing. Pure: no DOM, no Roam.
// A bubble is described by parameters (kind, body box, tail tip) so it can be rebuilt when the tail is re-aimed.
import { bump, newElement, removeElement } from "./elements.js";
import { mergePlexusData } from "./embeds.js";
import { clipRegions, ellipseRing, orientRing, ringToLine, roundedRectRing, signedArea } from "./polygon-tools.js";

export const BUBBLE_KINDS = ["rounded", "oval", "cloud", "shout", "thought"];
export const TAIL_SIDES = ["bottom-left", "bottom", "bottom-right", "left", "right", "top-left", "top", "top-right", "none"];
export const LINE_HEIGHT = 1.25;

const finite = (n) => Number.isFinite(n);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Words wrapped at about `max` characters; explicit line breaks stay.
export function wrapText(text, max = 24) {
  const out = [];
  for (const raw of String(text ?? "").split("\n")) {
    let line = "";
    for (const word of raw.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > max) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  return out.length ? out : [""];
}

// Body box big enough for the text: ovals, clouds and shouts need more room than a rounded box.
export function bodySize(kind, textW, textH, fontSize) {
  const pad = fontSize * 0.8;
  const grow = kind === "rounded" ? 1 : kind === "shout" ? 1.55 : 1.42;
  const w = Math.max(fontSize * 4, textW * grow + (kind === "rounded" ? 2 * pad : pad));
  const h = Math.max(fontSize * 2.4, textH * grow + (kind === "rounded" ? 2 * pad : pad));
  return { w, h };
}

const perimeter = (rx, ry) => Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));

export function bodyRing(kind, x, y, w, h, seed = 1) {
  const rx = w / 2;
  const ry = h / 2;
  const cx = x + rx;
  const cy = y + ry;
  if (kind === "oval") return ellipseRing(cx, cy, rx, ry, 64);
  if (kind === "shout") {
    const rand = mulberry32(seed);
    const spikes = clamp(Math.round(perimeter(rx, ry) / Math.max(18, Math.min(w, h) * 0.34)), 10, 22);
    const out = [];
    for (let i = 0; i < spikes * 2; i++) {
      const a = (Math.PI * i) / spikes - Math.PI / 2;
      const outer = i % 2 === 0;
      const k = outer ? 1 - rand() * 0.1 : 0.7 + rand() * 0.08;
      out.push([cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)]);
    }
    return out;
  }
  if (kind === "cloud" || kind === "thought") {
    const n = clamp(Math.round(perimeter(rx, ry) / (Math.min(w, h) * 0.34)), 8, 24);
    const rb = Math.max(2, Math.min((perimeter(rx, ry) / n) * 0.62, Math.min(rx, ry) * 0.6));
    const crx = Math.max(1, rx - rb);
    const cry = Math.max(1, ry - rb);
    let region = orientRing(ellipseRing(cx, cy, Math.max(1, rx - rb * 0.8), Math.max(1, ry - rb * 0.8), 40));
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n;
      const bump = orientRing(ellipseRing(cx + crx * Math.cos(a), cy + cry * Math.sin(a), rb, rb, 20));
      region = clipRegions(region, bump, "union");
    }
    const ring = region.slice().sort((p, q) => signedArea(q) - signedArea(p))[0];
    return ring ?? ellipseRing(cx, cy, rx, ry, 48);
  }
  return roundedRectRing(x, y, w, h, Math.min(w, h) * 0.28, 8);
}

// Farthest point where a ray from inside the ring leaves it, or null.
export function rayExit(ring, origin, dir) {
  let best = -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const denom = dir[0] * ey - dir[1] * ex;
    if (Math.abs(denom) < 1e-12) continue;
    const ax = a[0] - origin[0];
    const ay = a[1] - origin[1];
    const t = (ax * ey - ay * ex) / denom;
    const u = (ax * dir[1] - ay * dir[0]) / denom;
    if (t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 && t > best) best = t;
  }
  return best < 0 ? null : [origin[0] + dir[0] * best, origin[1] + dir[1] * best];
}

const SIDE_DIR = {
  bottom: [0, 1], top: [0, -1], left: [-1, 0], right: [1, 0],
  "bottom-left": [-0.4, 1], "bottom-right": [0.4, 1], "top-left": [-0.4, -1], "top-right": [0.4, -1],
};

// Where a tail of `length` leaves the body on `side`: its root on the outline and its tip.
export function tailFromSide(params, side, length) {
  const dirRaw = SIDE_DIR[side];
  if (!dirRaw || !(length > 0)) return null;
  const norm = Math.hypot(dirRaw[0], dirRaw[1]);
  const dir = [dirRaw[0] / norm, dirRaw[1] / norm];
  const cx = params.x + params.w / 2;
  const cy = params.y + params.h / 2;
  const shift = side.includes("left") && side !== "left" ? -1 : side.includes("right") && side !== "right" ? 1 : 0;
  const origin = [cx + shift * params.w * 0.2, cy];
  const ring = bodyRing(params.kind, params.x, params.y, params.w, params.h, params.seed);
  const root = rayExit(ring, origin, dir);
  if (!root) return null;
  return [root[0] + dir[0] * length, root[1] + dir[1] * length];
}

// Tip that points at a target box from the body: it stops short of the target by `gap`.
export function tipTowards(params, target, gap = 8) {
  const cx = params.x + params.w / 2;
  const cy = params.y + params.h / 2;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  const dist = Math.hypot(dx, dy);
  if (!(dist > 1e-6)) return null;
  const dir = [dx / dist, dy / dist];
  const halfW = target.width / 2;
  const halfH = target.height / 2;
  const sx = Math.abs(dir[0]) < 1e-9 ? Infinity : halfW / Math.abs(dir[0]);
  const sy = Math.abs(dir[1]) < 1e-9 ? Infinity : halfH / Math.abs(dir[1]);
  const back = Math.min(sx, sy, dist) + gap;
  const t = Math.max(0, dist - back);
  return [cx + dir[0] * t, cy + dir[1] * t];
}

// The outline (positive winding, no repeated closing point) and the thought dots for a bubble.
// params: { kind, x, y, w, h, tip: [x, y] | null, seed }
export function buildBubble(params) {
  const { kind, x, y, w, h, seed = 1 } = params;
  const body = bodyRing(kind, x, y, w, h, seed);
  const c = [x + w / 2, y + h / 2];
  const tip = params.tip && finite(params.tip[0]) && finite(params.tip[1]) ? params.tip : null;
  let tail = null;
  if (tip) {
    const dx = tip[0] - c[0];
    const dy = tip[1] - c[1];
    const dist = Math.hypot(dx, dy);
    if (dist > 1e-6) {
      const dir = [dx / dist, dy / dist];
      const root = rayExit(body, c, dir);
      if (root) {
        const reach = Math.hypot(tip[0] - root[0], tip[1] - root[1]);
        const outside = dist > Math.hypot(root[0] - c[0], root[1] - c[1]) + 1e-6;
        if (outside && reach > 1) tail = { root, dir, reach };
      }
    }
  }
  const dots = [];
  let region = orientRing(body);
  if (tail && kind === "thought") {
    const m = Math.min(w, h);
    const sizes = [0.11, 0.08, 0.055].map((k) => Math.max(3, m * k));
    const at = [0.22, 0.55, 0.88];
    if (tail.reach >= sizes[0] * 2.6) {
      sizes.forEach((r, i) => {
        const dist = Math.max(r + 4, tail.reach * at[i]);
        dots.push({ cx: tail.root[0] + tail.dir[0] * dist, cy: tail.root[1] + tail.dir[1] * dist, rx: r, ry: r });
      });
    }
  } else if (tail) {
    const half = clamp(Math.min(w, h) * 0.13, 6, 30);
    const normal = [-tail.dir[1], tail.dir[0]];
    const sink = Math.min(Math.min(w, h) * 0.2, 18);
    const b1 = [tail.root[0] + normal[0] * half - tail.dir[0] * sink, tail.root[1] + normal[1] * half - tail.dir[1] * sink];
    const b2 = [tail.root[0] - normal[0] * half - tail.dir[0] * sink, tail.root[1] - normal[1] * half - tail.dir[1] * sink];
    const wedge = orientRing([b1, tip, b2]);
    const merged = wedge.length ? clipRegions(region, wedge, "union") : [];
    const biggest = merged.slice().sort((p, q) => signedArea(q) - signedArea(p))[0];
    if (biggest) region = [biggest];
  }
  const outline = region[0] ?? body;
  return { outline, dots, tail: tail ? { root: tail.root, tip } : null };
}

export const BUBBLE_STYLE = {
  strokeColor: "#1e1e1e", backgroundColor: "#ffffff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100,
};

// Stroke, fill and line settings of an element, with the bubble defaults for anything it does not have.
export function pickStyle(el) {
  const out = { ...BUBBLE_STYLE };
  for (const key of Object.keys(BUBBLE_STYLE)) if (el?.[key] !== undefined) out[key] = el[key];
  return out;
}

function dotElements(dots, style, gid, frameId, bubbleId, newId) {
  return dots.map((d) => newElement("ellipse", {
    x: d.cx - d.rx, y: d.cy - d.ry, width: d.rx * 2, height: d.ry * 2, ...style, roundness: null,
    groupIds: [gid], frameId: frameId ?? null, customData: mergePlexusData(null, { bubbleDot: bubbleId }),
  }, { newId }));
}

// The elements of a new bubble: one closed line (body and tail in one outline), the thought dots, and the text as a
// separate element centred in the body, all in one group. Excalidraw 0.18 binds text only to rectangles, diamonds,
// ellipses and arrows, so a line cannot own bound text.
export function bubbleElements({ params, lines, textWidth, textHeight, fontSize, fontFamily, textColor, style, frameId, newId }) {
  const built = buildBubble(params);
  const gid = String(newId());
  const shape = ringToLine(built.outline);
  const line = newElement("line", {
    ...shape, ...style, roundness: null, groupIds: [gid], frameId: frameId ?? null,
    customData: mergePlexusData(null, {
      bubble: {
        v: 1, kind: params.kind, x: params.x, y: params.y, w: params.w, h: params.h, tip: params.tip ?? null,
        seed: params.seed ?? 1, side: params.side ?? "none", length: params.length ?? 0, anchor: [shape.x, shape.y],
      },
    }),
  }, { newId });
  const dots = dotElements(built.dots, style, gid, frameId, line.id, newId);
  const cx = params.x + params.w / 2;
  const cy = params.y + params.h / 2;
  const text = newElement("text", {
    x: cx - textWidth / 2, y: cy - textHeight / 2, width: textWidth, height: textHeight, text: lines.join("\n"), fontSize,
    ...(fontFamily !== undefined ? { fontFamily } : {}), textAlign: "center", verticalAlign: "middle",
    ...(textColor ? { strokeColor: textColor } : {}), groupIds: [gid], frameId: frameId ?? null,
  }, { newId });
  return { line, dots, text, tail: built.tail };
}

// A bubble line's stored parameters moved along with the line (the user may have dragged it).
export function currentParams(line) {
  const data = line?.customData?.plexus?.bubble;
  if (!data || !Array.isArray(data.anchor)) return null;
  const dx = (line.x || 0) - data.anchor[0];
  const dy = (line.y || 0) - data.anchor[1];
  return {
    kind: data.kind, x: data.x + dx, y: data.y + dy, w: data.w, h: data.h, seed: data.seed,
    tip: data.tip ? [data.tip[0] + dx, data.tip[1] + dy] : null,
  };
}

// New outline for a bubble whose tail now points at `tip`. Null when the tip lies inside the body (no tail to draw).
export function reaimBubble(line, oldDots, tip, { newId }) {
  const params = currentParams(line);
  if (!params) return null;
  const built = buildBubble({ ...params, tip });
  if (!built.tail) return null;
  const shape = ringToLine(built.outline);
  const data = line.customData.plexus.bubble;
  const patched = bump(line, {
    x: shape.x, y: shape.y, points: shape.points, width: shape.width, height: shape.height,
    customData: mergePlexusData(line.customData, { bubble: { ...data, x: params.x, y: params.y, tip, side: "aim", anchor: [shape.x, shape.y] } }),
  });
  const gid = line.groupIds?.[line.groupIds.length - 1] ?? String(newId());
  return {
    line: patched,
    removed: oldDots.map((d) => removeElement(d)),
    added: dotElements(built.dots, pickStyle(line), gid, line.frameId, line.id, newId),
  };
}

export function boundsOfRing(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of ring) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  return { minX, minY, maxX, maxY };
}
