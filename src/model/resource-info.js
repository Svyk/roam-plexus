import { commonBounds, liveElements } from "./scene.js";
import { DEVICE_NOTE, SYNCED_NOTE, libraryTitle } from "./library-store.js";

// "Resource information" for a tile of the resource browser. Pure: the rows the popover shows, what Open does and
// what Copy reference puts on the clipboard. Anything that needs the graph comes in through `deps`.
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const whole = (n) => Math.round(n);

const KIND_LABEL = { drawing: "Drawing", frame: "Frame", image: "Image", icon: "Icon", page: "Page" };

// 24-hour local time, like every time shown in Plexus: "2026-12-10 14:05".
export function formatEditTime(ms) {
  if (!finite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// { count, width, height } of the live elements; width and height are null for an empty list.
export function elementsSize(elements) {
  const live = liveElements(Array.isArray(elements) ? elements : []);
  const b = commonBounds(live);
  if (!b || !b.every(finite)) return { count: live.length, width: null, height: null };
  return { count: live.length, width: whole(b[2] - b[0]), height: whole(b[3] - b[1]) };
}

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

function decodeHead(dataURL, max = 4096) {
  const m = /^data:([^;,]+)?(;base64)?,/.exec(String(dataURL ?? ""));
  if (!m || !m[2]) return null;
  const body = String(dataURL).slice(m[0].length, m[0].length + Math.ceil(max / 3) * 4 + 8);
  try {
    const raw = typeof atob === "function" ? atob(body.slice(0, body.length - (body.length % 4))) : Buffer.from(body, "base64").toString("binary");
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    return { mime: m[1] ?? "", bytes };
  } catch { return null; }
}

// { type: "PNG" | "JPEG" | "GIF" | "WebP" | "SVG", width, height } from the first bytes of a data URL. Null when unknown.
export function imageHeader(dataURL) {
  const head = decodeHead(dataURL);
  if (!head) return /^data:image\/svg\+xml/.test(String(dataURL ?? "")) ? { type: "SVG", width: null, height: null } : null;
  const b = head.bytes;
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: "PNG", width: u32be(b, 16), height: u32be(b, 20) };
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { type: "GIF", width: u16le(b, 6), height: u16le(b, 8) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { type: "JPEG", width: u16be(b, i + 7), height: u16be(b, i + 5) };
      i += 2 + u16be(b, i + 2);
    }
    return { type: "JPEG", width: null, height: null };
  }
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) {
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === "VP8X") return { type: "WebP", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
    if (kind === "VP8 ") return { type: "WebP", width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
    if (kind === "VP8L") { const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { type: "WebP", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
    return { type: "WebP", width: null, height: null };
  }
  return { type: head.mime.replace(/^image\//, "").toUpperCase() || "Image", width: null, height: null };
}

const sizeRow = (size) => (size.width == null ? null : { label: "Size", value: `${size.width} × ${size.height} canvas units` });
const countRow = (size) => ({ label: "Elements", value: String(size.count) });

// resourceInfo(item, deps) -> { title, rows: [{ label, value, link? }], open: boolean, reference: string | null }
// deps: elementsOf(item) -> elements | null, pageOf(item) -> { uid, title } | null.
// link is { title, uid } and opens a page; `open` says whether the Open action exists for this kind of item.
export function resourceInfo(item, deps = {}) {
  const name = String(item?.name ?? "").trim() || "Untitled";
  const kind = item?.kind;
  const rows = [{ label: "Name", value: name }];
  let reference = null;
  let open = false;
  let elements = null;
  try { elements = deps.elementsOf?.(item) ?? null; } catch { elements = null; }
  const size = elementsSize(elements);
  const pageLink = (title, uid) => (title ? { title, uid: uid ?? null } : null);

  if (kind === "drawing") {
    rows.push({ label: "Kind", value: KIND_LABEL.drawing });
    const page = deps.pageOf?.(item) ?? null;
    const title = page?.title || item.meta || "";
    if (title) rows.push({ label: "Page", value: title, link: pageLink(title, page?.uid) });
    const edited = formatEditTime(item.editTime);
    if (edited) rows.push({ label: "Last edit", value: edited });
    if (elements) rows.push(countRow(size));
    const sz = elements ? sizeRow(size) : null;
    if (sz) rows.push(sz);
    reference = item.id ? `((${item.id}))` : null;
    open = !!item.id;
  } else if (kind === "frame") {
    rows.push({ label: "Kind", value: KIND_LABEL.frame }, { label: "Where", value: "This drawing" });
    const w = whole(Number(item.frame?.width));
    const h = whole(Number(item.frame?.height));
    if (finite(w) && finite(h)) rows.push({ label: "Size", value: `${w} × ${h} canvas units` });
    rows.push({ label: "Elements", value: String(item.children?.length ?? 0) });
    open = true;
  } else if (kind === "image") {
    rows.push({ label: "Kind", value: KIND_LABEL.image }, { label: "Where", value: "This drawing" });
    const w = whole(Number(item.bbox?.[2]) - Number(item.bbox?.[0]));
    const h = whole(Number(item.bbox?.[3]) - Number(item.bbox?.[1]));
    if (finite(w) && finite(h)) rows.push({ label: "Size", value: `${w} × ${h} canvas units` });
    const head = imageHeader(item.dataURL);
    if (head) {
      if (head.width && head.height) rows.push({ label: "Pixels", value: `${head.width} × ${head.height}` });
      rows.push({ label: "Type", value: head.type });
    } else rows.push({ label: "Pixels", value: "Not loaded yet" });
    open = true;
  } else if (kind === "icon") {
    rows.push({ label: "Kind", value: KIND_LABEL.icon }, { label: "Where", value: "Plexus icon set (Lucide)" });
    const sz = elements ? sizeRow(size) : null;
    if (sz) rows.push(sz);
    if (elements) rows.push(countRow(size));
  } else if (kind === "page") {
    rows.push({ label: "Kind", value: item.daily ? "Daily page" : KIND_LABEL.page });
    const title = String(item.title ?? item.name ?? "");
    rows.push({ label: "Page", value: title, link: pageLink(title, item.pageUid ?? item.id) });
    reference = title ? `[[${title}]]` : null;
    open = !!title;
  } else if (kind === "library") {
    const framework = item.source === "framework";
    rows.push({ label: "Kind", value: framework ? "Framework" : "Shape" });
    if (framework) rows.push({ label: "Where", value: "Built-in frameworks" });
    else if (item.source === "page") {
      const title = libraryTitle(item.library);
      rows.push({ label: "Library", value: item.library, link: pageLink(title) });
      rows.push({ label: "Stored", value: SYNCED_NOTE });
      const edited = formatEditTime(item.editTime);
      if (edited) rows.push({ label: "Last edit", value: edited });
      reference = item.blockUid ? `((${item.blockUid}))` : null;
      open = true;
    } else if (item.source === "builtin") {
      rows.push({ label: "Library", value: item.library || "Built-in" });
      rows.push({ label: "Stored", value: "Built-in (read-only)" });
    } else {
      rows.push({ label: "Library", value: item.library || "This device" });
      rows.push({ label: "Stored", value: DEVICE_NOTE });
    }
    const sz = elements ? sizeRow(size) : null;
    if (sz) rows.push(sz);
    if (elements) rows.push(countRow(size));
  } else {
    rows.push({ label: "Kind", value: String(kind ?? "Item") });
  }
  return { title: name, rows, open, reference };
}
