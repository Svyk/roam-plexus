// Export helpers: option merging, the form spec, and carrying the scene inside a PNG (tEXt chunk) or an SVG
// (metadata element). Pure: no DOM, no Roam. Bytes are Uint8Array.
export const EXPORT_DEFAULTS = Object.freeze({ scope: "all", format: "png", background: "solid", theme: "light", padding: 10, scale: 2, scene: false });
export const SCENE_KEYWORD = "plexus-scene";
const EXCALIDRAW_KEYWORD = "application/vnd.excalidraw+json";
const EXPORT_KEYS = ["background", "theme", "padding", "scale", "scene"];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// drawing options first, then the last values used this session, then the defaults.
export function mergeExport(drawing, last, defaults = EXPORT_DEFAULTS) {
  const out = { ...defaults };
  for (const key of EXPORT_KEYS) {
    if (last && last[key] !== undefined) out[key] = last[key];
    if (drawing && drawing[key] !== undefined) out[key] = drawing[key];
  }
  for (const key of ["scope", "format"]) if (last && last[key] !== undefined) out[key] = last[key];
  return out;
}

const opt = (value, label) => ({ value, label });

// The one form spec behind both the export dialog and the scripted env.form.
export function exportFields(initial, { hasSelection = false, withOutput = false } = {}) {
  const v = { ...EXPORT_DEFAULTS, ...initial };
  const fields = [
    { key: "scope", type: "select", label: "Export", value: hasSelection && v.scope === "selection" ? "selection" : "all", options: hasSelection ? [opt("all", "Whole drawing"), opt("selection", "Selection only")] : [opt("all", "Whole drawing")] },
    { key: "format", type: "select", label: "Format", value: v.format === "svg" ? "svg" : "png", options: [opt("png", "PNG"), opt("svg", "SVG")] },
  ];
  if (withOutput) fields.push({ key: "output", type: "select", label: "Then", value: "download", options: [opt("download", "Download"), opt("copy", "Copy"), opt("insert", "Insert as a block")] });
  fields.push(
    { key: "background", type: "select", label: "Background", value: v.background, options: [opt("solid", "Solid"), opt("transparent", "Transparent")] },
    { key: "theme", type: "select", label: "Theme", value: v.theme, options: [opt("light", "Light"), opt("dark", "Dark"), opt("follow", "Same as the drawing")] },
    { key: "padding", type: "number", label: "Padding (px)", value: v.padding, min: 0, max: 500, step: 1 },
    { key: "scale", type: "number", label: "PNG scale", value: v.scale, min: 0.5, max: 5, step: 0.5 },
    { key: "scene", type: "checkbox", label: "Embed the scene so the image can be imported again", value: !!v.scene },
    { key: "remember", type: "checkbox", label: "Remember these for this drawing", value: false },
  );
  return fields;
}

// Clean choice from raw form values. { choice } or { error }.
export function readChoice(values, { hasSelection = false } = {}) {
  const raw = values ?? {};
  const num = (v) => (v === "" || v == null ? NaN : Number(v));
  const pad = num(raw.padding);
  const scale = num(raw.scale);
  if (!Number.isFinite(pad)) return { error: "Padding must be a number" };
  if (!Number.isFinite(scale)) return { error: "Scale must be a number" };
  const pick = (value, list, fallback) => (list.includes(String(value)) ? String(value) : fallback);
  return {
    choice: {
      scope: raw.scope === "selection" && hasSelection ? "selection" : "all",
      format: pick(raw.format, ["png", "svg"], "png"),
      output: pick(raw.output, ["download", "copy", "insert"], "download"),
      background: pick(raw.background, ["solid", "transparent"], "solid"),
      theme: pick(raw.theme, ["light", "dark", "follow"], "light"),
      padding: Math.round(clamp(pad, 0, 500)),
      scale: Math.round(clamp(scale, 0.5, 5) * 100) / 100,
      scene: raw.scene === true || raw.scene === "yes",
      remember: raw.remember === true || raw.remember === "yes",
    },
  };
}

// The attribute changes "remember for this drawing" writes.
export const exportOptionChanges = (choice) => ({
  background: choice.background,
  theme: choice.theme,
  padding: choice.padding,
  scale: choice.scale,
  scene: !!choice.scene,
});

// Excalidraw appState keys for one export. dark is the drawing's own theme, used when the choice follows it.
export function exportAppState(choice, { dark = false } = {}) {
  return {
    exportBackground: choice.background !== "transparent",
    exportWithDarkMode: choice.theme === "dark" || (choice.theme === "follow" && !!dark),
    exportEmbedScene: false,
    exportPadding: choice.padding,
  };
}

