import { palette } from "../color-tools.js";
import { newElement } from "../elements.js";
import { fnv1a } from "../hash.js";
import { commonBounds } from "../scene.js";

const STROKE_PAL = palette("stroke");
const FILL_PAL = palette("fill");

// Restrained visual-notes palette taken from src/model/color-tools.js:
// dark ink + accent strokes and 6 soft pastel/paper fills that read cleanly on light and dark canvases.
export const C = Object.freeze({
  ink: STROKE_PAL.shades.black[0], // #1e1e1e
  muted: STROKE_PAL.shades.gray[3], // #868e96
  subtle: STROKE_PAL.shades.gray[4], // #343a40
  teal: STROKE_PAL.shades.teal[4], // #099268
  blueInk: STROKE_PAL.shades.blue[4], // #1971c2
  redInk: STROKE_PAL.shades.red[4], // #e03131
  amberInk: STROKE_PAL.shades.yellow[4], // #f08c00
  // Soft fills
  yellow: FILL_PAL.shades.yellow[1], // #ffec99
  blue: FILL_PAL.shades.blue[1], // #a5d8ff
  green: FILL_PAL.shades.green[1], // #b2f2bb
  coral: FILL_PAL.shades.red[1], // #ffc9c9
  sand: FILL_PAL.shades.bronze[1], // #eaddd7
  paper: FILL_PAL.shades.gray[0], // #f8f9fa
  none: "transparent",
});

export const HAND_FONT = 5; // Excalifont (Excalidraw 0.18 default hand-drawn font)
export const LINE_HEIGHT = 1.25;
export const round2 = (n) => Math.round(n * 100) / 100;

export function seedFor(key) {
  const n = parseInt(fnv1a(key), 16) & 0x7fffffff;
  return n || 1;
}

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function defineCategory(category, specs) {
  return specs.map(([name, kw, build, explicitId]) => ({
    id: explicitId ?? `${category}-${slugify(name)}`,
    name,
    category,
    keywords: Array.isArray(kw)
      ? kw.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : String(kw).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
    build,
  }));
}

function measureText(str, fontSize) {
  const lines = String(str).split("\n");
  let maxLen = 1;
  for (const l of lines) if (l.length > maxLen) maxLen = l.length;
  return {
    width: Math.max(12, Math.ceil(maxLen * fontSize * 0.58)),
    height: Math.ceil(lines.length * fontSize * LINE_HEIGHT),
  };
}

// ---------- small geometry helpers ----------

export function arcPts(cx, cy, rx, ry, a0, a1, steps = 12) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    pts.push([round2(cx + rx * Math.cos(t)), round2(cy + ry * Math.sin(t))]);
  }
  return pts;
}

export function cubicPts(p0, p1, p2, p3, steps = 12) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
    const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
    pts.push([round2(x), round2(y)]);
  }
  return pts;
}

export function starPts(cx, cy, outerR, innerR, spikes = 5, startAngle = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = startAngle + (i * Math.PI) / spikes;
    pts.push([round2(cx + r * Math.cos(a)), round2(cy + r * Math.sin(a))]);
  }
  return pts;
}

export function gearPts(cx, cy, rOuter, rInner, teeth = 8) {
  const pts = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    pts.push([round2(cx + rInner * Math.cos(a - step * 0.34)), round2(cy + rInner * Math.sin(a - step * 0.34))]);
    pts.push([round2(cx + rOuter * Math.cos(a - step * 0.18)), round2(cy + rOuter * Math.sin(a - step * 0.18))]);
    pts.push([round2(cx + rOuter * Math.cos(a + step * 0.18)), round2(cy + rOuter * Math.sin(a + step * 0.18))]);
    pts.push([round2(cx + rInner * Math.cos(a + step * 0.34)), round2(cy + rInner * Math.sin(a + step * 0.34))]);
  }
  return pts;
}

