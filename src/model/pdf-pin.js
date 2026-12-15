// Pin format shared with Plexus Diagram (src/model/regions.js, pdf-pin.js); keep byte-compatible.
// A source pin is `{{[[plexus-pin]]: d=<pdfBlockUid> pg=<n> f=x,y,w,h}} <caption>` inside a collapsed
// `{{[[plexus-pins]]}}` container that is a child of the PDF block. region.js does not parse these.
import { normalizeFrac } from "./region.js";

export const PIN_COMPONENT = "plexus-pin";
export const PIN_CONTAINER_STRING = "{{[[plexus-pins]]}}";
export const PIN_IOU = 0.9;

const ID_RE = /^[A-Za-z0-9_-]+$/;
const HEAD_RE = /^\s*\{\{\[\[(plexus-pin|plexus-region)\]\]:\s*([^}]*)\}\}(?: ([\s\S]*))?$/;
const KNOWN_KEYS = new Set(["k", "d", "ids", "pad", "el", "f", "g", "fr", "p", "i", "v", "pg"]);
const isId = (value) => typeof value === "string" && ID_RE.test(value);

export function isPinContainerString(s) {
  return typeof s === "string" && s.trim() === PIN_CONTAINER_STRING;
}

// The pin block text. Throws on a bad uid, page or rectangle, like Diagram's serializeRegion.
export function pinString({ pdfUid, page, frac, caption = "" } = {}) {
  if (!isId(pdfUid)) throw new TypeError("pinString: bad pdfUid");
  if (!Number.isInteger(page) || page < 1) throw new TypeError("pinString: bad pg");
  const f = normalizeFrac(frac);
  if (!f) throw new TypeError("pinString: bad f");
  const text = String(caption ?? "").replace(/\s+/g, " ").trim();
  return `{{[[${PIN_COMPONENT}]]: d=${pdfUid} pg=${page} f=${f.join(",")}}}${text ? ` ${text}` : ""}`;
}

// { kind: "pdf", drawingUid, pg, f, caption, extra, supported, macro } for a pin string, else null.
// drawingUid is Diagram's name for the PDF block's uid. The older `plexus-region: k=pdf` form reads too (no macro).
export function parsePin(blockString) {
  if (typeof blockString !== "string") return null;
  const m = HEAD_RE.exec(blockString);
  if (!m) return null;
  const isPin = m[1] === PIN_COMPONENT;
  const args = new Map();
  const extra = [];
  const bad = [];
  for (const tok of m[2].split(/\s+/)) {
    if (!tok) continue;
    const eq = tok.indexOf("=");
    if (eq <= 0) { bad.push(tok); continue; }
    const key = tok.slice(0, eq);
    const value = tok.slice(eq + 1);
    if (KNOWN_KEYS.has(key) && !args.has(key)) args.set(key, value);
    else extra.push([key, value]);
  }
  if (!isPin && args.get("k") !== "pdf") return null;
  const pin = { kind: "pdf", drawingUid: args.get("d") ?? "", caption: (m[3] ?? "").trim(), extra, supported: false };
  if (isPin) pin.macro = PIN_COMPONENT;
  const fail = (error) => { pin.error = error; return pin; };
  if (bad.length) return fail(`bad token ${bad[0]}`);
  if (isPin && args.has("k") && args.get("k") !== "pdf") return fail("bad k");
  if (!pin.drawingUid) return fail("missing d");
  if (!isId(pin.drawingUid)) return fail("bad d");
  if (!args.has("pg")) return fail("missing pg");
  const rawPg = args.get("pg");
  if (!/^\d+$/.test(rawPg) || Number(rawPg) < 1) return fail("bad pg");
  pin.pg = Number(rawPg);
  if (!args.has("f")) return fail("missing f");
  const parts = args.get("f").split(",");
  if (parts.length !== 4 || parts.some((x) => x.trim() === "")) return fail("bad f");
  const f = normalizeFrac(parts.map(Number));
  if (!f) return fail("bad f");
  pin.f = f;
  pin.supported = true;
  return pin;
}

