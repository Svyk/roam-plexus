// A small reader for well-formed SVG plus path data, transform, colour and style parsing. Pure: no DOM.
// Malformed input gives { error }, never a throw.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return Object.hasOwn(ENTITIES, body.toLowerCase()) ? ENTITIES[body.toLowerCase()] : m;
  });
}

const NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y;
const SPACE = /\s*/y;

// Element tree { name, attrs, children, text? }. Only <title> keeps its text.
export function parseXml(input) {
  const src = String(input ?? "");
  let i = 0;
  const fail = (why) => ({ error: `${why} at character ${i}` });
  const skipSpace = () => { SPACE.lastIndex = i; SPACE.exec(src); i = SPACE.lastIndex; };
  const readName = () => {
    NAME.lastIndex = i;
    const m = NAME.exec(src);
    if (!m) return null;
    i = NAME.lastIndex;
    return m[0];
  };
  const root = { name: "#root", attrs: {}, children: [] };
  const stack = [root];
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) break;
    const top = stack[stack.length - 1];
    if (top.name === "title" && lt > i) top.text = (top.text ?? "") + decodeEntities(src.slice(i, lt));
    i = lt;
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end < 0) return fail("Unclosed comment");
      i = end + 3;
    } else if (src.startsWith("<![CDATA[", i)) {
      const end = src.indexOf("]]>", i + 9);
      if (end < 0) return fail("Unclosed CDATA");
      if (top.name === "title") top.text = (top.text ?? "") + src.slice(i + 9, end);
      i = end + 3;
    } else if (src.startsWith("<?", i)) {
      const end = src.indexOf("?>", i + 2);
      if (end < 0) return fail("Unclosed declaration");
      i = end + 2;
    } else if (src.startsWith("<!", i)) {
      // Doctype, possibly with an internal subset in brackets.
      let depth = 0;
      let j = i + 2;
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      if (j >= src.length) return fail("Unclosed doctype");
      i = j + 1;
    } else if (src[i + 1] === "/") {
      i += 2;
      const name = readName();
      skipSpace();
      if (!name || src[i] !== ">") return fail("Bad closing tag");
      i++;
      if (stack.length < 2 || top.name !== name) return fail(`Unexpected </${name}>`);
      stack.pop();
    } else {
      i++;
      const name = readName();
      if (!name) return fail("Bad tag");
      const node = { name, attrs: {}, children: [] };
      for (;;) {
        const before = i;
        skipSpace();
        if (src[i] === "/" && src[i + 1] === ">") { i += 2; top.children.push(node); break; }
        if (src[i] === ">") { i++; top.children.push(node); stack.push(node); break; }
        if (i === before && i < src.length) return fail("Expected space between attributes");
        const key = readName();
        if (!key) return fail("Bad attribute");
        skipSpace();
        if (src[i] !== "=") return fail(`Attribute ${key} has no value`);
        i++;
        skipSpace();
        const q = src[i];
        if (q !== "\"" && q !== "'") return fail(`Attribute ${key} is not quoted`);
        const end = src.indexOf(q, i + 1);
        if (end < 0) return fail("Unclosed attribute value");
        node.attrs[key] = decodeEntities(src.slice(i + 1, end));
        i = end + 1;
      }
    }
  }
  if (stack.length > 1) return { error: `Unclosed <${stack[stack.length - 1].name}>` };
  const svg = root.children.find((n) => localName(n.name) === "svg");
  if (!svg) return { error: "No <svg> element found" };
  return { root: svg };
}

export const localName = (name) => String(name).replace(/^.*:/, "");

// ---------- numbers ----------

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const SEP = /[\s,]*/y;

export function parseNumberList(str) {
  const s = String(str ?? "");
  const out = [];
  let i = 0;
  for (;;) {
    SEP.lastIndex = i; SEP.exec(s); i = SEP.lastIndex;
    if (i >= s.length) break;
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(s);
    if (!m) break;
    out.push(Number(m[0]));
    i = NUMBER.lastIndex;
  }
  return out;
}

export function parsePoints(str) {
  const nums = parseNumberList(str);
  const pts = [];
  for (let k = 0; k + 1 < nums.length; k += 2) pts.push([nums[k], nums[k + 1]]);
  return pts;
}

// px value of a length; units are treated as px; percentages and junk give fallback.
export function parseLength(str, fallback = null) {
  if (str == null) return fallback;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|em|ex|mm|cm|in|pc)?\s*$/i.exec(String(str));
  if (!m) return fallback;
  const v = Number(m[1]);
  const unit = (m[2] || "px").toLowerCase();
  const k = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16, ex: 8 }[unit];
  return Number.isFinite(v * k) ? v * k : fallback;
}

// ---------- path data ----------

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