// Pixel size of an SVG from its width/height or viewBox; null when neither is usable.
export function svgSize(svg) {
  const tag = /<svg\b[^>]*>/.exec(String(svg ?? ""))?.[0];
  if (!tag) return null;
  const num = (name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`).exec(tag);
    return m ? Number(m[1]) : NaN;
  };
  let w = num("width");
  let h = num("height");
  if (!(w > 0) || !(h > 0)) {
    const vb = /\sviewBox\s*=\s*["']\s*-?[\d.eE+-]+[\s,]+-?[\d.eE+-]+[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)\s*["']/.exec(tag);
    if (!vb) return null;
    w = Number(vb[1]);
    h = Number(vb[2]);
  }
  return w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h) ? { w, h } : null;
}

// Longest side the PNG may have, so a big scale on a big drawing cannot ask the canvas for too much.
export const PNG_MAX_SIDE = 8192;
export function pngScale(size, scale) {
  if (!size) return scale;
  return Math.max(0.1, Math.min(scale, PNG_MAX_SIDE / Math.max(size.w, size.h)));
}

let crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export const isPng = (bytes) => !!bytes && bytes.length >= 8 && PNG_MAGIC.every((b, i) => bytes[i] === b);

const latin1 = (text) => Uint8Array.from(String(text), (ch) => ch.charCodeAt(0) & 0xff);

export function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(String(text));
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export function base64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ""));
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// A copy of the PNG with one tEXt chunk (keyword + text) before IEND. Null when the bytes are not a PNG.
export function pngInsertText(bytes, keyword, text) {
  if (!isPng(bytes)) return null;
  const key = latin1(keyword);
  const body = latin1(text);
  const data = new Uint8Array(key.length + 1 + body.length);
  data.set(key, 0);
  data.set(body, key.length + 1);
  const type = latin1("tEXt");
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(type, 4);
  chunk.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(type, 0);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput));
  let at = 8;
  let iend = -1;
  while (at + 12 <= bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
    if (String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]) === "IEND") { iend = at; break; }
    at += 12 + len;
  }
  if (iend < 0) return null;
  const out = new Uint8Array(bytes.length + chunk.length);
  out.set(bytes.subarray(0, iend), 0);
  out.set(chunk, iend);
  out.set(bytes.subarray(iend), iend + chunk.length);
  return out;
}

// The text of the first tEXt chunk with this keyword, or null.
export function pngReadText(bytes, keyword) {
  if (!isPng(bytes)) return null;
  let at = 8;
  while (at + 12 <= bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (at + 12 + len > bytes.length) return null;
    if (type === "tEXt") {
      const data = bytes.subarray(at + 8, at + 8 + len);
      const zero = data.indexOf(0);
      if (zero > 0 && String.fromCharCode(...data.subarray(0, zero)) === keyword) {
        let out = "";
        for (let i = zero + 1; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, Math.min(data.length, i + 0x8000)));
        return out;
      }
    }
    if (type === "IEND") return null;
    at += 12 + len;
  }
  return null;
}

export const pngWithScene = (bytes, json) => pngInsertText(bytes, SCENE_KEYWORD, utf8ToBase64(json));

const META_ID = "plexus-scene";

// The SVG with the scene in a metadata element right after the opening tag. Unchanged when it is not an SVG.
export function svgWithScene(svg, json) {
  const text = String(svg ?? "");
  const tag = /<svg\b[^>]*>/.exec(text);
  if (!tag) return text;
  const cleaned = text.replace(new RegExp(`<metadata id="${META_ID}">[\\s\\S]*?</metadata>`, "g"), "");
  const at = cleaned.indexOf(tag[0]) + tag[0].length;
  return `${cleaned.slice(0, at)}<metadata id="${META_ID}">${utf8ToBase64(json)}</metadata>${cleaned.slice(at)}`;
}

export function svgReadScene(svg) {
  const m = new RegExp(`<metadata id="${META_ID}">([\\s\\S]*?)</metadata>`).exec(String(svg ?? ""));
  if (!m) return null;
  try { return base64ToUtf8(m[1]); } catch { return null; }
}

const dataUrl = (text) => /^data:([^;,]*)((?:;[^;,=]+=[^;,]*)*)(;base64)?,([\s\S]*)$/i.exec(String(text).trim());

// The scene JSON text carried by an image. input: PNG bytes, SVG text, or a data URL of either. Null when none.
export function readSceneFromImage(input) {
  if (input && typeof input !== "string") {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const own = pngReadText(bytes, SCENE_KEYWORD);
    if (own != null) { try { return base64ToUtf8(own); } catch { return null; } }
    const plain = pngReadText(bytes, EXCALIDRAW_KEYWORD);
    return plain != null && plain.trim().startsWith("{") ? plain : null;
  }
  const text = String(input ?? "");
  const m = dataUrl(text);
  if (m) {
    try {
      if (m[3]) {
        const bin = atob(m[4].replace(/\s+/g, ""));
        const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
        if (isPng(bytes)) return readSceneFromImage(bytes);
        return svgReadScene(new TextDecoder().decode(bytes));
      }
      return svgReadScene(decodeURIComponent(m[4]));
    } catch { return null; }
  }
  return svgReadScene(text);
}
