// Vendored from Plexus Diagram: src/model/ink.js at commit cf17ee58598147f6436b194b2103514fd3295c39
// (branch feat/poster-lift): inkToExcalidrawElements and only the helpers it calls (defaultId, r1, clamp01, finite,
// inkColor, inkWidth, the Excalidraw hex lookup). PALETTE below is the 10 names of Diagram's src/model/schema.js.
// Keep the function bodies byte for byte; a needed change goes back to Diagram.

const PALETTE = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink"];
export const INK_DEFAULT_PRESSURE = 0.5;
const INK_WIDTHS = Object.freeze({ thin: 2, medium: 4, thick: 8 });
export const INK_DEFAULT_WIDTH = INK_WIDTHS.medium;
const MIN_WIDTH = 0.5;
const MAX_WIDTH = 64;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const clamp01 = (n) => (finite(n) ? Math.max(0, Math.min(1, n)) : INK_DEFAULT_PRESSURE);
const r1 = (n) => Math.round(n * 10) / 10;

// Palette name, lowercase #rrggbb, or "" (the board's text colour).
export function inkColor(v) {
  if (PALETTE.includes(v)) return v;
  if (typeof v === "string" && /^#[0-9a-f]{6}$/.test(v.trim().toLowerCase())) return v.trim().toLowerCase();
  return "";
}

export function inkWidth(v) {
  return finite(v) ? Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, r1(v))) : INK_DEFAULT_WIDTH;
}


const EXCALIDRAW_HEX = {
  gray: "#6b7280", red: "#dc2626", orange: "#ea580c", yellow: "#ca8a04", green: "#16a34a",
  teal: "#0d9488", blue: "#2563eb", indigo: "#4f46e5", purple: "#9333ea", pink: "#db2777",
};
export const inkHex = (color) => EXCALIDRAW_HEX[color] || inkColor(color) || "#1e1e1e";

const ID_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const defaultId = (rand) => {
  let s = "";
  for (let i = 0; i < 20; i += 1) s += ID_CHARS[Math.floor(rand() * ID_CHARS.length)];
  return s;
};

// Excalidraw freedraw elements, one per stroke, with real pressures. Coordinates stay in world units: roam-plexus
// places pasted elements itself.
export function inkToExcalidrawElements(strokes, { color = "", width = INK_DEFAULT_WIDTH, now = Date.now(), random = Math.random, id = null } = {}) {
  const makeId = typeof id === "function" ? id : () => defaultId(random);
  const seed = () => Math.floor(random() * 2 ** 31);
  const out = [];
  for (const s of Array.isArray(strokes) ? strokes : []) {
    const pts = (Array.isArray(s?.points) ? s.points : []).filter((pt) => finite(pt?.x) && finite(pt?.y));
    if (!pts.length) continue;
    const x0 = pts[0].x;
    const y0 = pts[0].y;
    let minX = 0;
    let minY = 0;
    let maxX = 0;
    let maxY = 0;
    const points = pts.map((pt) => {
      const dx = r1(pt.x - x0);
      const dy = r1(pt.y - y0);
      minX = Math.min(minX, dx);
      minY = Math.min(minY, dy);
      maxX = Math.max(maxX, dx);
      maxY = Math.max(maxY, dy);
      return [dx, dy];
    });
    const pressures = pts.map((pt) => Math.round(clamp01(pt.p) * 100) / 100);
    if (points.length === 1) {
      points.push([0.1, 0.1]);
      pressures.push(pressures[0] ?? 0.5);
    }
    out.push({
      type: "freedraw",
      id: makeId(),
      x: r1(x0),
      y: r1(y0),
      width: r1(maxX - minX),
      height: r1(maxY - minY),
      angle: 0,
      strokeColor: inkHex(color),
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: Math.max(1, Math.round(inkWidth(finite(s?.width) ? s.width : width) / 2)),
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed: seed(),
      version: 1,
      versionNonce: seed(),
      isDeleted: false,
      boundElements: null,
      updated: now,
      link: null,
      locked: false,
      points,
      pressures,
      simulatePressure: false,
      lastCommittedPoint: null,
    });
  }
  return out;
}
