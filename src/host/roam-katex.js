// Formulas through Roam's own KaTeX. Roam has no window.katex, but roamAlphaAPI.ui.components.renderString draws
// "$$...$$" with the KaTeX bundled in Roam. This renders into an offscreen box, traces KaTeX's laid-out spans into text
// runs, rules and KaTeX's inner <svg> pieces (model/katex-svg.js), embeds the KaTeX faces it used, and removes the box.
// Same call shape as window.PlexusExtras.tex2svg. Renders run one at a time so measuring never races.
import { buildKatexSvg, facesOf, katexFontFile } from "../model/katex-svg.js";
import { formatColor, inkFor, parseColor } from "../model/tex-ink.js";

export const KATEX_CSS = "https://roamresearch.com/assets/css/npm/katex/dist/katex.min.css";
export const KATEX_WAIT_MS = 2000;

// Font data URLs by font file URL, for the session. A failed fetch is not kept.
const fontCache = new Map();

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

const elementsOf = (node) => Array.from(node?.children ?? []);
const childNodesOf = (node) => Array.from(node?.childNodes ?? node?.children ?? []);
const BLANK = /^[\s​‌‍﻿]*$/;
const px = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const firstFamily = (value) => String(value ?? "").split(",")[0].trim().replace(/^["']|["']$/g, "");
const visibleColor = (c) => {
  const p = parseColor(c);
  return !!p && p.a > 0;
};

// The colour mapper for one render: the base colour becomes `ink` when given; with theme "dark" every other colour goes
// through the canvas filter; anything else is normalised.
export function colorMapper({ color, theme, ink } = {}) {
  const base = parseColor(color) ? formatColor(parseColor(color)) : null;
  const memo = new Map();
  return (value) => {
    const key = String(value ?? "");
    if (memo.has(key)) return memo.get(key);
    const p = parseColor(key);
    let out = key;
    if (p) {
      const norm = formatColor(p);
      if (ink && base && norm === base) out = ink;
      else out = theme === "dark" ? inkFor(norm, "dark") : norm;
    }
    memo.set(key, out);
    return out;
  };
}

// Every element under root in document order (KaTeX's own <svg> subtrees are not entered).
function walk(root, visit) {
  for (const el of elementsOf(root)) {
    visit(el);
    if (String(el.tagName ?? el.tag ?? "").toLowerCase() !== "svg") walk(el, visit);
  }
}

function textNodes(root, out = []) {
  for (const n of childNodesOf(root)) {
    if (n?.nodeType === 3) out.push(n);
    else if (n?.nodeType === 1 && String(n.tagName ?? "").toLowerCase() !== "svg") textNodes(n, out);
  }
  return out;
}

const SIDES = ["Top", "Right", "Bottom", "Left"];

// The drawing items of a laid-out .katex-html element. Coordinates are viewport px (any origin works for the builder).
// win: getComputedStyle; doc: createRange and createElement (for the zero-size baseline marker).
export function traceKatex(htmlEl, { doc, win, mapColor = (c) => c } = {}) {
  const cs = (el) => win.getComputedStyle(el);
  const backgrounds = [];
  const items = [];
  const clipOf = (el) => {
    let clip = null;
    for (let p = el.parentElement; p && p !== htmlEl.parentElement; p = p.parentElement) {
      const s = cs(p);
      if (!/hidden|clip/.test(`${s.overflowX ?? ""} ${s.overflow ?? ""}`)) continue;
      const r = p.getBoundingClientRect();
      const box = { x0: r.left, y0: r.top, x1: r.left + r.width, y1: r.top + r.height };
      clip = clip ? { x0: Math.max(clip.x0, box.x0), y0: Math.max(clip.y0, box.y0), x1: Math.min(clip.x1, box.x1), y1: Math.min(clip.y1, box.y1) } : box;
      if (p === htmlEl) break;
    }
    return clip;
  };

  walk(htmlEl, (el) => {
    const tag = String(el.tagName ?? "").toLowerCase();
    const s = cs(el);
    if (s.display === "none" || s.visibility === "hidden") return;
    const r = el.getBoundingClientRect();
    if (tag === "svg") {
      if (!(r.width > 0 && r.height > 0)) return;
      const color = mapColor(s.color);
      const clip = clipOf(el);
      const item = {
        kind: "svg", x: r.left, y: r.top, width: r.width, height: r.height,
        viewBox: el.getAttribute?.("viewBox") ?? "", preserveAspectRatio: el.getAttribute?.("preserveAspectRatio") ?? "",
        body: el.innerHTML ?? "", color,
      };
      if (clip && (clip.x0 > r.left + 0.01 || clip.y0 > r.top + 0.01 || clip.x1 < r.left + r.width - 0.01 || clip.y1 < r.top + r.height - 0.01)) {
        if (!(clip.x1 > clip.x0 && clip.y1 > clip.y0)) return;
        item.clip = { x: clip.x0, y: clip.y0, width: clip.x1 - clip.x0, height: clip.y1 - clip.y0 };
      }
      items.push(item);
      return;
    }
    if (visibleColor(s.backgroundColor) && r.width > 0 && r.height > 0) {
      backgrounds.push({ kind: "rect", x: r.left, y: r.top, width: r.width, height: r.height, fill: mapColor(s.backgroundColor) });
    }
    for (const side of SIDES) {
      const w = px(s[`border${side}Width`]);
      const st = s[`border${side}Style`];
      const color = s[`border${side}Color`];
      if (!(w > 0) || !st || st === "none" || st === "hidden" || !visibleColor(color)) continue;
      const fill = mapColor(color);
      if (side === "Top") items.push({ kind: "rect", x: r.left, y: r.top, width: r.width, height: w, fill });
      else if (side === "Bottom") items.push({ kind: "rect", x: r.left, y: r.top + r.height - w, width: r.width, height: w, fill });
      else if (side === "Left") items.push({ kind: "rect", x: r.left, y: r.top, width: w, height: r.height, fill });
      else items.push({ kind: "rect", x: r.left + r.width - w, y: r.top, width: w, height: r.height, fill });
    }
  });

  for (const node of textNodes(htmlEl)) {
    const text = String(node.data ?? node.textContent ?? "");
    if (BLANK.test(text)) continue;
    const parent = node.parentElement ?? node.parentNode;
    if (!parent) continue;
    const s = cs(parent);
    if (s.display === "none" || s.visibility === "hidden" || !visibleColor(s.color)) continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    range.detach?.();
    if (!(rect.width > 0)) continue;
    const marker = doc.createElement("span");
    marker.style.cssText = "display:inline-block;width:0;height:0;padding:0;margin:0;border:0;vertical-align:baseline";
    parent.insertBefore(marker, node);
    const baseline = marker.getBoundingClientRect().top;
    marker.remove();
    items.push({
      kind: "text", text: text.replace(/[​‌‍﻿]/g, ""), x: rect.left, y: baseline,
      family: firstFamily(s.fontFamily), style: s.fontStyle, weight: s.fontWeight, size: px(s.fontSize), fill: mapColor(s.color),
      extent: { x0: rect.left, y0: rect.top, x1: rect.left + rect.width, y1: rect.top + rect.height },
    });
  }
  const box = htmlEl.getBoundingClientRect();
  return { items: [...backgrounds, ...items], box: { x: box.left, y: box.top, width: box.width, height: box.height } };
}

// The URL of KaTeX's stylesheet in the document, else Roam's known address.
function katexSheetHref(doc) {
  for (const sheet of Array.from(doc?.styleSheets ?? [])) if (/katex/i.test(String(sheet?.href ?? ""))) return sheet.href;
  const link = doc?.querySelector?.('link[rel="stylesheet"][href*="katex"]');
  return link?.href || KATEX_CSS;
}

// The woff2 address of one face: from the stylesheet's @font-face rules when they can be read, else from KaTeX's file names.
export function fontUrlFor(doc, face) {
  const href = katexSheetHref(doc);
  for (const sheet of Array.from(doc?.styleSheets ?? [])) {
    if (!/katex/i.test(String(sheet?.href ?? ""))) continue;
    let rules = [];
    try { rules = Array.from(sheet.cssRules ?? []); } catch { rules = []; }
    for (const rule of rules) {
      const st = rule?.style;
      if (!st || typeof st.getPropertyValue !== "function") continue;
      const family = firstFamily(st.getPropertyValue("font-family"));
      if (family !== face.family) continue;
      const w = st.getPropertyValue("font-weight") || "400";
      const bold = Number(w) >= 600 || w === "bold";
      const italic = /italic|oblique/.test(st.getPropertyValue("font-style") || "");
      if (bold !== face.weight >= 600 || italic !== (face.style === "italic")) continue;
      const m = /url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/i.exec(st.getPropertyValue("src") || "");
      if (m) {
        try { return new URL(m[1], sheet.href).href; } catch { /* fall through to the file name */ }
      }
    }
  }
  const file = katexFontFile(face.family, face.weight, face.style);
  if (!file) return null;
  try { return new URL(`fonts/${file}`, href).href; } catch { return null; }
}

function base64Of(bytes, win) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const encode = win?.btoa ?? globalThis.btoa;
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return encode(bin);
}

// data:font/woff2 URL for a font file, fetched once per session. Throws RENDER_FAILED.
export function fontDataUrl(url, { fetchFn, win } = {}) {
  if (fontCache.has(url)) return fontCache.get(url);
  const job = (async () => {
    const get = fetchFn ?? win?.fetch?.bind(win) ?? globalThis.fetch;
    if (typeof get !== "function") throw coded("RENDER_FAILED", "Could not load the formula fonts");
    const res = await get(url);
    if (!res?.ok) throw coded("RENDER_FAILED", "Could not load the formula fonts");
    return `data:font/woff2;base64,${base64Of(await res.arrayBuffer(), win)}`;
  })();
  fontCache.set(url, job);
  job.catch(() => { if (fontCache.get(url) === job) fontCache.delete(url); });
  return job;
}

export const clearFontCache = () => fontCache.clear();

// Waits until the box holds KaTeX output (or an error), at most `ms`. Watches the box only.
function waitForKatex(box, win, ms) {
  // Roam shows a TeX error as a red span titled "Katex Error: ..." (no .katex-error class).
  const found = () => box.querySelector?.('.katex-error, [title^="Katex Error"]') ?? box.querySelector?.(".katex") ?? null;
  const now = found();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    let done = false;
    let mo = null;
    let poll = null;
    const finish = (value) => {
      if (done) return;
      done = true;
      try { mo?.disconnect(); } catch { /* gone */ }
      if (poll != null) (win?.clearInterval ?? clearInterval)(poll);
      (win?.clearTimeout ?? clearTimeout)(timer);
      resolve(value);
    };
    const timer = (win?.setTimeout ?? setTimeout)(() => finish(found()), ms);
    const MO = win?.MutationObserver;
    if (typeof MO === "function") {
      mo = new MO(() => { const got = found(); if (got) finish(got); });
      mo.observe(box, { childList: true, subtree: true });
    } else {
      poll = (win?.setInterval ?? setInterval)(() => { const got = found(); if (got) finish(got); }, 20);
    }
  });
}

