// Print for markup, dialog side: what a marked sheet needs so a photo of it can be lifted back onto the drawing.
// Pure: no DOM, no Roam calls. The mark renderer and its layout come from a shared core written in Plexus Diagram
// (src/model/marks.js: renderMarks(sheet) and MARK_LAYOUT); until that lands they are passed in, see liftAvailable().
import { exportBounds } from "./scene.js";
import { LIFT_LAYOUT_FALLBACK, liftMinMargin, PAPER_LABELS } from "./print-tools.js";
import { formatDailyTitle } from "./sketch-log.js";

export { LIFT_LAYOUT_FALLBACK, liftMinMargin };
export const SHEET_PAGE = "plexus-sheet";
export const SHEET_MACRO = `{{[[${SHEET_PAGE}]]}}`;
export const SHEET_CONTAINER = "Print sheets";
export const MAX_LIFT_SHEETS = 60;
export const LIFT_CAP_TEXT = `Lift marks are for up to ${MAX_LIFT_SHEETS} pages at a time`;
export const MAX_SHEET_ID = 0xFFFFE;
const ID_TRIES = 64;

// False until the shared mark renderer is wired in: the dialog hides "Add lift marks" while this is false.
export const liftAvailable = () => false;
// The renderer used until then: no marks.
export const noMarks = () => "";

const finite = (v) => Number.isFinite(Number(v));
const round2 = (n) => Math.round(Number(n) * 100) / 100;

// The scene rectangle the WHOLE PAPER covers for one printed page. page: a plan page { w, h, cells: [{ box, img }] } in
// mm; item: { x, y, w, h } the picture the export made, in scene pixels (x, y its top-left). The picture sits on the
// paper at (box.x + img.x, box.y + img.y) mm and is img.w mm wide, so one millimetre is item.w / img.w scene pixels.
// Tiles, fill and actual size all place the picture this way. Null for a page that does not hold exactly one picture.
export function sheetGeometry(page, item) {
  const cell = page?.cells?.length === 1 ? page.cells[0] : null;
  if (!cell?.img || !cell.box || !item) return null;
  const sx = Number(item.w) / Number(cell.img.w);
  const sy = Number(item.h) / Number(cell.img.h);
  if (![sx, sy, item.x, item.y, page.w, page.h].every(finite) || !(sx > 0) || !(sy > 0)) return null;
  return {
    x: Number(item.x) - (cell.box.x + cell.img.x) * sx,
    y: Number(item.y) - (cell.box.y + cell.img.y) * sy,
    w: page.w * sx,
    h: page.h * sy,
  };
}

// The scene rectangle of the picture an export of `ids` makes: Roam's view PNG covers exportBounds (the shapes plus each
// frame's name above it) grown by the padding on every side. elements: the live elements; appState: the drawing's state.
export function exportRect(elements, ids, pad, appState) {
  const want = new Set(ids ?? []);
  const eb = exportBounds((elements ?? []).filter((el) => want.has(el.id)), appState);
  if (!eb) return null;
  const p = Number(pad) || 0;
  return { x: eb[0] - p, y: eb[1] - p, w: eb[2] - eb[0] + 2 * p, h: eb[3] - eb[1] + 2 * p };
}

// A free 20-bit sheet id in 1..0xFFFFE. taken: Set of ids in use; random: () => [0, 1). Throws after 64 tries.
export function newSheetId(taken, random = Math.random) {
  const used = taken instanceof Set ? taken : new Set(taken ?? []);
  for (let i = 0; i < ID_TRIES; i += 1) {
    const id = 1 + Math.floor(Number(random()) * MAX_SHEET_ID);
    if (id >= 1 && id <= MAX_SHEET_ID && !used.has(id)) return id;
  }
  throw new Error("Could not find a free sheet code");
}

// One sheet record: { string, props } for the block under "Print sheets".
export function sheetRecord({ id, drawingUid, sceneRect, paper, w, h, made }) {
  const date = formatDailyTitle(new Date(Number(made)));
  const label = PAPER_LABELS[paper] ?? String(paper ?? "");
  const r = sceneRect ?? {};
  return {
    string: `${SHEET_MACRO} [[${date}]] ${label}`.trim(),
    props: {
      plexus: {
        sheet: {
          id, kind: "excalidraw", drawingUid,
          sceneRect: { x: round2(r.x), y: round2(r.y), w: round2(r.w), h: round2(r.h) },
          paper, w: round2(w), h: round2(h), made: Number(made),
        },
      },
    },
  };
}

// Block creates for a print: the collapsed "Print sheets" container as the drawing block's last child (only when it is
// missing), then one child per sheet. sheets: [{ record: { string, props } }]. { ok, creates, containerUid } or { error }.
export function planSheetWrites({ drawingUid, containerUid = "", sheets, generateUid } = {}) {
  const list = Array.isArray(sheets) ? sheets : [];
  if (list.length > MAX_LIFT_SHEETS) return { error: LIFT_CAP_TEXT };
  if (!drawingUid || typeof generateUid !== "function") return { error: "No drawing to record the sheets under" };
  const creates = [];
  let parent = containerUid || "";
  if (!parent) {
    parent = generateUid();
    creates.push({ parentUid: drawingUid, uid: parent, string: SHEET_CONTAINER, order: "last", open: false });
  }
  for (const sheet of list) {
    creates.push({ parentUid: parent, uid: generateUid(), string: sheet.record.string, order: "last", props: sheet.record.props });
  }
  return { ok: true, creates, containerUid: parent };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const flat = (value, depth = 0) => {
  if (Array.isArray(value)) return value.map((v) => flat(v, depth + 1));
  if (!isObject(value) || depth > 8) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k.startsWith(":") ? k.slice(1) : k] = flat(v, depth + 1);
  return out;
};

// A sheet record block { uid, string, props } as { uid, ...sheet }; null when it is not one.
export function parseSheetRecord(block) {
  if (!block || typeof block.string !== "string" || !block.string.includes(SHEET_MACRO)) return null;
  let props = block.props;
  if (typeof props === "string") {
    try { props = JSON.parse(props); } catch { return null; }
  }
  const sheet = isObject(props) ? flat(props)?.plexus?.sheet : null;
  if (!isObject(sheet) || !Number.isInteger(sheet.id) || sheet.id < 1 || sheet.id > MAX_SHEET_ID) return null;
  const r = sheet.sceneRect;
  if (!isObject(r) || ![r.x, r.y, r.w, r.h].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return { uid: block.uid ?? "", ...sheet };
}

// Every block that refs the page plexus-sheet, with its string and props, for parseSheetRecord.
export const sheetIdsQuery = `[:find ?u ?s ?pr :where [?pg :node/title "${SHEET_PAGE}"] [?b :block/refs ?pg] [?b :block/uid ?u] [?b :block/string ?s] [?b :block/props ?pr]]`;

// Ids in use among the rows sheetIdsQuery returns.
export function takenIds(rows) {
  const out = new Set();
  for (const row of rows ?? []) {
    const sheet = parseSheetRecord({ uid: row?.[0], string: row?.[1], props: row?.[2] });
    if (sheet) out.add(sheet.id);
  }
  return out;
}