// Pins under a PDF block's pins container: [{ ...parsed pin, uid }]. `block` is { children: [{ uid, string, children }] }.
export function pinsOf(block) {
  const container = (block?.children || []).find((child) => isPinContainerString(child?.string));
  if (!container) return { containerUid: "", pins: [] };
  const pins = [];
  for (const child of container.children || []) {
    const pin = parsePin(child?.string);
    if (!pin) continue;
    if (child.uid) pin.uid = child.uid;
    pins.push(pin);
  }
  return { containerUid: container.uid || "", pins };
}

const rectOf = (frac) => {
  const f = Array.isArray(frac) ? frac : null;
  if (!f || f.length !== 4) return null;
  const [x, y, w, h] = f.map(Number);
  if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) return null;
  return { x, y, w, h };
};

export function rectIou(a, b) {
  const A = rectOf(a);
  const B = rectOf(b);
  if (!A || !B) return 0;
  const iw = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
  const ih = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const union = A.w * A.h + B.w * B.h - inter;
  return union > 0 ? inter / union : 0;
}

export function findDuplicatePin(regions, { page, frac } = {}, min = PIN_IOU) {
  const pg = Number(page);
  if (!Number.isInteger(pg) || pg < 1 || !frac) return null;
  for (const region of regions || []) {
    if (!region || region.kind !== "pdf" || Number(region.pg) !== pg || !region.uid) continue;
    if (rectIou(region.f, frac) >= min) return region;
  }
  return null;
}

// What to write for a clipping's pin: nothing when a pin on that page overlaps (IoU >= 0.9), else the pin, plus the
// container when the PDF block has none. The pin's parent is "" until the container exists (commitClipPin fills it).
export function planClipPin({ regions = [], pdfUid, page, frac, caption = "", containerUid = "", pinUid = "", newContainerUid = "" } = {}) {
  const f = normalizeFrac(frac);
  if (!f) return { error: "bad-frac" };
  const hit = findDuplicatePin(regions, { page, frac: f });
  if (hit?.uid) return { uid: hit.uid, reused: true, frac: hit.f, creates: [], containerUid: containerUid || "" };
  let string;
  try { string = pinString({ pdfUid, page, frac: f, caption }); } catch { return { error: "bad-pin" }; }
  const creates = [];
  if (!containerUid) {
    creates.push({
      role: "container",
      parentUid: pdfUid,
      uid: newContainerUid || undefined,
      string: PIN_CONTAINER_STRING,
      open: false,
      props: { plexus: { type: "regions" } },
    });
  }
  creates.push({ role: "pin", parentUid: containerUid || "", uid: pinUid || undefined, string });
  return { uid: pinUid || "", reused: false, frac: f, creates, containerUid: containerUid || "" };
}

// Runs a plan. io.createBlock({ parentUid, order, uid, string, open, props }) resolves the new uid. At most two creates.
export async function commitClipPin(io, plan) {
  if (!plan || plan.error) return { uid: "", writes: 0, reused: false, error: plan?.error || "no-plan" };
  if (plan.reused) return { uid: plan.uid, writes: 0, reused: true, containerUid: plan.containerUid };
  let containerUid = plan.containerUid || "";
  let uid = plan.uid || "";
  let writes = 0;
  for (const step of plan.creates) {
    const parentUid = step.role === "pin" && !step.parentUid ? containerUid : step.parentUid;
    const made = await io.createBlock({
      parentUid,
      order: "last",
      uid: step.uid || undefined,
      string: step.string,
      ...(step.open === undefined ? {} : { open: step.open }),
      ...(step.props ? { props: step.props } : {}),
    });
    writes += 1;
    const id = typeof made === "string" ? made : made?.uid || step.uid || "";
    if (step.role === "container") containerUid = id;
    else uid = id;
  }
  return { uid, writes, reused: false, containerUid };
}
