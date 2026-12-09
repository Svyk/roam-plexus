// Colour maths for the script API (RoamPlexus.color). Pure: no DOM, no Roam, no dependency.
// A colour is { r, g, b, a } with r, g, b in 0..255 and a in 0..1. Every function returns null for input it cannot read
// and never throws, so a bad value never reaches a scene.

const NAMES = "aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32";

const NAME_TABLE = new Map(NAMES.split(",").map((pair) => {
  const [name, hex] = pair.split(":");
  return [name, hex];
}));

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const byte = (v) => Math.round(clamp(v, 0, 255));
const round3 = (v) => Math.round(v * 1000) / 1000;

const num = (token, scale = 1) => {
  const t = String(token).trim();
  if (!t) return NaN;
  if (t.endsWith("%")) {
    const n = Number(t.slice(0, -1));
    return Number.isFinite(n) ? (n / 100) * scale : NaN;
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

function fromHex(hex) {
  const h = hex.slice(1);
  if (!/^[0-9a-f]+$/i.test(h)) return null;
  if (h.length === 3 || h.length === 4) {
    const [r, g, b, a] = h.split("").map((c) => parseInt(c + c, 16));
    return { r, g, b, a: a === undefined ? 1 : a / 255 };
  }
  if (h.length === 6 || h.length === 8) {
    const v = (i) => parseInt(h.slice(i, i + 2), 16);
    return { r: v(0), g: v(2), b: v(4), a: h.length === 8 ? v(6) / 255 : 1 };
  }
  return null;
}

function hueOf(token) {
  const t = String(token).trim().toLowerCase();
  let n;
  if (t.endsWith("turn")) n = Number(t.slice(0, -4)) * 360;
  else if (t.endsWith("rad")) n = (Number(t.slice(0, -3)) * 180) / Math.PI;
  else if (t.endsWith("grad")) n = Number(t.slice(0, -4)) * 0.9;
  else if (t.endsWith("deg")) n = Number(t.slice(0, -3));
  else n = Number(t);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : NaN;
}

export function hslToRgb(h, s, l) {
  if (![h, s, l].every(isNum)) return null;
  const hh = (((h % 360) + 360) % 360) / 360;
  const ss = clamp(s, 0, 1);
  const ll = clamp(l, 0, 1);
  if (ss === 0) {
    const v = byte(ll * 255);
    return { r: v, g: v, b: v };
  }
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
  const p = 2 * ll - q;
  const hue = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return { r: byte(hue(hh + 1 / 3) * 255), g: byte(hue(hh) * 255), b: byte(hue(hh - 1 / 3) * 255) };
}

// h in degrees 0..360, s and l in 0..1.
export function rgbToHsl(r, g, b) {
  if (![r, g, b].every(isNum)) return null;
  const rr = clamp(r, 0, 255) / 255;
  const gg = clamp(g, 0, 255) / 255;
  const bb = clamp(b, 0, 255) / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === rr) h = ((gg - bb) / d) % 6;
  else if (max === gg) h = (bb - rr) / d + 2;
  else h = (rr - gg) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s: clamp(s, 0, 1), l };
}

// Hex (3, 4, 6 or 8 digits), rgb()/rgba(), hsl()/hsla(), a CSS colour name or "transparent". Null when unreadable.
export function parseColor(input) {
  if (input && typeof input === "object" && isNum(input.r) && isNum(input.g) && isNum(input.b)) {
    return { r: byte(input.r), g: byte(input.g), b: byte(input.b), a: isNum(input.a) ? clamp(input.a, 0, 1) : 1 };
  }
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  if (!s || s.length > 64) return null;
  if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (s[0] === "#") return fromHex(s);
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(s);
  if (fn) {
    const parts = fn[2].replace(/[,/]/g, " ").split(/\s+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const a = parts.length === 4 ? clamp(num(parts[3], 1), 0, 1) : 1;
    if (!Number.isFinite(a)) return null;
    if (fn[1].startsWith("rgb")) {
      const [r, g, b] = parts.slice(0, 3).map((p) => num(p, 255));
      if (![r, g, b].every(Number.isFinite)) return null;
      return { r: byte(r), g: byte(g), b: byte(b), a };
    }
    const h = hueOf(parts[0]);
    const sat = num(parts[1], 1);
    const lig = num(parts[2], 1);
    if (![h, sat, lig].every(Number.isFinite)) return null;
    const rgb = hslToRgb(h, sat > 1 ? sat / 100 : sat, lig > 1 ? lig / 100 : lig);
    return rgb ? { ...rgb, a } : null;
  }
  const named = NAME_TABLE.get(s);
  return named ? fromHex(`#${named}`) : null;
}

const two = (n) => byte(n).toString(16).padStart(2, "0");

// "#rrggbb", or "#rrggbbaa" when the colour is not opaque.
export function toHex(input) {
  const c = parseColor(input);
  if (!c) return null;
  return `#${two(c.r)}${two(c.g)}${two(c.b)}${c.a < 1 ? two(c.a * 255) : ""}`;
}

export function toRgbString(input) {
  const c = parseColor(input);
  if (!c) return null;
  return c.a < 1 ? `rgba(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)}, ${round3(c.a)})` : `rgb(${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)})`;
}

export function toHslString(input) {
  const c = parseColor(input);
  if (!c) return null;
  const { h, s, l } = rgbToHsl(c.r, c.g, c.b);
  const body = `${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%`;
  return c.a < 1 ? `hsla(${body}, ${round3(c.a)})` : `hsl(${body})`;
}

// CSS colour name -> "#rrggbb" (null for an unknown name).
export function nameToHex(name) {
  if (typeof name !== "string") return null;
  const hex = NAME_TABLE.get(name.trim().toLowerCase());
  return hex ? `#${hex}` : null;
}

function withHsl(input, change) {
  const c = parseColor(input);
  if (!c) return null;
  const hsl = rgbToHsl(c.r, c.g, c.b);
  const next = change(hsl);
  const rgb = hslToRgb(next.h, next.s, next.l);
  return rgb ? toHex({ ...rgb, a: c.a }) : null;
}

// amount is lightness points on a 0..1 scale (0.1 = ten points lighter).
export function lighten(input, amount = 0.1) {
  if (!isNum(amount)) return null;
  return withHsl(input, (c) => ({ ...c, l: clamp(c.l + amount, 0, 1) }));
}

export function darken(input, amount = 0.1) {
  if (!isNum(amount)) return null;
  return withHsl(input, (c) => ({ ...c, l: clamp(c.l - amount, 0, 1) }));
}

export function saturate(input, amount = 0.1) {
  if (!isNum(amount)) return null;
  return withHsl(input, (c) => ({ ...c, s: clamp(c.s + amount, 0, 1) }));
}

export function desaturate(input, amount = 0.1) {
  if (!isNum(amount)) return null;
  return withHsl(input, (c) => ({ ...c, s: clamp(c.s - amount, 0, 1) }));
}

// ratio is the share of the second colour: 0 gives a, 1 gives b.
export function mix(a, b, ratio = 0.5) {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y || !isNum(ratio)) return null;
  const t = clamp(ratio, 0, 1);
  const lerp = (p, q) => p + (q - p) * t;
  return toHex({ r: lerp(x.r, y.r), g: lerp(x.g, y.g), b: lerp(x.b, y.b), a: lerp(x.a, y.a) });
}