export function createRoamTex({ doc, api = null, fetchFn = null, waitMs = KATEX_WAIT_MS } = {}) {
  const win = () => doc?.defaultView ?? null;
  const roam = () => (typeof api === "function" ? api() : api) ?? win()?.roamAlphaAPI ?? null;
  const available = () => {
    try { return typeof roam()?.ui?.components?.renderString === "function" && !!doc?.body && typeof win()?.getComputedStyle === "function"; } catch { return false; }
  };

  const renderOnce = async (tex, { display = true, color = "#1e1e1e", fontSize = 20, theme = "light", ink = null, preamble } = {}) => {
    const source = String(tex ?? "");
    if (source.includes("$$")) throw coded("TEX_ERROR", "A formula cannot contain $$");
    const components = roam()?.ui?.components;
    if (typeof components?.renderString !== "function") throw coded("RENDER_FAILED", "Roam cannot draw formulas here");
    const w = win();
    const base = parseColor(color) ? formatColor(parseColor(color)) : "#1e1e1e";
    const size = Math.max(1, Number(fontSize) || 20);
    const box = doc.createElement("div");
    box.setAttribute?.("aria-hidden", "true");
    box.className = "plexus-tex-measure";
    box.style.cssText = `position:fixed;left:-100000px;top:0;font-size:${size}px;color:${base};white-space:nowrap;line-height:normal;pointer-events:none;contain:layout style`;
    doc.body.appendChild(box);
    try {
      const pre = typeof preamble === "string" && preamble.trim() ? `${preamble.replace(/\$\$/g, "")} ` : "";
      await components.renderString({ el: box, string: `$$${pre}${display ? "\\displaystyle " : ""}${source}$$` });
      const got = await waitForKatex(box, w, waitMs);
      if (!got) throw coded("RENDER_FAILED", "Roam did not draw the formula");
      const err = got.classList?.contains?.("katex") ? null : got;
      if (err) throw coded("TEX_ERROR", String(err.getAttribute?.("title") || err.textContent || "Could not read that formula").replace(/^(?:(?:Katex Error|KaTeX parse error|ParseError):\s*)+/i, "").replace(/ at (position \d+|end of input):[\s\S]*$/, (m, where) => (where === "end of input" ? " at the end" : "")));
      const html = got.querySelector?.(".katex-html") ?? got;
      const mapColor = colorMapper({ color: base, theme, ink });
      // Load every face the spans use before measuring, so the layout is final.
      const first = traceKatex(html, { doc, win: w, mapColor });
      const faces = facesOf(first.items);
      if (doc.fonts?.load) await Promise.all(faces.map((f) => doc.fonts.load(`${f.style} ${f.weight} ${size}px "${f.family}"`).catch(() => null)));
      const traced = faces.length ? traceKatex(html, { doc, win: w, mapColor }) : first;
      const fonts = await Promise.all(facesOf(traced.items).map(async (f) => {
        const url = fontUrlFor(doc, f);
        if (!url) throw coded("RENDER_FAILED", "Could not load the formula fonts");
        return { ...f, url: await fontDataUrl(url, { fetchFn, win: w }) };
      }));
      const built = buildKatexSvg({ items: traced.items, fonts, pad: 1, box: traced.box });
      if (!built) throw coded("RENDER_FAILED", "Could not draw that formula");
      return built.svg;
    } finally {
      try { components.unmountNode?.({ el: box }); } catch (error) { console.warn("[plexus] formula unmount failed", error); }
      try { box.remove(); } catch { /* already gone */ }
    }
  };

  let chain = Promise.resolve();
  const tex2svg = (tex, opts) => {
    const run = chain.then(() => renderOnce(tex, opts));
    chain = run.catch(() => {});
    return run;
  };
  return { id: "roam", available, tex2svg };
}

// One Roam renderer per window, so renders across packs and the script API are serialised together.
const perWindow = new WeakMap();
export function roamTexOf(win, api = null) {
  if (!win || typeof win !== "object") return createRoamTex({ doc: null });
  let made = perWindow.get(win);
  if (!made) {
    made = createRoamTex({ doc: win.document ?? null, api: () => api ?? win.roamAlphaAPI ?? null });
    perWindow.set(win, made);
  }
  return made;
}
