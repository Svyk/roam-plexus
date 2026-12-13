// Pure facts for a link card, worked out from the address alone: host, a readable path, a title, a protocol badge and a
// deterministic colour and monogram. No network, no favicon fetch. view/embeds.js draws the card; packs/linkmarks.js
// reuses the badge words.
const PROTOCOLS = new Set(["https:", "http:", "ftp:", "file:", "mailto:"]);
// Tolerates ] in titles and ) inside URLs (e.g. Wikipedia /wiki/Foo_(bar)).
const MARKDOWN_RE = /^\[(.*)\]\(\s*(\S+)\s*\)$/;
const PATH_MAX = 48;

const decode = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// A hue 0..359 from a string, the same every time.
export function hueOf(text) {
  let h = 5381;
  for (const ch of String(text ?? "")) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h % 360;
}

function monogramOf(domain, protocol) {
  const label = String(domain || "").split(".")[0].replace(/[^A-Za-z0-9]/g, "");
  const base = label || protocol.replace(":", "");
  return base.slice(0, 2).toUpperCase();
}

function titleFrom(segments, domain, url) {
  const last = segments.filter(Boolean).pop();
  if (last) {
    const words = decode(last).replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[-_]+/g, " ").trim();
    if (words) return words[0].toUpperCase() + words.slice(1);
  }
  return domain || url;
}

// "https://www.example.com/a/b-c.html" or "[Title](url)" -> { url, protocol, host, domain, path, title, badge, secure, hue, monogram }, or null.
export function urlCard(input, { title: explicitTitle = "" } = {}) {
  const src = String(input ?? "").trim();
  if (!src) return null;
  const md = MARKDOWN_RE.exec(src);
  const given = String(explicitTitle ?? "").trim() || (md ? md[1].trim() : "");
  const raw = md ? md[2] : src;
  if (/\s/.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!PROTOCOLS.has(u.protocol)) return null;
  const mail = u.protocol === "mailto:";
  const address = mail ? decode(u.pathname) : "";
  const host = mail ? address.split("@")[1] ?? "" : u.host;
  const domain = host.replace(/^www\./i, "");
  const segments = mail ? [address.split("@")[0]] : u.pathname.split("/");
  const rawPath = mail ? address : `${decode(u.pathname === "/" ? "" : u.pathname)}${decode(u.search)}`;
  const protocol = u.protocol.slice(0, -1);
  return {
    url: md ? raw : src,
    protocol,
    host,
    domain,
    path: clip(rawPath, PATH_MAX),
    title: given || titleFrom(segments, domain, raw),
    badge: protocol,
    secure: u.protocol === "https:",
    hue: hueOf(host || protocol),
    monogram: monogramOf(domain, u.protocol),
  };
}

const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A small rounded square with the monogram in white. Colour comes from the card's hue.
export function monogramSvg(card, size = 32) {
  const px = Math.max(8, Math.round(Number(size) || 32));
  const hue = Math.round(Number(card?.hue) || 0) % 360;
  const letters = esc(card?.monogram ?? "");
  const radius = Math.round(px * 0.22);
  const font = Math.round(px * (letters.length > 1 ? 0.42 : 0.5));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}" aria-hidden="true"><rect width="${px}" height="${px}" rx="${radius}" fill="hsl(${hue} 52% 40%)"/><text x="${px / 2}" y="${Math.round(px / 2 + font * 0.35)}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${font}" font-weight="600" fill="#fff">${letters}</text></svg>`;
}
