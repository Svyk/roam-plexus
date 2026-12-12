const BITMAP_MEMO_CAP = 4;
const memo = new Map();

// Accepts flat [x1,y1,x2,y2,...], [[x,y],...], or [{x,y},...]; returns [[x,y],...] or null.
export function polyPoints(poly) {
  if (!Array.isArray(poly) || !poly.length) return null;
  let pts;
  if (typeof poly[0] === "number") {
    pts = [];
    for (let i = 0; i + 1 < poly.length; i += 2) pts.push([poly[i], poly[i + 1]]);
  } else pts = poly.map((p) => (Array.isArray(p) ? [p[0], p[1]] : [p?.x, p?.y]));
  if (pts.length < 3 || pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
  return pts;
}

// Draws src (cropped by rect) onto a new canvas of rect size; poly (fractions of the crop box) clips the result.
export function paintCovers(ctx, width, height, covers, color = "#ffffff") {
  if (!ctx || !covers?.length || !(width > 0) || !(height > 0)) return;
  ctx.fillStyle = color;
  for (const b of covers) {
    if (Array.isArray(b.poly)) {
      if (b.poly.length < 2 || !(b.width > 0)) continue;
      ctx.save?.();
      ctx.strokeStyle = color;
      ctx.lineWidth = b.width * width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      b.poly.forEach(([fx, fy], i) => (i ? ctx.lineTo(fx * width, fy * height) : ctx.moveTo(fx * width, fy * height)));
      ctx.stroke();
      ctx.restore?.();
      continue;
    }
    const w = b.w * width;
    const h = b.h * height;
    if (w > 0 && h > 0) ctx.fillRect(b.x * width, b.y * height, w, h);
  }
}

// Text drawn after the covers (a frame's name that a cover would otherwise have erased). { text, x, y, size, color, maxW, bg }.
// y is the text's bottom (Excalidraw sets a frame name on a "bottom" baseline). The strip it sits on is cleared first, so
// whatever the picture still holds there (a surviving label, a neighbour's border) is replaced by one label.
export function paintLabels(ctx, labels) {
  for (const l of labels ?? []) {
    if (!l?.text) continue;
    const size = l.size ?? 14;
    ctx.save?.();
    ctx.font = `${size}px Assistant, Helvetica, Arial, sans-serif`;
    ctx.textBaseline = "bottom";
    let text = String(l.text);
    const width = (t) => { const w = typeof ctx.measureText === "function" ? ctx.measureText(t)?.width : null; return Number.isFinite(w) ? w : t.length * size * 0.6; };
    while (l.maxW > 0 && text.length > 1 && width(text) > l.maxW) text = `${text.slice(0, -2)}\u2026`;
    ctx.fillStyle = l.bg ?? "#ffffff";
    ctx.fillRect(l.x, l.y - size * 1.4, width(text) + 2, size * 1.4 + 2);
    ctx.fillStyle = l.color ?? "#999999";
    ctx.fillText(text, l.x, l.y);
    ctx.restore?.();
  }
}

// The view picture's background: its corner pixel when it is opaque (the picture has padding), else white.
export function backgroundOf(canvas) {
  try {
    const d = canvas.getContext("2d").getImageData(0, 0, 1, 1).data;
    if (d && d[3] > 0) return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
  } catch { /* tainted or no pixel access */ }
  return "#ffffff";
}

export function cropToBlob(src, { sx, sy, sw, sh }, { poly, doc = globalThis.document, covers, labels, background } = {}) {
  const out = doc.createElement("canvas");
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext("2d");
  const pts = polyPoints(poly);
  if (pts) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * sw, y * sh) : ctx.moveTo(x * sw, y * sh)));
    ctx.closePath();
    ctx.clip();
  }
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  paintCovers(ctx, sw, sh, covers, background);
  paintLabels(ctx, labels);
  return new Promise((resolve, reject) => {
    out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("[plexus] toBlob failed"))), "image/png");
  });
}

// file.get decrypts .enc on encrypted graphs, so every plain-image crop takes this one path.
export function loadImageBitmap(url, { api = globalThis.roamAlphaAPI, createBitmap = globalThis.createImageBitmap } = {}) {
  if (!url) return Promise.reject(new Error("[plexus] image url required"));
  const hit = memo.get(url);
  if (hit) {
    memo.delete(url);
    memo.set(url, hit);
    return hit;
  }
  const p = (async () => {
    const file = await api.file.get({ url });
    if (!file) throw new Error("[plexus] image not available");
    return createBitmap(file);
  })();
  memo.set(url, p);
  p.catch(() => { if (memo.get(url) === p) memo.delete(url); });
  while (memo.size > BITMAP_MEMO_CAP) memo.delete(memo.keys().next().value);
  return p;
}

export function clearImageMemo() { memo.clear(); }

export function cropBitmapToBlob(bitmap, rect, opts) {
  return cropToBlob(bitmap, rect, opts);
}