export function alpha(input, a) {
  const c = parseColor(input);
  if (!c || !isNum(a)) return null;
  return toHex({ ...c, a: clamp(a, 0, 1) });
}

// WCAG relative luminance, 0 (black) to 1 (white).
export function luminance(input) {
  const c = parseColor(input);
  if (!c) return null;
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

// WCAG contrast ratio, 1 to 21.
export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

// The text colour (light or dark) that reads better on the given background.
export function readable(onBackground, { light = "#ffffff", dark = "#1e1e1e" } = {}) {
  const l = contrast(onBackground, light);
  const d = contrast(onBackground, dark);
  if (l === null || d === null) return null;
  return d >= l ? toHex(dark) : toHex(light);
}

// ColorMaster-style wrapper: cm("#e03131").lighten(0.1).stringHEX(). Null when the colour cannot be read.
export function cm(input) {
  const c = parseColor(input);
  if (!c) return null;
  const self = toHex(c);
  const chain = (fn) => (...args) => cm(fn(self, ...args));
  return Object.freeze({
    lighten: chain(lighten),
    darken: chain(darken),
    saturate: chain(saturate),
    desaturate: chain(desaturate),
    mix: chain(mix),
    alpha: chain(alpha),
    alphaTo: chain(alpha),
    luminance: () => luminance(self),
    contrast: (other) => contrast(self, other),
    stringHEX: () => self,
    stringRGB: () => toRgbString(self),
    stringHSL: () => toHslString(self),
  });
}

// The colours Excalidraw 0.18 offers in its pickers: quick picks first, then the five-step shades of each hue.
const SHADES = {
  gray: ["#f8f9fa", "#e9ecef", "#ced4da", "#868e96", "#343a40"],
  red: ["#fff5f5", "#ffc9c9", "#ff8787", "#fa5252", "#e03131"],
  pink: ["#fff0f6", "#fcc2d7", "#faa2c1", "#e64980", "#c2255c"],
  grape: ["#f8f0fc", "#eebefa", "#da77f2", "#be4bdb", "#9c36b5"],
  violet: ["#f3f0ff", "#d0bfff", "#9775fa", "#7950f2", "#6741d9"],
  blue: ["#e7f5ff", "#a5d8ff", "#4dabf7", "#228be6", "#1971c2"],
  cyan: ["#e3fafc", "#99e9f2", "#3bc9db", "#15aabf", "#0c8599"],
  teal: ["#e6fcf5", "#96f2d7", "#38d9a9", "#12b886", "#099268"],
  green: ["#ebfbee", "#b2f2bb", "#69db7c", "#40c057", "#2f9e44"],
  yellow: ["#fff9db", "#ffec99", "#ffd43b", "#fab005", "#f08c00"],
  orange: ["#fff4e6", "#ffd8a8", "#ffa94d", "#fd7e14", "#e8590c"],
  bronze: ["#f8f1ee", "#eaddd7", "#d2bab0", "#a18072", "#846358"],
};
const BLACK = "#1e1e1e";
const WHITE = "#ffffff";
const PICKS = {
  canvas: ["#ffffff", "#f8f9fa", "#f5faff", "#fffce8", "#fdf8f6"],
  fill: ["transparent", SHADES.red[1], SHADES.green[1], SHADES.blue[1], SHADES.yellow[1]],
  stroke: [BLACK, SHADES.red[4], SHADES.green[4], SHADES.blue[4], SHADES.yellow[4]],
};

export const PALETTE_KINDS = Object.freeze(["canvas", "fill", "stroke"]);

// palette("canvas" | "fill" | "stroke") -> { kind, picks, shades }. Fresh arrays each call, so callers cannot change it.
export function palette(kind) {
  if (!PALETTE_KINDS.includes(kind)) return null;
  const shades = {};
  if (kind !== "canvas") {
    shades.black = [BLACK];
    shades.white = [WHITE];
    for (const [name, list] of Object.entries(SHADES)) shades[name] = [...list];
    if (kind === "fill") shades.transparent = ["transparent"];
  }
  return { kind, picks: [...PICKS[kind]], shades };
}
