import { palette } from "./color-tools.js";
import { newElement } from "./elements.js";
import { fnv1a } from "./hash.js";
import { commonBounds } from "./scene.js";

// Built-in starter library of original native Excalidraw shapes for visual notes and "book on a page" canvases.
// Pure: no DOM, no Roam, no SVG or embedded images. Deterministic ids, seeds, and versionNonces derived from item name.
export const STARTER_LIBRARY_ID = "starter-visual-notes";
export const STARTER_LIBRARY_NAME = "Visual notes (starter)";

const STROKE_PAL = palette("stroke");
const FILL_PAL = palette("fill");

// Restrained visual-notes palette taken from src/model/color-tools.js:
// dark ink + accent strokes and 5 soft pastel fills that read cleanly on light and dark canvases.
const C = Object.freeze({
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

const HAND_FONT = 5; // Excalifont (Excalidraw 0.18 default hand-drawn font, matching build.js)
const LINE_HEIGHT = 1.25;
const round2 = (n) => Math.round(n * 100) / 100;

function seedFor(key) {
  const n = parseInt(fnv1a(key), 16) & 0x7fffffff;
  return n || 1;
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

function arcPts(cx, cy, rx, ry, a0, a1, steps = 12) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    pts.push([round2(cx + rx * Math.cos(t)), round2(cy + ry * Math.sin(t))]);
  }
  return pts;
}

function cubicPts(p0, p1, p2, p3, steps = 12) {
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

function starPts(cx, cy, outerR, innerR, spikes = 5, startAngle = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = startAngle + (i * Math.PI) / spikes;
    pts.push([round2(cx + r * Math.cos(a)), round2(cy + r * Math.sin(a))]);
  }
  return pts;
}

function gearPts(cx, cy, rOuter, rInner, teeth = 8) {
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

function cloudPts(cx, cy, rx, ry, bumps = 9) {
  const pts = [];
  const total = bumps * 4;
  for (let i = 0; i < total; i++) {
    const t = (i / total) * Math.PI * 2;
    const bump = 1 + 0.13 * Math.abs(Math.sin((t * bumps) / 2));
    pts.push([round2(cx + rx * bump * Math.cos(t)), round2(cy + ry * bump * Math.sin(t))]);
  }
  return pts;
}

// ---------- item element builder backed by newElement() ----------

function makeKit() {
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
      line(arcPts(cx, topY + 14 * s, 5 * s, 4 * s, 0.25, Math.PI - 0.25, 5), { curved: true, sw: 1 });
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
    } else {
      line([[cx - 14 * s, topY + 38 * s], [cx - 23 * s, topY + 58 * s]], { sw: 2 });
      line([[cx + 14 * s, topY + 38 * s], [cx + 23 * s, topY + 58 * s]], { sw: 2 });
    }
    // Legs
    line([[cx - 7 * s, topY + 66 * s], [cx - 10 * s, topY + 96 * s]], { sw: 2 });
    line([[cx + 7 * s, topY + 66 * s], [cx + 10 * s, topY + 96 * s]], { sw: 2 });
  };

  return { els, rect, ellipse, circle, diamond, line, poly, arrow, freedraw, text, face, person };
}