export function cloudPts(cx, cy, rx, ry, bumps = 9) {
  const pts = [];
  const total = bumps * 4;
  for (let i = 0; i < total; i++) {
    const t = (i / total) * Math.PI * 2;
    const bump = 1 + 0.13 * Math.abs(Math.sin((t * bumps) / 2));
    pts.push([round2(cx + rx * bump * Math.cos(t)), round2(cy + ry * bump * Math.sin(t))]);
  }
  return pts;
}

export function regPolyPts(cx, cy, r, sides = 6, startAngle = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngle + (i * Math.PI * 2) / sides;
    pts.push([round2(cx + r * Math.cos(a)), round2(cy + r * Math.sin(a))]);
  }
  return pts;
}

export function pieSlicePts(cx, cy, r, a0, a1, steps = 10) {
  return [[round2(cx), round2(cy)], ...arcPts(cx, cy, r, r, a0, a1, steps)];
}

// ---------- kit build counter (for lazy-build verification in tests) ----------

let kitBuilds = 0;
export const kitBuildCount = () => kitBuilds;

// ---------- item element builder backed by newElement() ----------

export function makeKit() {
  kitBuilds += 1;
  const els = [];
  let seq = 0;
  const nextId = () => `tmp${++seq}`;

  const baseStyle = (o = {}) => ({
    strokeColor: o.stroke ?? C.ink,
    backgroundColor: o.fill ?? C.none,
    fillStyle: o.fillStyle ?? "solid",
    strokeWidth: o.sw ?? 2,
    strokeStyle: o.strokeStyle ?? "solid",
    roughness: o.roughness ?? 1,
    opacity: o.opacity ?? 100,
    angle: o.angle ?? 0,
    updated: 0,
  });

  const rect = (x, y, w, h, o = {}) => {
    const el = newElement("rectangle", {
      x: round2(x), y: round2(y), width: round2(w), height: round2(h),
      ...baseStyle(o),
      roundness: o.sharp ? null : { type: 3 },
    }, { newId: nextId });
    els.push(el);
    return el;
  };

  const ellipse = (x, y, w, h, o = {}) => {
    const el = newElement("ellipse", {
      x: round2(x), y: round2(y), width: round2(w), height: round2(h),
      ...baseStyle(o),
      roundness: { type: 2 },
    }, { newId: nextId });
    els.push(el);
    return el;
  };

  const circle = (cx, cy, r, o = {}) => ellipse(cx - r, cy - r, r * 2, r * 2, o);

  const diamond = (x, y, w, h, o = {}) => {
    const el = newElement("diamond", {
      x: round2(x), y: round2(y), width: round2(w), height: round2(h),
      ...baseStyle(o),
      roundness: o.sharp ? null : { type: 2 },
    }, { newId: nextId });
    els.push(el);
    return el;
  };

  const linear = (type, absPts, o = {}) => {
    const [x0, y0] = absPts[0];
    const rel = absPts.map(([px, py]) => [round2(px - x0), round2(py - y0)]);
    const closed = Boolean(o.closed);
    if (closed) {
      const last = rel[rel.length - 1];
      if (last[0] !== 0 || last[1] !== 0) rel.push([0, 0]);
    }
    const xs = rel.map((p) => p[0]);
    const ys = rel.map((p) => p[1]);
    const props = {
      x: round2(x0),
      y: round2(y0),
      width: round2(Math.max(...xs) - Math.min(...xs)),
      height: round2(Math.max(...ys) - Math.min(...ys)),
      points: rel,
      ...baseStyle(o),
      roundness: o.curved ? { type: 2 } : null,
    };
    if (type === "line" && closed) props.polygon = true;
    if (type === "arrow") {
      props.startArrowhead = o.startHead ?? null;
      props.endArrowhead = o.endHead === undefined ? "arrow" : o.endHead;
      props.elbowed = false;
    }
    const el = newElement(type, props, { newId: nextId });
    els.push(el);
    return el;
  };

  const line = (pts, o = {}) => linear("line", pts, o);
  const poly = (pts, o = {}) => linear("line", pts, { ...o, closed: true });
  const arrow = (pts, o = {}) => linear("arrow", pts, o);

  const freedraw = (absPts, o = {}) => {
    const [x0, y0] = absPts[0];
    const rel = absPts.map(([px, py]) => [round2(px - x0), round2(py - y0)]);
    const xs = rel.map((p) => p[0]);
    const ys = rel.map((p) => p[1]);
    const el = newElement("freedraw", {
      x: round2(x0),
      y: round2(y0),
      width: round2(Math.max(...xs) - Math.min(...xs)),
      height: round2(Math.max(...ys) - Math.min(...ys)),
      points: rel,
      pressures: rel.map(() => 0.5),
      simulatePressure: true,
      ...baseStyle({ ...o, roughness: 0 }),
    }, { newId: nextId });
    els.push(el);
    return el;
  };

  const text = (str, x, y, o = {}) => {
    const fontSize = o.size ?? 16;
    const align = o.align ?? "center";
    const valign = o.valign ?? "middle";
    const dim = measureText(str, fontSize);
    const w = o.width ?? dim.width;
    const h = o.height ?? dim.height;
    const ex = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    const ey = valign === "middle" ? y - h / 2 : valign === "bottom" ? y - h : y;
    const el = newElement("text", {
      x: round2(ex),
      y: round2(ey),
      width: round2(w),
      height: round2(h),
      text: String(str),
      originalText: String(str),
      fontSize,
      fontFamily: HAND_FONT,
      textAlign: align,
      verticalAlign: valign,
      lineHeight: LINE_HEIGHT,
      containerId: null,
      autoResize: true,
      strokeColor: o.color ?? C.ink,
      backgroundColor: C.none,
      fillStyle: "solid",
      strokeWidth: 1,
      roughness: 0,
      opacity: o.opacity ?? 100,
      angle: o.angle ?? 0,
      updated: 0,
    }, { newId: nextId });
    els.push(el);
    return el;
  };

  // Reusable small face helper inside a circle
  const face = (cx, cy, r, mood = "happy", fill = C.paper) => {
    circle(cx, cy, r, { fill, sw: 2 });
    circle(cx - r * 0.34, cy - r * 0.16, Math.max(2, r * 0.1), { fill: C.ink, sw: 1 });
    circle(cx + r * 0.34, cy - r * 0.16, Math.max(2, r * 0.1), { fill: C.ink, sw: 1 });
    if (mood === "happy") {
      line(arcPts(cx, cy + r * 0.05, r * 0.42, r * 0.34, 0.2, Math.PI - 0.2, 6), { curved: true, sw: 2 });
    } else if (mood === "neutral") {
      line([[cx - r * 0.36, cy + r * 0.28], [cx + r * 0.36, cy + r * 0.28]], { sw: 2 });
    } else if (mood === "sad") {
      line(arcPts(cx, cy + r * 0.5, r * 0.4, r * 0.3, Math.PI + 0.3, Math.PI * 2 - 0.3, 6), { curved: true, sw: 2 });
    } else if (mood === "surprised") {
      ellipse(cx - r * 0.16, cy + r * 0.14, r * 0.32, r * 0.38, { fill: C.coral, sw: 1 });
      line([[cx - r * 0.5, cy - r * 0.42], [cx - r * 0.2, cy - r * 0.5]], { sw: 1 });
      line([[cx + r * 0.2, cy - r * 0.5], [cx + r * 0.5, cy - r * 0.42]], { sw: 1 });
    }
  };

  // Reusable small stick/silhouette person helper
  const person = (cx, topY, scale = 1, o = {}) => {
    const s = scale;
    const fill = o.fill ?? C.blue;
    circle(cx, topY + 14 * s, 13 * s, { fill: o.headFill ?? C.paper, sw: 2 });
    if (o.smile !== false) {
      circle(cx - 4.5 * s, topY + 12 * s, 1.5 * s, { fill: C.ink, sw: 1 });
      circle(cx + 4.5 * s, topY + 12 * s, 1.5 * s, { fill: C.ink, sw: 1 });
      if (o.mood === "confused") {
        line([[cx - 4.5 * s, topY + 19 * s], [cx, topY + 17 * s], [cx + 4.5 * s, topY + 19 * s]], { curved: true, sw: 1 });
      } else {
        line(arcPts(cx, topY + 14 * s, 5 * s, 4 * s, 0.25, Math.PI - 0.25, 5), { curved: true, sw: 1 });
      }
    }
    // Rounded torso
    rect(cx - 14 * s, topY + 30 * s, 28 * s, 36 * s, { fill, sw: 2 });
    // Arms
    if (o.pose === "thinking") {
      line([[cx - 14 * s, topY + 38 * s], [cx - 24 * s, topY + 54 * s], [cx - 16 * s, topY + 62 * s]], { curved: true, sw: 2 });
      line([[cx + 14 * s, topY + 38 * s], [cx + 22 * s, topY + 48 * s], [cx + 7 * s, topY + 26 * s]], { curved: true, sw: 2 });
    } else if (o.pose === "wave") {
      line([[cx - 14 * s, topY + 38 * s], [cx - 24 * s, topY + 58 * s]], { curved: true, sw: 2 });
      line([[cx + 14 * s, topY + 38 * s], [cx + 28 * s, topY + 22 * s]], { curved: true, sw: 2 });
    } else if (o.pose === "point") {
      line([[cx - 14 * s, topY + 38 * s], [cx - 22 * s, topY + 58 * s]], { sw: 2 });
      line([[cx + 14 * s, topY + 38 * s], [cx + 42 * s, topY + 34 * s]], { sw: 2 });
    } else if (o.pose === "celebrate") {
      line([[cx - 14 * s, topY + 36 * s], [cx - 26 * s, topY + 12 * s]], { curved: true, sw: 2 });
      line([[cx + 14 * s, topY + 36 * s], [cx + 26 * s, topY + 12 * s]], { curved: true, sw: 2 });
    } else if (o.pose === "shrug") {
      line([[cx - 14 * s, topY + 40 * s], [cx - 26 * s, topY + 48 * s], [cx - 32 * s, topY + 34 * s]], { curved: true, sw: 2 });
      line([[cx + 14 * s, topY + 40 * s], [cx + 26 * s, topY + 48 * s], [cx + 32 * s, topY + 34 * s]], { curved: true, sw: 2 });
    } else {
      line([[cx - 14 * s, topY + 38 * s], [cx - 23 * s, topY + 58 * s]], { sw: 2 });
      line([[cx + 14 * s, topY + 38 * s], [cx + 23 * s, topY + 58 * s]], { sw: 2 });
    }
    // Legs
    if (o.legs === "walk") {
      line([[cx - 6 * s, topY + 66 * s], [cx - 18 * s, topY + 96 * s]], { sw: 2 });
      line([[cx + 6 * s, topY + 66 * s], [cx + 20 * s, topY + 94 * s]], { sw: 2 });
    } else if (o.legs !== "none") {
      line([[cx - 7 * s, topY + 66 * s], [cx - 10 * s, topY + 96 * s]], { sw: 2 });
      line([[cx + 7 * s, topY + 66 * s], [cx + 10 * s, topY + 96 * s]], { sw: 2 });
    }
  };

  return { els, rect, ellipse, circle, diamond, line, poly, arrow, freedraw, text, face, person };
}

export function finalizeItem(spec) {
  const kit = makeKit();
  spec.build(kit);
  const raw = kit.els;
  const bounds = commonBounds(raw) ?? [0, 0, 0, 0];
  const ox = bounds[0];
  const oy = bounds[1];
  const itemId = spec.id;
  const groupId = `${itemId}-g`;

  const elements = raw.map((el, i) => ({
    ...el,
    id: `${itemId}-e${i}`,
    x: round2(el.x - ox),
    y: round2(el.y - oy),
    seed: seedFor(`${itemId}:seed:${i}`),
    version: 1,
    versionNonce: seedFor(`${itemId}:nonce:${i}`),
    updated: 0,
    groupIds: [groupId],
    isDeleted: false,
    locked: false,
    link: null,
    frameId: null,
  }));

  return {
    id: itemId,
    status: "published",
    created: 0,
    name: spec.name,
    category: spec.category,
    keywords: [...spec.keywords],
    elements,
  };
}