// Absolute subpaths: { start: [x, y], segs, closed }. Segments: ["L", x, y], ["C", x1, y1, x2, y2, x, y],
// ["Q", x1, y1, x, y], ["A", rx, ry, rot, large, sweep, x, y]. S, T, H, V and relative forms are resolved.
// A syntax error stops the parse; what came before is kept and `error` says where.
export function parsePathData(d) {
  const s = String(d ?? "");
  let i = 0;
  const subpaths = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  let prevCmd = "";
  let lastCtrl = null;
  let error = null;
  const skip = () => { SEP.lastIndex = i; SEP.exec(s); i = SEP.lastIndex; };
  const num = () => {
    skip();
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(s);
    if (!m) return null;
    i = NUMBER.lastIndex;
    return Number(m[0]);
  };
  const flag = () => {
    skip();
    const c = s[i];
    if (c !== "0" && c !== "1") return null;
    i++;
    return c === "1" ? 1 : 0;
  };
  const ensure = () => {
    if (!cur) { cur = { start: [x, y], segs: [], closed: false }; subpaths.push(cur); }
  };
  let cmd = null;
  for (;;) {
    skip();
    if (i >= s.length) break;
    const c = s[i];
    if (/[A-Za-z]/.test(c)) {
      if (!(c.toUpperCase() in ARGS)) { error = `Unknown path command ${c}`; break; }
      cmd = c;
      i++;
    } else if (!cmd || cmd === "Z" || cmd === "z") {
      error = "Path data must start with a command"; break;
    } else if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    if (up === "Z") {
      if (cur) { cur.closed = true; x = sx; y = sy; cur = null; }
      prevCmd = "Z"; lastCtrl = null;
      continue;
    }
    if (!subpaths.length && up !== "M") { error = "Path data must start with M"; break; }
    const vals = [];
    for (let k = 0; k < ARGS[up]; k++) {
      const v = up === "A" && (k === 3 || k === 4) ? flag() : num();
      if (v == null || !Number.isFinite(v)) { error = `Bad ${cmd} arguments`; break; }
      vals.push(v);
    }
    if (error) break;
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    if (up === "M") {
      x = vals[0] + ox; y = vals[1] + oy; sx = x; sy = y;
      cur = { start: [x, y], segs: [], closed: false };
      subpaths.push(cur);
      lastCtrl = null;
    } else {
      ensure();
      if (up === "L") { x = vals[0] + ox; y = vals[1] + oy; cur.segs.push(["L", x, y]); lastCtrl = null; }
      else if (up === "H") { x = vals[0] + ox; cur.segs.push(["L", x, y]); lastCtrl = null; }
      else if (up === "V") { y = vals[0] + oy; cur.segs.push(["L", x, y]); lastCtrl = null; }
      else if (up === "C" || up === "S") {
        let x1, y1, k = 0;
        if (up === "C") { x1 = vals[0] + ox; y1 = vals[1] + oy; k = 2; }
        else if (lastCtrl && (prevCmd === "C" || prevCmd === "S")) { x1 = 2 * x - lastCtrl[0]; y1 = 2 * y - lastCtrl[1]; }
        else { x1 = x; y1 = y; }
        const x2 = vals[k] + ox, y2 = vals[k + 1] + oy, ex = vals[k + 2] + ox, ey = vals[k + 3] + oy;
        cur.segs.push(["C", x1, y1, x2, y2, ex, ey]);
        lastCtrl = [x2, y2]; x = ex; y = ey;
      } else if (up === "Q" || up === "T") {
        let x1, y1;
        if (up === "Q") { x1 = vals[0] + ox; y1 = vals[1] + oy; }
        else if (lastCtrl && (prevCmd === "Q" || prevCmd === "T")) { x1 = 2 * x - lastCtrl[0]; y1 = 2 * y - lastCtrl[1]; }
        else { x1 = x; y1 = y; }
        const k = up === "Q" ? 2 : 0;
        const ex = vals[k] + ox, ey = vals[k + 1] + oy;
        cur.segs.push(["Q", x1, y1, ex, ey]);
        lastCtrl = [x1, y1]; x = ex; y = ey;
      } else if (up === "A") {
        const ex = vals[5] + ox, ey = vals[6] + oy;
        cur.segs.push(["A", vals[0], vals[1], vals[2], vals[3], vals[4], ex, ey]);
        x = ex; y = ey; lastCtrl = null;
      }
    }
    prevCmd = up;
  }
  return error ? { subpaths, error } : { subpaths };
}

// ---------- transforms ----------

export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

// multiply(a, b) maps p to a(b(p)): b applies first.
export function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export const applyMatrix = (m, [px, py]) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]];

export const translateMatrix = (tx, ty) => [1, 0, 0, 1, tx, ty];
export const scaleMatrix = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];