function finalizeItem(name, buildFn) {
  const kit = makeKit();
  buildFn(kit);
  const raw = kit.els;
  const bounds = commonBounds(raw) ?? [0, 0, 0, 0];
  const ox = bounds[0];
  const oy = bounds[1];
  const hash = fnv1a(name);
  const itemId = `vn-${hash}`;
  const groupId = `vn-${hash}-g`;

  const elements = raw.map((el, i) => ({
    ...el,
    id: `vn-${hash}-e${i}`,
    x: round2(el.x - ox),
    y: round2(el.y - oy),
    seed: seedFor(`${name}:seed:${i}`),
    version: 1,
    versionNonce: seedFor(`${name}:nonce:${i}`),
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
    name,
    elements,
  };
}

// ============================================================================
// 1. BOOK PAGE SCAFFOLDING (12 items)
// ============================================================================

const BOOK_ITEMS = [
  ["Book · Cover", (k) => {
    k.rect(8, 6, 174, 240, { fill: C.sand, sw: 2 });
    k.rect(0, 0, 174, 240, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 22, 240, { fill: C.blue, sw: 2, sharp: true });
    k.line([[22, 0], [22, 240]], { sw: 2 });
    k.line([[38, 128], [158, 128]], { sw: 1, stroke: C.teal });
    k.text("Book Title", 98, 68, { size: 22, color: C.ink });
    k.text("Subtitle", 98, 102, { size: 13, color: C.muted });
    k.text("Author", 98, 188, { size: 16, color: C.teal });
  }],

  ["Book · Chapter card", (k) => {
    k.rect(0, 0, 260, 170, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 260, 42, { fill: C.blue, sw: 2 });
    k.text("Chapter 1", 16, 21, { size: 18, align: "left", color: C.ink });
    k.line([[16, 66], [244, 66]], { sw: 1, stroke: C.muted, strokeStyle: "dashed" });
    k.circle(24, 92, 4, { fill: C.teal, sw: 1 });
    k.text("Key idea", 38, 92, { size: 15, align: "left", color: C.ink });
    k.circle(24, 122, 4, { fill: C.teal, sw: 1 });
    k.text("Supporting detail", 38, 122, { size: 14, align: "left", color: C.subtle });
    k.circle(24, 150, 4, { fill: C.teal, sw: 1 });
    k.text("Example", 38, 150, { size: 14, align: "left", color: C.muted });
  }],

  ["Book · Key-idea ribbon", (k) => {
    // Left and right notched swallowtails behind the center banner
    k.poly([[0, 18], [46, 18], [46, 64], [0, 64], [18, 41]], { fill: C.sand, sw: 2 });
    k.poly([[274, 18], [320, 18], [302, 41], [320, 64], [274, 64]], { fill: C.sand, sw: 2 });
    // Fold shadows tucked beneath the front ribbon
    k.poly([[30, 52], [46, 52], [46, 64]], { fill: C.muted, sw: 1 });
    k.poly([[274, 52], [290, 52], [274, 64]], { fill: C.muted, sw: 1 });
    // Front banner
    k.rect(30, 4, 260, 48, { fill: C.yellow, sw: 2, sharp: true });
    k.text("Key idea", 160, 28, { size: 20, color: C.ink });
  }],

  ["Book · Big-idea box", (k) => {
    k.rect(6, 6, 270, 148, { fill: C.yellow, sw: 2, fillStyle: "hachure" });
    k.rect(0, 0, 270, 148, { fill: C.paper, sw: 2 });
    k.poly(starPts(26, 26, 12, 5, 5), { fill: C.yellow, sw: 1 });
    k.text("Big idea", 48, 26, { size: 20, align: "left", color: C.teal });
    k.line([[16, 48], [254, 48]], { sw: 1, stroke: C.teal });
    k.text("Write the core thesis\nin one clear sentence.", 135, 96, { size: 15, color: C.ink });
  }],

  ["Book · Quote card", (k) => {
    k.rect(0, 0, 280, 144, { fill: C.sand, sw: 2 });
    k.rect(12, 16, 5, 112, { fill: C.teal, stroke: C.teal, sw: 1, sharp: true });
    k.text("“", 38, 34, { size: 46, color: C.teal });
    k.text("Quote goes here", 148, 64, { size: 18, color: C.ink });
    k.text("”", 252, 88, { size: 46, color: C.teal });
    k.line([[132, 110], [256, 110]], { sw: 1, stroke: C.muted });
    k.text("— Author, p. 12", 194, 125, { size: 13, color: C.subtle });
  }],

  ["Book · Author figure", (k) => {
    k.circle(64, 52, 46, { fill: C.sand, sw: 2 });
    // Head + shoulders inside medallion
    k.circle(64, 38, 17, { fill: C.paper, sw: 2 });
    // Glasses
    k.rect(52, 33, 10, 8, { fill: C.none, sw: 1 });
    k.rect(66, 33, 10, 8, { fill: C.none, sw: 1 });
    k.line([[62, 37], [66, 37]], { sw: 1 });
    k.line(arcPts(64, 41, 6, 4, 0.2, Math.PI - 0.2, 5), { curved: true, sw: 1 });
    k.poly([[34, 88], [44, 64], [84, 64], [94, 88]], { fill: C.blue, sw: 2, curved: true });
    k.rect(10, 102, 108, 34, { fill: C.paper, sw: 2 });
    k.text("Author", 64, 119, { size: 16, color: C.ink });
  }],

  ["Book · 3 takeaways", (k) => {
    k.rect(0, 0, 270, 186, { fill: C.paper, sw: 2 });
    k.text("Top 3 Takeaways", 135, 22, { size: 18, color: C.teal });
    k.line([[16, 40], [254, 40]], { sw: 1, stroke: C.teal });
    const fills = [C.yellow, C.blue, C.green];
    for (let i = 0; i < 3; i++) {
      const y = 66 + i * 44;
      k.circle(32, y, 14, { fill: fills[i], sw: 2 });
      k.text(String(i + 1), 32, y, { size: 15, color: C.ink });
      k.text(`Takeaway ${i + 1}`, 58, y, { size: 15, align: "left", color: C.ink });
      if (i < 2) k.line([[56, y + 22], [250, y + 22]], { sw: 1, stroke: C.muted, strokeStyle: "dotted" });
    }
  }],

  ["Book · Summary strip", (k) => {
    k.rect(0, 0, 360, 112, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 360, 34, { fill: C.sand, sw: 2 });
    k.line([[120, 0], [120, 112]], { sw: 1, stroke: C.subtle });
    k.line([[240, 0], [240, 112]], { sw: 1, stroke: C.subtle });
    k.text("Premise", 60, 17, { size: 15, color: C.ink });
    k.text("Core Model", 180, 17, { size: 15, color: C.ink });
    k.text("Verdict", 300, 17, { size: 15, color: C.ink });
    k.text("Why it matters", 60, 72, { size: 13, color: C.subtle });
    k.text("Main idea", 180, 72, { size: 13, color: C.subtle });
    k.text("Key shift", 300, 72, { size: 13, color: C.subtle });
  }],

  ["Book · Section header", (k) => {
    k.diamond(4, 14, 16, 16, { fill: C.teal, sw: 1 });
    k.text("Section Title", 30, 22, { size: 22, align: "left", color: C.teal });
    k.line([[0, 42], [250, 42]], { sw: 2, stroke: C.teal });
    k.line([[0, 47], [170, 47]], { sw: 1, stroke: C.muted });
  }],

  ["Book · Page title band", (k) => {
    k.rect(0, 0, 360, 84, { fill: C.paper, sw: 2, sharp: true });
    k.rect(6, 6, 348, 72, { fill: C.none, sw: 1, stroke: C.subtle, sharp: true });
    k.text("Book on a Page", 180, 32, { size: 26, color: C.ink });
    k.text("Author · One-line thesis", 180, 62, { size: 14, color: C.muted });
  }],

  ["Book · Action box", (k) => {
    k.rect(0, 0, 260, 128, { fill: C.green, sw: 2 });
    k.rect(12, 12, 108, 28, { fill: C.paper, sw: 1 });
    k.text("So what?", 66, 26, { size: 15, color: C.teal });
    k.arrow([[18, 66], [42, 66]], { sw: 2, stroke: C.ink });
    k.text("Next action", 52, 66, { size: 15, align: "left", color: C.ink });
    k.arrow([[18, 98], [42, 98]], { sw: 2, stroke: C.ink });
    k.text("Habit to try", 52, 98, { size: 15, align: "left", color: C.ink });
  }],

  ["Book · Instead of / Do this", (k) => {
    // Inspired by Zsolt's Deep Work & Atomic Habits replacement cards
    k.rect(0, 0, 240, 46, { fill: C.coral, sw: 2 });
    k.text("Old approach", 120, 23, { size: 16, color: C.ink });
    k.line([[16, 36], [224, 10]], { sw: 2, stroke: C.redInk });
    k.arrow([[120, 50], [120, 88]], { sw: 2, stroke: C.teal });
    k.text("do this", 162, 69, { size: 13, color: C.teal });
    k.rect(0, 94, 240, 50, { fill: C.green, sw: 2 });
    k.line([[18, 120], [26, 128], [40, 110]], { sw: 2, stroke: C.teal });
    k.text("Better way", 132, 119, { size: 16, color: C.ink });
  }],
];

// ============================================================================
// 2. CONTAINERS (9 items)
// ============================================================================

const CONTAINER_ITEMS = [
  ["Container · Cloud", (k) => {
    k.poly(cloudPts(115, 68, 96, 52, 10), { fill: C.blue, sw: 2, curved: true });
    k.text("Idea", 115, 68, { size: 18, color: C.ink });
  }],

  ["Container · Speech bubble", (k) => {
    const r = 16;
    const pts = [
      ...arcPts(220 - r, r, r, r, -Math.PI / 2, 0, 4),
      ...arcPts(220 - r, 110 - r, r, r, 0, Math.PI / 2, 4),
      [82, 110], [42, 142], [54, 110],
      ...arcPts(r, 110 - r, r, r, Math.PI / 2, Math.PI, 4),
      ...arcPts(r, r, r, r, Math.PI, Math.PI * 1.5, 4),
    ];
    k.poly(pts, { fill: C.paper, sw: 2 });
    k.text("Say it clearly", 110, 55, { size: 16, color: C.ink });
  }],

  ["Container · Thought bubble", (k) => {
    k.poly(cloudPts(115, 60, 92, 48, 9), { fill: C.paper, sw: 2, curved: true });
    k.circle(68, 126, 10, { fill: C.paper, sw: 2 });
    k.circle(48, 146, 6, { fill: C.paper, sw: 2 });
    k.circle(34, 160, 3.5, { fill: C.paper, sw: 1 });
    k.text("Thought", 115, 60, { size: 16, color: C.ink });
  }],

  ["Container · Sticky note", (k) => {
    k.poly([[0, 0], [150, 0], [150, 124], [124, 150], [0, 150]], { fill: C.yellow, sw: 2 });
    k.poly([[124, 150], [124, 124], [150, 124]], { fill: C.sand, sw: 2 });
    k.text("Note", 72, 68, { size: 18, color: C.ink });
  }],

  ["Container · Rounded card", (k) => {
    k.rect(0, 0, 220, 140, { fill: C.paper, sw: 2 });
    k.line([[16, 40], [204, 40]], { sw: 1, stroke: C.muted });
    k.text("Card Title", 110, 22, { size: 17, color: C.teal });
    k.text("Key point", 110, 88, { size: 15, color: C.subtle });
  }],

  ["Container · Scroll", (k) => {
    // Parchment body
    k.rect(14, 18, 172, 164, { fill: C.sand, sw: 2, sharp: true });
    // Top rolled cylinder
    k.rect(0, 4, 200, 26, { fill: C.paper, sw: 2 });
    k.ellipse(186, 4, 14, 26, { fill: C.sand, sw: 2 });
    // Bottom rolled cylinder
    k.rect(0, 170, 200, 26, { fill: C.paper, sw: 2 });
    k.ellipse(0, 170, 14, 26, { fill: C.sand, sw: 2 });
    k.text("Notes", 100, 100, { size: 18, color: C.ink });
  }],

  ["Container · Folder tab frame", (k) => {
    k.poly([
      [0, 26], [0, 0], [92, 0], [108, 26],
      [250, 26], [250, 170], [0, 170],
    ], { fill: C.sand, sw: 2 });
    k.rect(10, 38, 230, 122, { fill: C.paper, sw: 1 });
    k.text("Topic", 48, 14, { size: 14, color: C.ink });
    k.text("Group related notes", 125, 98, { size: 15, color: C.muted });
  }],

  ["Container · Bracket group", (k) => {
    // Vertical left-facing curly brace + editable label
    const brace = [
      ...cubicPts([38, 0], [18, 0], [18, 24], [18, 56], 8),
      ...cubicPts([18, 56], [18, 72], [8, 80], [0, 80], 6).slice(1),
      ...cubicPts([0, 80], [8, 80], [18, 88], [18, 104], 6).slice(1),
      ...cubicPts([18, 104], [18, 136], [18, 160], [38, 160], 8).slice(1),
    ];
    k.line(brace, { curved: true, sw: 2, stroke: C.ink });
    k.text("Group label", 52, 80, { size: 16, align: "left", color: C.teal });
  }],

  ["Container · Highlighter swash", (k) => {
    k.poly([[8, 6], [228, 0], [220, 40], [0, 44]], {
      fill: C.yellow, fillStyle: "hachure", stroke: C.yellow, sw: 1,
    });
    k.text("Key phrase", 114, 22, { size: 20, color: C.ink });
  }],
];

// ============================================================================
// 3. CONNECTORS (7 items)
// ============================================================================

const CONNECTOR_ITEMS = [
  ["Connector · Curved arrow", (k) => {
    k.arrow(cubicPts([0, 62], [44, 2], [136, 2], [180, 54], 8), { curved: true, sw: 2, stroke: C.ink });
  }],

  ["Connector · Branching arrow (1 to 3)", (k) => {
    k.arrow([[0, 75], [64, 75], [160, 12]], { curved: true, sw: 2, stroke: C.teal });
    k.arrow([[0, 75], [160, 75]], { sw: 2, stroke: C.blueInk });
    k.arrow([[0, 75], [64, 75], [160, 138]], { curved: true, sw: 2, stroke: C.amberInk });
  }],

  ["Connector · 3-step cycle", (k) => {
    const cx = 80;
    const cy = 80;
    const r = 64;
    const colors = [C.teal, C.blueInk, C.amberInk];
    for (let i = 0; i < 3; i++) {
      const a0 = -Math.PI / 2 + i * ((Math.PI * 2) / 3) + 0.22;
      const a1 = a0 + (Math.PI * 2) / 3 - 0.44;
      k.arrow(arcPts(cx, cy, r, r, a0, a1, 8), { curved: true, sw: 2, stroke: colors[i] });
    }
    k.text("Cycle", cx, cy, { size: 16, color: C.ink });
  }],

  ["Connector · Double arrow", (k) => {
    k.arrow([[0, 32], [200, 32]], { startHead: "arrow", endHead: "arrow", sw: 2, stroke: C.ink });
    k.text("Trade-off", 100, 10, { size: 14, color: C.muted });
  }],

  ["Connector · Numbered steps", (k) => {
    const fills = [C.yellow, C.blue, C.green];
    for (let i = 0; i < 3; i++) {
      const cx = 24 + i * 116;
      k.circle(cx, 24, 22, { fill: fills[i], sw: 2 });
      k.text(String(i + 1), cx, 24, { size: 18, color: C.ink });
      k.text(`Step ${i + 1}`, cx, 62, { size: 14, color: C.ink });
      if (i < 2) k.arrow([[cx + 28, 24], [cx + 88, 24]], { sw: 2, stroke: C.ink });
    }
  }],

  ["Connector · Swoosh pointer", (k) => {
    const pts = [
      ...cubicPts([0, 92], [22, 32], [86, 12], [104, 46], 6),
      ...cubicPts([104, 46], [116, 70], [74, 76], [78, 48], 6).slice(1),
      ...cubicPts([78, 48], [82, 18], [132, 14], [178, 14], 6).slice(1),
    ];
    k.arrow(pts, { curved: true, sw: 2, stroke: C.teal });
  }],

  ["Connector · Wide flow arrow", (k) => {
    // Zsolt's signature hatched block arrow linking Book-on-a-Page sections
    k.poly([
      [0, 22], [106, 22], [106, 0], [160, 42], [106, 84], [106, 62], [0, 62],
    ], { fill: C.blue, fillStyle: "hachure", sw: 2 });
  }],
];

// ============================================================================
// 4. DIAGRAMS (13 items)
// ============================================================================

const DIAGRAM_ITEMS = [
  ["Diagram · 2-circle Venn", (k) => {
    k.circle(78, 80, 74, { fill: C.blue, opacity: 65, sw: 2 });
    k.circle(162, 80, 74, { fill: C.yellow, opacity: 65, sw: 2 });
    k.text("A", 54, 80, { size: 18, color: C.ink });
    k.text("B", 186, 80, { size: 18, color: C.ink });
    k.text("Both", 120, 80, { size: 14, color: C.ink });
  }],

  ["Diagram · 3-circle Venn", (k) => {
    k.circle(110, 72, 64, { fill: C.yellow, opacity: 60, sw: 2 });
    k.circle(74, 132, 64, { fill: C.blue, opacity: 60, sw: 2 });
    k.circle(146, 132, 64, { fill: C.coral, opacity: 60, sw: 2 });
    k.text("A", 110, 48, { size: 16, color: C.ink });
    k.text("B", 54, 146, { size: 16, color: C.ink });
    k.text("C", 166, 146, { size: 16, color: C.ink });
  }],

  ["Diagram · 3-level pyramid", (k) => {
    // Bottom, middle, top tiers
    k.poly([[0, 210], [260, 210], [218, 140], [42, 140]], { fill: C.green, fillStyle: "hachure", sw: 2 });
    k.poly([[42, 140], [218, 140], [174, 70], [86, 70]], { fill: C.yellow, fillStyle: "hachure", sw: 2 });
    k.poly([[86, 70], [174, 70], [130, 0]], { fill: C.coral, fillStyle: "hachure", sw: 2 });
    k.text("Top", 130, 48, { size: 14, color: C.ink });
    k.text("Middle", 130, 108, { size: 15, color: C.ink });
    k.text("Foundation", 130, 178, { size: 16, color: C.ink });
  }],

  ["Diagram · Funnel", (k) => {
    // Input arrows
    k.arrow([[40, 0], [40, 26]], { sw: 1, stroke: C.muted });
    k.arrow([[105, 0], [105, 26]], { sw: 1, stroke: C.muted });
    k.arrow([[170, 0], [170, 26]], { sw: 1, stroke: C.muted });
    // 3 funnel stages
    k.poly([[10, 34], [200, 34], [174, 82], [36, 82]], { fill: C.blue, sw: 2 });
    k.poly([[36, 82], [174, 82], [148, 130], [62, 130]], { fill: C.yellow, sw: 2 });
    k.poly([[62, 130], [148, 130], [124, 178], [86, 178]], { fill: C.green, sw: 2 });
    k.text("Capture", 105, 58, { size: 15, color: C.ink });
    k.text("Filter", 105, 106, { size: 15, color: C.ink });
    k.text("Core", 105, 154, { size: 14, color: C.ink });
    k.arrow([[105, 184], [105, 214]], { sw: 2, stroke: C.teal });
  }],

  ["Diagram · Iceberg", (k) => {
    // Tip above water
    k.poly([[130, 0], [178, 72], [82, 72]], { fill: C.paper, sw: 2 });
    // Submerged mass below water
    k.poly([[82, 72], [178, 72], [220, 144], [164, 224], [84, 210], [42, 136]], { fill: C.blue, fillStyle: "hachure", sw: 2 });
    // Wavy waterline
    k.line([[0, 72], [38, 66], [76, 78], [116, 66], [156, 78], [196, 66], [260, 72]], { curved: true, sw: 2, stroke: C.blueInk });
    k.text("Visible", 218, 36, { size: 15, color: C.ink });
    k.text("Hidden", 130, 148, { size: 18, color: C.ink });
  }],

  ["Diagram · Timeline (5 ticks)", (k) => {
    k.arrow([[0, 52], [350, 52]], { sw: 2, stroke: C.ink });
    const fills = [C.sand, C.yellow, C.blue, C.green, C.coral];
    for (let i = 0; i < 5; i++) {
      const x = 30 + i * 72;
      k.line([[x, 38], [x, 66]], { sw: 2, stroke: C.ink });
      k.circle(x, 52, 7, { fill: fills[i], sw: 2 });
      k.text(`T${i + 1}`, x, i % 2 === 0 ? 18 : 86, { size: 14, color: C.ink });
    }
  }],

  ["Diagram · 2x2 matrix", (k) => {
    k.rect(24, 0, 140, 120, { fill: C.blue, opacity: 75, sw: 1, sharp: true });
    k.rect(164, 0, 140, 120, { fill: C.green, opacity: 75, sw: 1, sharp: true });
    k.rect(24, 120, 140, 120, { fill: C.sand, opacity: 75, sw: 1, sharp: true });
    k.rect(164, 120, 140, 120, { fill: C.yellow, opacity: 75, sw: 1, sharp: true });
    k.rect(24, 0, 280, 240, { fill: C.none, sw: 2, sharp: true });
    k.line([[164, 0], [164, 240]], { sw: 2, strokeStyle: "dashed" });
    k.line([[24, 120], [304, 120]], { sw: 2, strokeStyle: "dashed" });
    k.text("Q1", 94, 60, { size: 16, color: C.ink });
    k.text("Q2", 234, 60, { size: 16, color: C.ink });
    k.text("Q3", 94, 180, { size: 16, color: C.ink });
    k.text("Q4", 234, 180, { size: 16, color: C.ink });
    k.text("Y", 8, 120, { size: 15, color: C.muted });
    k.text("X axis", 164, 256, { size: 15, color: C.muted });
  }],

  ["Diagram · T-chart (pros & cons)", (k) => {
    k.rect(0, 0, 140, 38, { fill: C.green, sw: 2 });
    k.rect(140, 0, 140, 38, { fill: C.coral, sw: 2 });
    k.text("Pros", 70, 19, { size: 17, color: C.ink });
    k.text("Cons", 210, 19, { size: 17, color: C.ink });
    k.line([[140, 38], [140, 186]], { sw: 2, stroke: C.ink });
    k.line([[0, 38], [280, 38]], { sw: 2, stroke: C.ink });
    for (let i = 0; i < 3; i++) {
      const y = 70 + i * 40;
      k.text("+", 18, y, { size: 16, color: C.teal });
      k.line([[32, y + 4], [124, y + 4]], { sw: 1, stroke: C.muted });
      k.text("−", 158, y, { size: 16, color: C.redInk });
      k.line([[172, y + 4], [264, y + 4]], { sw: 1, stroke: C.muted });
    }
  }],

  ["Diagram · Stairs", (k) => {
    k.poly([
      [0, 160], [0, 124], [52, 124], [52, 88], [104, 88],
      [104, 52], [156, 52], [156, 16], [212, 16], [212, 160],
    ], { fill: C.sand, sw: 2 });
    k.arrow([[16, 100], [144, 14]], { sw: 2, stroke: C.teal });
    k.text("Progress", 64, 34, { size: 16, color: C.teal });
  }],

  ["Diagram · Mountain with flag", (k) => {
    // Background secondary peak
    k.poly([[120, 168], [186, 68], [248, 168]], { fill: C.blue, sw: 2 });
    // Main peak
    k.poly([[0, 168], [102, 26], [198, 168]], { fill: C.sand, sw: 2 });
    // Snow cap
    k.poly([[74, 65], [102, 26], [128, 65], [112, 58], [100, 68], [88, 58]], { fill: C.paper, sw: 1 });
    // Flag at summit
    k.line([[102, 26], [102, 0]], { sw: 2, stroke: C.ink });
    k.poly([[102, 0], [142, 10], [102, 20]], { fill: C.coral, sw: 2 });
    k.text("Goal", 172, 12, { size: 15, color: C.redInk });
  }],

  ["Diagram · Path with signpost", (k) => {
    // Winding path
    k.line([[96, 190], [116, 152], [86, 118], [102, 88]], { curved: true, sw: 2, stroke: C.muted });
    k.line([[116, 190], [136, 152], [106, 118], [112, 88]], { curved: true, sw: 2, stroke: C.muted });
    // Wooden post
    k.rect(100, 10, 14, 126, { fill: C.sand, sw: 2, sharp: true });
    // Right sign board
    k.poly([[100, 22], [202, 22], [218, 38], [202, 54], [100, 54]], { fill: C.green, sw: 2 });
    k.text("Path A", 156, 38, { size: 15, color: C.ink });
    // Left sign board
    k.poly([[114, 64], [16, 64], [0, 80], [16, 96], [114, 96]], { fill: C.yellow, sw: 2 });
    k.text("Path B", 60, 80, { size: 15, color: C.ink });
  }],

  ["Diagram · Balance scale", (k) => {
    // Base + upright pillar
    k.poly([[68, 160], [152, 160], [138, 144], [82, 144]], { fill: C.sand, sw: 2 });
    k.line([[110, 144], [110, 22]], { sw: 2 });
    k.circle(110, 20, 8, { fill: C.yellow, sw: 2 });
    // Beam
    k.line([[28, 36], [192, 36]], { sw: 2 });
    // Left strings + pan
    k.line([[32, 36], [12, 98]], { sw: 1 });
    k.line([[32, 36], [52, 98]], { sw: 1 });
    k.poly([[4, 98], [60, 98], [50, 116], [14, 116]], { fill: C.blue, sw: 2 });
    // Right strings + pan
    k.line([[188, 36], [168, 98]], { sw: 1 });
    k.line([[188, 36], [208, 98]], { sw: 1 });
    k.poly([[160, 98], [216, 98], [206, 116], [170, 116]], { fill: C.green, sw: 2 });
  }],

  ["Diagram · Tree with roots", (k) => {
    // Canopy
    k.poly(cloudPts(110, 58, 72, 46, 9), { fill: C.green, sw: 2, curved: true });
    // Trunk
    k.poly([[96, 96], [124, 96], [130, 152], [90, 152]], { fill: C.sand, sw: 2 });
    // Ground line
    k.line([[10, 152], [210, 152]], { sw: 2, strokeStyle: "dashed", stroke: C.subtle });
    // Branching roots below ground
    k.line([[102, 152], [86, 182], [58, 202]], { curved: true, sw: 2, stroke: C.subtle });
    k.line([[110, 152], [110, 188], [102, 212]], { curved: true, sw: 2, stroke: C.subtle });
    k.line([[118, 152], [138, 182], [164, 204]], { curved: true, sw: 2, stroke: C.subtle });
    k.text("Results", 110, 58, { size: 16, color: C.ink });
    k.text("Roots", 174, 178, { size: 14, color: C.muted });
  }],
];

// ============================================================================
// 5. PEOPLE (5 items)
// ============================================================================

const PEOPLE_ITEMS = [
  ["People · Standing figure", (k) => {
    k.person(40, 0, 1.15, { fill: C.blue });
  }],

  ["People · Thinking figure", (k) => {
    k.person(42, 54, 1.05, { fill: C.sand, pose: "thinking" });
    k.circle(92, 56, 4, { fill: C.paper, sw: 1 });
    k.circle(104, 44, 6.5, { fill: C.paper, sw: 2 });
    k.poly(cloudPts(134, 24, 30, 20, 7), { fill: C.yellow, sw: 2, curved: true });
    k.text("?", 134, 24, { size: 18, color: C.ink });
  }],

  ["People · Two talking", (k) => {
    k.person(36, 46, 0.95, { fill: C.blue });
    k.person(144, 46, 0.95, { fill: C.green });
    // Small conversation bubbles between them
    k.poly([[42, 0], [104, 0], [104, 30], [72, 30], [58, 42], [62, 30], [42, 30]], { fill: C.paper, sw: 2 });
    k.line([[54, 12], [90, 12]], { sw: 1, stroke: C.muted });
    k.line([[54, 20], [82, 20]], { sw: 1, stroke: C.muted });
    k.poly([[112, 12], [174, 12], [174, 42], [156, 42], [160, 52], [144, 42], [112, 42]], { fill: C.yellow, sw: 2 });
    k.line([[124, 24], [160, 24]], { sw: 1, stroke: C.subtle });
    k.line([[124, 32], [152, 32]], { sw: 1, stroke: C.subtle });
  }],

  ["People · Small group", (k) => {
    // Side figures slightly smaller behind the center figure
    k.person(34, 16, 0.85, { fill: C.sand });
    k.person(136, 16, 0.85, { fill: C.green });
    k.person(85, 0, 1.0, { fill: C.blue });
  }],

  ["People · Four emotion faces", (k) => {
    k.face(36, 36, 28, "happy", C.green);
    k.face(114, 36, 28, "neutral", C.sand);
    k.face(36, 114, 28, "sad", C.blue);
    k.face(114, 114, 28, "surprised", C.yellow);
  }],
];

// ============================================================================
// 6. ICONS (24 items)
// ============================================================================

const ICON_ITEMS = [
  ["Icon · Lightbulb", (k) => {
    // Radiating rays
    const rays = [
      [[56, 0], [56, 12]], [[16, 16], [24, 24]], [[96, 16], [88, 24]],
      [[0, 54], [12, 54]], [[100, 54], [112, 54]],
    ];
    for (const r of rays) k.line(r, { sw: 2, stroke: C.amberInk });
    // Bulb glass
    const bulb = [
      ...arcPts(56, 54, 32, 32, Math.PI * 0.72, Math.PI * 2.28, 16),
      [70, 96], [42, 96],
    ];
    k.poly(bulb, { fill: C.yellow, sw: 2, curved: true });
    // Filament
    k.line([[48, 86], [52, 64], [56, 70], [60, 64], [64, 86]], { sw: 1, stroke: C.amberInk });
    // Screw base
    k.rect(42, 96, 28, 16, { fill: C.sand, sw: 2 });
    k.line([[44, 104], [68, 104]], { sw: 1 });
    k.line([[48, 116], [64, 116]], { sw: 2 });
  }],

  ["Icon · Brain", (k) => {
    // Left hemisphere
    const left = [
      [56, 16], [42, 8], [22, 14], [14, 30], [6, 44], [12, 62],
      [10, 80], [26, 94], [44, 96], [56, 86],
    ];
    // Right hemisphere
    const right = left.map(([x, y]) => [112 - x, y]);
    k.poly(left, { fill: C.coral, sw: 2, curved: true });
    k.poly(right, { fill: C.coral, sw: 2, curved: true });
    // Fold lines
    k.line([[24, 38], [42, 34], [48, 48]], { curved: true, sw: 1 });
    k.line([[20, 66], [38, 62], [46, 74]], { curved: true, sw: 1 });
    k.line([[88, 38], [70, 34], [64, 48]], { curved: true, sw: 1 });
    k.line([[92, 66], [74, 62], [66, 74]], { curved: true, sw: 1 });
  }],

  ["Icon · Heart", (k) => {
    const pts = [
      ...cubicPts([50, 26], [38, 0], [0, 4], [0, 36], 8),
      ...cubicPts([0, 36], [0, 64], [28, 80], [50, 98], 8).slice(1),
      ...cubicPts([50, 98], [72, 80], [100, 64], [100, 36], 8).slice(1),
      ...cubicPts([100, 36], [100, 4], [62, 0], [50, 26], 8).slice(1),
    ];
    k.poly(pts, { fill: C.coral, sw: 2, curved: true });
  }],

  ["Icon · Eye", (k) => {
    const lid = [
      ...cubicPts([0, 36], [28, 0], [84, 0], [112, 36], 8),
      ...cubicPts([112, 36], [84, 72], [28, 72], [0, 36], 8).slice(1),
    ];
    k.poly(lid, { fill: C.paper, sw: 2, curved: true });
    k.circle(56, 36, 20, { fill: C.blue, sw: 2 });
    k.circle(56, 36, 8, { fill: C.ink, sw: 1 });
    k.circle(50, 30, 3, { fill: C.paper, stroke: C.paper, sw: 1 });
  }],

  ["Icon · Key", (k) => {
    k.circle(28, 32, 24, { fill: C.yellow, sw: 2 });
    k.circle(24, 32, 8, { fill: C.paper, sw: 2 });
    k.line([[52, 32], [116, 32]], { sw: 2 });
    k.line([[86, 32], [86, 48]], { sw: 2 });
    k.line([[104, 32], [104, 52]], { sw: 2 });
  }],

  ["Icon · Target", (k) => {
    k.circle(50, 58, 46, { fill: C.coral, sw: 2 });
    k.circle(50, 58, 30, { fill: C.paper, sw: 2 });
    k.circle(50, 58, 14, { fill: C.coral, sw: 2 });
    k.circle(50, 58, 4, { fill: C.ink, sw: 1 });
    // Dart flying into bullseye with feathered tail fletching
    k.arrow([[106, 4], [55, 53]], { sw: 2, stroke: C.ink });
    k.poly([[94, 2], [106, 4], [98, 12], [88, 10]], { fill: C.teal, sw: 1 });
    k.poly([[108, 16], [106, 4], [98, 12], [100, 22]], { fill: C.teal, sw: 1 });
  }],

  ["Icon · Compass", (k) => {
    k.circle(52, 52, 48, { fill: C.paper, sw: 2 });
    k.circle(52, 52, 40, { fill: C.none, sw: 1, stroke: C.muted });
    // Cardinal ticks
    k.line([[52, 6], [52, 14]], { sw: 2 });
    k.line([[52, 90], [52, 98]], { sw: 1 });
    k.line([[6, 52], [14, 52]], { sw: 1 });
    k.line([[90, 52], [98, 52]], { sw: 1 });
    // Needle (north coral, south blue)
    k.poly([[52, 18], [62, 52], [42, 52]], { fill: C.coral, sw: 2 });
    k.poly([[42, 52], [62, 52], [52, 86]], { fill: C.blue, sw: 2 });
    k.circle(52, 52, 4, { fill: C.ink, sw: 1 });
  }],

  ["Icon · Hourglass", (k) => {
    k.rect(8, 0, 68, 10, { fill: C.sand, sw: 2 });
    k.rect(8, 102, 68, 10, { fill: C.sand, sw: 2 });
    // Glass outline
    k.poly([[16, 10], [68, 10], [42, 56], [68, 102], [16, 102], [42, 56]], { fill: C.paper, sw: 2 });
    // Upper sand remaining + lower sand pile
    k.poly([[26, 26], [58, 26], [42, 52]], { fill: C.yellow, sw: 1 });
    k.poly([[42, 74], [62, 100], [22, 100]], { fill: C.yellow, sw: 1 });
    k.line([[42, 56], [42, 74]], { sw: 1, stroke: C.amberInk, strokeStyle: "dotted" });
  }],

  ["Icon · Gear", (k) => {
    k.poly(gearPts(52, 52, 48, 35, 8), { fill: C.sand, sw: 2 });
    k.circle(52, 52, 18, { fill: C.paper, sw: 2 });
  }],

  ["Icon · Magnifier", (k) => {
    k.circle(40, 40, 34, { fill: C.blue, opacity: 70, sw: 2 });
    k.line(arcPts(40, 40, 22, 22, -Math.PI * 0.8, -Math.PI * 0.35, 6), { curved: true, sw: 2, stroke: C.paper });
    k.line([[64, 64], [100, 100]], { sw: 4, stroke: C.ink });
  }],

  ["Icon · Warning", (k) => {
    k.poly([[52, 4], [102, 92], [2, 92]], { fill: C.yellow, sw: 2 });
    k.line([[52, 32], [52, 64]], { sw: 3, stroke: C.ink });
    k.circle(52, 78, 4, { fill: C.ink, sw: 1 });
  }],

  ["Icon · Check", (k) => {
    k.circle(44, 44, 40, { fill: C.green, sw: 2 });
    k.line([[24, 46], [38, 60], [66, 28]], { sw: 3, stroke: C.teal });
  }],

  ["Icon · Cross", (k) => {
    k.circle(44, 44, 40, { fill: C.coral, sw: 2 });
    k.line([[28, 28], [60, 60]], { sw: 3, stroke: C.redInk });
    k.line([[60, 28], [28, 60]], { sw: 3, stroke: C.redInk });
  }],

  ["Icon · Question mark", (k) => {
    k.circle(44, 44, 40, { fill: C.blue, sw: 2 });
    const hook = [
      ...arcPts(44, 34, 14, 13, Math.PI * 1.05, Math.PI * 2.25, 10),
      [44, 50], [44, 56],
    ];
    k.line(hook, { curved: true, sw: 3, stroke: C.ink });
    k.circle(44, 67, 3.5, { fill: C.ink, sw: 1 });
  }],

  ["Icon · Star", (k) => {
    k.poly(starPts(48, 50, 46, 20, 5), { fill: C.yellow, sw: 2 });
  }],

  ["Icon · Stack of books", (k) => {
    // Bottom book
    k.rect(0, 68, 106, 26, { fill: C.blue, sw: 2 });
    k.line([[14, 68], [14, 94]], { sw: 1 });
    k.line([[90, 77], [104, 77]], { sw: 1 });
    k.line([[90, 85], [104, 85]], { sw: 1 });
    // Middle book
    k.rect(10, 40, 102, 26, { fill: C.green, sw: 2 });
    k.line([[24, 40], [24, 66]], { sw: 1 });
    k.line([[96, 49], [110, 49]], { sw: 1 });
    k.line([[96, 57], [110, 57]], { sw: 1 });
    // Top book
    k.rect(4, 12, 98, 26, { fill: C.coral, sw: 2 });
    k.line([[18, 12], [18, 38]], { sw: 1 });
    k.line([[86, 21], [100, 21]], { sw: 1 });
    k.line([[86, 29], [100, 29]], { sw: 1 });
  }],

  ["Icon · Open book", (k) => {
    // Left page
    k.poly([[4, 14], [32, 6], [62, 16], [62, 84], [32, 74], [4, 82]], { fill: C.paper, sw: 2, curved: true });
    // Right page
    k.poly([[62, 16], [92, 6], [120, 14], [120, 82], [92, 74], [62, 84]], { fill: C.paper, sw: 2, curved: true });
    // Text lines
    for (const dy of [28, 42, 56]) {
      k.line([[16, dy], [50, dy + 2]], { sw: 1, stroke: C.muted });
      k.line([[74, dy + 2], [108, dy]], { sw: 1, stroke: C.muted });
    }
    // Spine shadow
    k.line([[62, 16], [62, 86]], { sw: 2, stroke: C.ink });
  }],

  ["Icon · Pen", (k) => {
    // Angled pen body
    k.poly([[26, 74], [86, 14], [102, 30], [42, 90]], { fill: C.yellow, sw: 2 });
    // Eraser / cap
    k.poly([[86, 14], [98, 2], [114, 18], [102, 30]], { fill: C.coral, sw: 2 });
    // Tip
    k.poly([[26, 74], [42, 90], [10, 106]], { fill: C.sand, sw: 2 });
    k.poly([[16, 94], [22, 100], [10, 106]], { fill: C.ink, sw: 1 });
  }],

  ["Icon · Flag", (k) => {
    k.line([[12, 0], [12, 108]], { sw: 2, stroke: C.ink });
    k.circle(12, 4, 4, { fill: C.yellow, sw: 1 });
    k.poly([[12, 10], [48, 4], [88, 16], [88, 56], [48, 44], [12, 52]], { fill: C.coral, sw: 2, curved: true });
  }],

  ["Icon · Rocket", (k) => {
    // Flame
    k.poly([[36, 94], [52, 94], [44, 118]], { fill: C.yellow, sw: 2 });
    // Side fins
    k.poly([[24, 68], [6, 96], [28, 92]], { fill: C.coral, sw: 2 });
    k.poly([[64, 68], [82, 96], [60, 92]], { fill: C.coral, sw: 2 });
    // Body
    k.poly([
      [44, 0], [64, 28], [66, 74], [58, 94], [30, 94], [22, 74], [24, 28],
    ], { fill: C.paper, sw: 2, curved: true });
    // Porthole window
    k.circle(44, 46, 11, { fill: C.blue, sw: 2 });
  }],

  ["Icon · Anchor", (k) => {
    k.circle(48, 14, 10, { fill: C.yellow, sw: 2 });
    k.line([[24, 38], [72, 38]], { sw: 2 });
    k.line([[48, 24], [48, 96]], { sw: 2 });
    // Curved flukes
    k.line(arcPts(48, 60, 38, 36, 0.25, Math.PI - 0.25, 12), { curved: true, sw: 2 });
    k.poly([[12, 66], [4, 78], [20, 76]], { fill: C.blue, sw: 2 });
    k.poly([[84, 66], [92, 78], [76, 76]], { fill: C.blue, sw: 2 });
  }],

  ["Icon · Puzzle piece", (k) => {
    // Classic jigsaw piece with rounded top & right tabs and bottom socket
    const pts = [
      [0, 24], [32, 24],
      ...arcPts(45, 13, 14, 13, Math.PI * 0.72, Math.PI * 2.28, 10),
      [58, 24], [90, 24], [90, 52],
      ...arcPts(101, 65, 13, 14, -Math.PI * 0.78, Math.PI * 0.78, 10),
      [90, 78], [90, 108], [58, 108],
      ...arcPts(45, 97, 14, 13, Math.PI * 0.28, -Math.PI * 1.28, 10),
      [32, 108], [0, 108],
    ];
    k.poly(pts, { fill: C.blue, sw: 2 });
  }],

  ["Icon · Chain link", (k) => {
    // Two interlocking angled rounded rectangles
    k.rect(8, 28, 64, 34, { fill: C.none, sw: 3, stroke: C.ink, angle: -0.55 });
    k.rect(42, 16, 64, 34, { fill: C.none, sw: 3, stroke: C.teal, angle: -0.55 });
  }],

  ["Icon · Seedling", (k) => {
    // Soil mound
    k.poly(arcPts(50, 96, 42, 16, Math.PI, Math.PI * 2, 10), { fill: C.sand, sw: 2, curved: true });
    // Stem
    k.line([[50, 82], [50, 44]], { curved: true, sw: 2, stroke: C.teal });
    // Left leaf
    k.poly([
      ...cubicPts([50, 52], [32, 22], [4, 24], [8, 48], 6),
      ...cubicPts([8, 48], [18, 62], [38, 60], [50, 52], 6).slice(1),
    ], { fill: C.green, sw: 2, curved: true });
    // Right leaf
    k.poly([
      ...cubicPts([50, 44], [64, 14], [94, 14], [90, 38], 6),
      ...cubicPts([90, 38], [82, 54], [62, 52], [50, 44], 6).slice(1),
    ], { fill: C.green, sw: 2, curved: true });
  }],
];

const DEFINITIONS = [
  ...BOOK_ITEMS,
  ...CONTAINER_ITEMS,
  ...CONNECTOR_ITEMS,
  ...DIAGRAM_ITEMS,
  ...PEOPLE_ITEMS,
  ...ICON_ITEMS,
];

export function starterLibraryItems() {
  return DEFINITIONS.map(([name, buildFn]) => finalizeItem(name, buildFn));
}
