// Formula ink per canvas theme. In the dark theme Excalidraw shows every stroke through the CSS filter
// invert(93%) hue-rotate(180deg), but an image keeps its pixels. inkFor puts a colour through the same filter maths, so a
// formula image drawn with inkFor(colour, "dark") looks exactly like a stroke of that colour. Pure.
const INVERT = 0.93;
// The hue-rotate(180deg) matrix of the CSS Filter Effects spec (cos = -1, sin = 0), applied to sRGB values as CSS does.
const HUE_180 = [
  [-0.574, 1.43, 0.144],
  [0.426, 0.43, 0.144],
  [0.426, 1.43, -0.856],
];

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const hex2 = (v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");

// { r, g, b, a } in 0..1 for "#rgb", "#rrggbb", "#rrggbbaa", "rgb(...)", "rgba(...)" and "transparent"; null otherwise.
export function parseColor(value) {
  const c = String(value ?? "").trim().toLowerCase();
  if (c === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) {
    const [r, g, b] = m[1].split("").map((d) => parseInt(d + d, 16) / 255);
    return { r, g, b, a: 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(c);
  if (m) {
    const n = (i) => parseInt(m[1].slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(c);
  if (m) {
    const ch = (s) => clamp01(Number(s) / 255);
    let a = 1;
    if (m[4] != null) a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    if (![m[1], m[2], m[3]].every((s) => Number.isFinite(Number(s))) || !Number.isFinite(a)) return null;
    return { r: ch(m[1]), g: ch(m[2]), b: ch(m[3]), a: clamp01(a) };
  }
  return null;
}

// "#rrggbb" for an opaque colour, "rgba(r, g, b, a)" for a translucent one, "transparent" for alpha 0.
export function formatColor({ r, g, b, a = 1 }) {
  if (a <= 0) return "transparent";
  if (a >= 1) return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  const n = (v) => Math.round(clamp01(v) * 255);
  return `rgba(${n(r)}, ${n(g)}, ${n(b)}, ${Math.round(a * 1000) / 1000})`;
}

// The colour a stroke of `color` shows on the dark canvas.
export function darkInk(color) {
  const p = parseColor(color);
  if (!p) return null;
  if (p.a <= 0) return "transparent";
  const inv = [p.r, p.g, p.b].map((v) => INVERT + v * (1 - 2 * INVERT));
  const [r, g, b] = HUE_180.map((row) => row[0] * inv[0] + row[1] * inv[1] + row[2] * inv[2]);
  return formatColor({ r, g, b, a: p.a });
}

// light: the colour as stored (normalised when it parses). dark: the colour through the canvas filter. A colour that
// does not parse comes back as it was.
export function inkFor(color, theme) {
  const p = parseColor(color);
  if (!p) return color;
  return theme === "dark" ? darkInk(color) : formatColor(p);
}

export const themeOf = (value) => (value === "dark" ? "dark" : "light");