// SVG transform list to one matrix. Unknown or broken parts give { error } with the matrix read so far.
export function parseTransform(str) {
  let m = [...IDENTITY];
  const s = String(str ?? "").trim();
  if (!s) return { matrix: m };
  const re = /\s*,?\s*([a-zA-Z]+)\s*\(([^)]*)\)/y;
  let i = 0;
  while (i < s.length) {
    re.lastIndex = i;
    const hit = re.exec(s);
    if (!hit) {
      if (/^[\s,]*$/.test(s.slice(i))) break;
      return { matrix: m, error: "Bad transform" };
    }
    i = re.lastIndex;
    const a = parseNumberList(hit[2]);
    let t = null;
    const deg = Math.PI / 180;
    switch (hit[1]) {
      case "matrix": if (a.length === 6) t = a; break;
      case "translate": if (a.length >= 1) t = [1, 0, 0, 1, a[0], a[1] ?? 0]; break;
      case "scale": if (a.length >= 1) t = [a[0], 0, 0, a[1] ?? a[0], 0, 0]; break;
      case "rotate": if (a.length >= 1) {
        const c = Math.cos(a[0] * deg), sn = Math.sin(a[0] * deg);
        t = [c, sn, -sn, c, 0, 0];
        if (a.length >= 3) t = multiply(multiply(translateMatrix(a[1], a[2]), t), translateMatrix(-a[1], -a[2]));
      } break;
      case "skewX": if (a.length >= 1) t = [1, 0, Math.tan(a[0] * deg), 1, 0, 0]; break;
      case "skewY": if (a.length >= 1) t = [1, Math.tan(a[0] * deg), 0, 1, 0, 0]; break;
      default: break;
    }
    if (!t || !t.every(Number.isFinite)) return { matrix: m, error: `Bad transform ${hit[1]}` };
    m = multiply(m, t);
  }
  return { matrix: m };
}

// ---------- colours and style ----------

const NAMED = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00",
  cyan: "#00ffff", aqua: "#00ffff", magenta: "#ff00ff", fuchsia: "#ff00ff", gray: "#808080", grey: "#808080",
  silver: "#c0c0c0", maroon: "#800000", olive: "#808000", lime: "#00ff00", teal: "#008080", navy: "#000080",
  purple: "#800080", orange: "#ffa500", pink: "#ffc0cb", brown: "#a52a2a", gold: "#ffd700", indigo: "#4b0082",
  violet: "#ee82ee", darkgray: "#a9a9a9", darkgrey: "#a9a9a9", lightgray: "#d3d3d3", lightgrey: "#d3d3d3",
  darkblue: "#00008b", darkgreen: "#006400", darkred: "#8b0000", lightblue: "#add8e6", lightgreen: "#90ee90",
  steelblue: "#4682b4", tomato: "#ff6347", coral: "#ff7f50", salmon: "#fa8072", crimson: "#dc143c",
  dodgerblue: "#1e90ff", skyblue: "#87ceeb", slategray: "#708090", slategrey: "#708090", whitesmoke: "#f5f5f5",
  beige: "#f5f5dc", ivory: "#fffff0", khaki: "#f0e68c", lavender: "#e6e6fa", tan: "#d2b48c", turquoise: "#40e0d0",
};

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

// { color: "#rrggbb", alpha } | { none: true } | { current: true } | { url: true, fallback } | null (unreadable).
export function parseColor(str) {
  const s = String(str ?? "").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === "none" || low === "transparent") return { none: true };
  if (low === "currentcolor") return { current: true };
  if (low.startsWith("url(")) {
    const rest = s.slice(s.indexOf(")") + 1).trim();
    return { url: true, fallback: rest ? parseColor(rest) : null };
  }
  if (Object.hasOwn(NAMED, low)) return { color: NAMED[low], alpha: 1 };
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return { color: `#${h.slice(0, 6).toLowerCase()}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
  }
  m = /^rgba?\(([^)]*)\)$/i.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const ch = parts.slice(0, 3).map((p) => (p.endsWith("%") ? (parseFloat(p) * 255) / 100 : parseFloat(p)));
    if (!ch.every(Number.isFinite)) return null;
    let alpha = 1;
    if (parts[3] != null) {
      alpha = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      if (!Number.isFinite(alpha)) alpha = 1;
    }
    return { color: `#${ch.map(hex2).join("")}`, alpha: Math.max(0, Math.min(1, alpha)) };
  }
  return null;
}

// Inline style="a: b; c: d" to { a: "b", c: "d" }.
export function parseStyle(str) {
  const out = {};
  for (const part of String(str ?? "").split(";")) {
    const k = part.indexOf(":");
    if (k < 0) continue;
    const key = part.slice(0, k).trim().toLowerCase();
    const val = part.slice(k + 1).replace(/!important/i, "").trim();
    if (key && val) out[key] = val;
  }
  return out;
}
