import { MAX_OPS, planOps, sceneRevision, selectionPacket, summarizeScene } from "./model/agent-ops.js";
import { ERROR_CODE_LIST, codeForRun, coded, withCode } from "./model/agent-errors.js";
import { applyImagePolicy, imageInventory, MAX_IMAGE_BYTES, parseImageDataUrl } from "./model/agent-images.js";
import { checkLayout } from "./model/agent-layout.js";
import { inspectLibrary } from "./model/agent-library.js";
import { guideFor, TOPIC_NAMES } from "./model/agent-guide.js";
import { compassApi } from "./model/compass.js";
import { plainText } from "./model/mindmap.js";
import { liveElements } from "./model/scene.js";
import { STARTERS, buildStarter, remapForInsert } from "./model/templates.js";

// Agent tools for drawings (CLI-06 to CLI-14, CLI-21, CLI-23, CLI-27, CLI-28, CLI-30). Registered next to the region
// tools in extension-tools.js. Writes reach only the open drawing, through one guarded write per call.
const RECEIPT_CAP = 50;
const REQUEST_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const LIST_CAP = 200;
const PNG_CHARS_CAP = 4_000_000;
const SVG_CHARS_CAP = 1_000_000;
const DRAWINGS_QUERY = `[:find ?u ?pu ?pt ?t :where [?b :block/string ?s] (or [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [(clojure.string/starts-with? ?s "{{excalidraw}}")]) [?b :block/uid ?u] [?b :block/page ?p] [?p :block/uid ?pu] [?p :node/title ?pt] [(get-else $ ?b :edit/time 0) ?t]]`;

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const clamp = (v, lo, hi, fallback) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback);

function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(bin);
}

const TEMPLATES_PAGE = "Plexus/Templates";
const DRAWING_BLOCK = /^\{\{(\[\[excalidraw\]\]|excalidraw)\}\}/;
const SAVE_WAIT_MS = 2000;
const SAVE_STEP_MS = 100;
const NAME_MAX = 100;
const MAX_BYTES_CAP = 32 * 1024 * 1024;
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const liveSignature = (els) => (els || []).filter((el) => el && !el.isDeleted).map((el) => `${el.id}:${el.version || 0}`).sort().join("|");

export function createAgentTools({
  host, publicApi, api, scenes, guard, native, now = () => Date.now(), rnd = Math.random,
  win = globalThis, version = "development", extraToolCount = 0,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), saveWaitMs = SAVE_WAIT_MS, loadImageSize = null,
} = {}) {
  const receipts = new Map();
  const locks = new Set();
  let counter = 0;
  const part = () => Math.floor(rnd() * 36 ** 8).toString(36).padStart(8, "0");
  const newId = () => `plx${part()}${(++counter).toString(36)}`;

  const openEditor = () => {
    try {
      const app = scenes?.activeApp?.();
      const uid = scenes?.activeUid?.();
      return app && uid ? { app, uid } : null;
    } catch { return null; }
  };
  const all = (app) => app?.getSceneElementsIncludingDeleted?.() ?? [];
  const selectedOf = (app) => {
    try { return native?.selectedElementIds?.(app) ?? []; } catch { return []; }
  };
  const pageTitleOf = (uid) => {
    try { return host?.blockInfo?.(uid)?.pageTitle ?? null; } catch { return null; }
  };
  // The open drawing when uid is empty or names it; { error } otherwise.
  const liveTarget = (uid) => {
    const ed = openEditor();
    const want = clean(uid);
    if (!ed) return { code: "NOT_OPEN", error: want ? `Drawing ${want} is not open; open it full-screen first` : "No drawing is open; pass uid or open one full-screen" };
    if (want && want !== ed.uid) return { code: "NOT_OPEN", error: `Drawing ${want} is not open (${ed.uid} is); open it full-screen first` };
    return ed;
  };
  // Elements of uid: live when it is the open drawing, else from its saved block props.
  const sceneOf = (uid) => {
    const ed = openEditor();
    const want = clean(uid) || ed?.uid;
    if (!want) return { code: "NOT_OPEN", error: "No drawing is open; pass uid" };
    if (ed && ed.uid === want) return { uid: want, open: true, app: ed.app, elements: all(ed.app) };
    let drawing = null;
    try { drawing = host?.drawing?.(want) ?? null; } catch { drawing = null; }
    if (!drawing || !Array.isArray(drawing.elements)) return { code: "NOT_FOUND", error: `Block ${want} is not a drawing with a saved scene` };
    return { uid: want, open: false, app: null, elements: drawing.elements };
  };

  const filesOf = (app) => app?.files ?? app?.getFiles?.() ?? {};
  const measureImage = (dataURL) => {
    if (loadImageSize) return Promise.resolve(loadImageSize(dataURL));
    return new Promise((resolve, reject) => {
      const Img = win?.Image;
      if (!Img) { reject(new Error("no image loader")); return; }
      const img = new Img();
      img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve({ width: img.naturalWidth, height: img.naturalHeight }) : reject(new Error("empty image")));
      img.onerror = () => reject(new Error("image failed to load"));
      img.src = dataURL;
    });
  };

  // Turns image ops that carry src or a file id into planner ops with a file id and natural size.
  // Returns { ops, files, errors, tooLarge }; the new files are added to the drawing only when the plan succeeds.
  async function prepareImageOps(ops, ed) {
    if (!Array.isArray(ops) || !ops.some((o) => isPlain(o) && o.op === "image")) return { ops, files: [], errors: [], tooLarge: false };
    const files = [];
    const out = [];
    const errors = [];
    let tooLarge = false;
    const known = filesOf(ed.app);
    const placed = all(ed.app).filter((el) => el && !el.isDeleted && el.type === "image");
    for (let index = 0; index < ops.length; index++) {
      const op = ops[index];
      if (!isPlain(op) || op.op !== "image") { out.push(op); continue; }
      const { src, fileId: wanted, naturalWidth: _w, naturalHeight: _h, ...rest } = op;
      const fail = (error) => { errors.push({ index, op: "image", error }); };
      if (src !== undefined && wanted !== undefined) { fail("give src or fileId, not both"); continue; }
      if (src !== undefined) {
        const parsed = parseImageDataUrl(src);
        if (!parsed) { fail("src must be a base64 PNG, JPEG, GIF, WebP or SVG data URL"); continue; }
        if (parsed.bytes > MAX_IMAGE_BYTES) { tooLarge = true; fail("The image is over the 4 MB limit"); continue; }
        let size = null;
        try { size = await measureImage(src); } catch { size = null; }
        if (!size) { fail("The image could not be read"); continue; }
        const fileId = newId();
        files.push({ id: fileId, dataURL: src, mimeType: parsed.mimeType, created: now() });
        out.push({ ...rest, op: "image", fileId, naturalWidth: size.width, naturalHeight: size.height });
      } else if (typeof wanted === "string" && wanted) {
        const el = placed.find((p) => p.fileId === wanted);
        const file = known[wanted];
        if (!el && !file) { fail("No picture with that fileId in this drawing"); continue; }
        let size = null;
        const crop = el?.crop;
        if (crop && crop.width > 0 && crop.height > 0) size = { width: crop.width, height: crop.height };
        if (!size && file?.dataURL) { try { size = await measureImage(file.dataURL); } catch { size = null; } }
        if (!size && el && el.width > 0 && el.height > 0) size = { width: el.width, height: el.height };
        if (!size) { fail("The picture size could not be read"); continue; }
        out.push({ ...rest, op: "image", fileId: wanted, naturalWidth: size.width, naturalHeight: size.height });
      } else {
        fail("image needs src (a data URL) or fileId");
      }
    }
    return { ops: out, files, errors, tooLarge };
  }

  // Reads the drawing block's stored props back until they match the live scene, or the bounded wait ends.
  async function savedState(uid, elements) {
    const want = liveSignature(elements);
    const steps = Math.max(0, Math.ceil(saveWaitMs / SAVE_STEP_MS));
    let readable = false;
    for (let i = 0; i <= steps; i++) {
      let saved = null;
      try { saved = host?.drawing?.(uid) ?? null; } catch { saved = null; }
      if (Array.isArray(saved?.elements)) {
        readable = true;
        if (liveSignature(saved.elements) === want) return "saved";
      }
      if (i < steps) await sleep(SAVE_STEP_MS);
    }
    return readable ? "unsaved" : "unknown";
  }

  // The one write path. base: extra elements added in the same write (a template). expectedRevision: checked when given.
  async function writeOps(ed, { ops, base = null, expectedRevision, label, requestId }) {
    const prep = await prepareImageOps(ops, ed);
    if (prep.errors.length) {
      return coded(prep.tooLarge ? "TOO_LARGE" : "BAD_INPUT", "invalid", { errors: prep.errors, revision: sceneRevision(all(ed.app)), message: "Nothing was written." });
    }
    const current = all(ed.app);
    const rev = sceneRevision(current);
    if (expectedRevision !== undefined && (typeof expectedRevision !== "string" || expectedRevision !== rev)) {
      return coded("STALE_REVISION", "stale", { revision: rev, message: "The drawing changed; read it again and resend with the new revision." });
    }
    const start = base ? [...current, ...base] : current;
    const hasOps = Array.isArray(prep.ops) && prep.ops.length > 0;
    const plan = hasOps || !base
      ? planOps(start, prep.ops, { newId, measure: scenes?.measure })
      : { next: start, created: [], updated: [], deleted: [], selection: null, errors: [] };
    if (plan.errors.length) {
      const link = plan.errors.some((e) => /^link must/.test(e.error));
      return coded(link ? "REFUSED_LINK" : "BAD_INPUT", "invalid", { errors: plan.errors, revision: rev, message: "Nothing was written." });
    }
    const made = plan.created.length ? plan.created.map((c) => c.id) : base ? base.filter((el) => !el.containerId).map((el) => el.id) : null;
    const select = plan.selection ?? made;
    if (prep.files.length) {
      if (typeof ed.app.addFiles !== "function") return coded("UNAVAILABLE", "no-files", { message: "This drawing cannot take new pictures right now.", revision: rev });
      try { ed.app.addFiles(prep.files); } catch (error) { return coded("WRITE_FAILED", "write-failed", { message: String(error?.message || error), revision: rev }); }
    }
    try { scenes?.beforeBulk?.(ed.app, ed.uid, `before ${label}`); } catch { /* the snapshot is best effort */ }
    let written = false;
    try {
      written = !!guard?.guardedWrite?.(ed.app, {
        drawingUid: ed.uid,
        label,
        captureUpdate: "IMMEDIATELY",
        next: plan.next,
        ...(select ? { appState: { selectedElementIds: Object.fromEntries(select.map((id) => [id, true])), selectedGroupIds: {} } } : {}),
      });
    } catch (error) {
      return coded("WRITE_FAILED", "write-failed", { message: String(error?.message || error), revision: rev });
    }
    if (!written) return coded("WRITE_REFUSED", "refused", { revision: rev, message: "The write guard refused a change that would remove most of the drawing. Nothing was written." });
    const after = all(ed.app);
    const saved = await savedState(ed.uid, after);
    return {
      ok: true,
      uid: ed.uid,
      revision: sceneRevision(after),
      created: plan.created,
      updated: plan.updated,
      deleted: plan.deleted,
      applied: true,
      saved,
      receipt: { requestId, at: now(), applied: true, saved, counts: { created: plan.created.length, updated: plan.updated.length, deleted: plan.deleted.length } },
    };
  }

  const listDrawings = {
    name: "px_list_drawings",
    readOnly: true,
    description: "List Excalidraw drawing blocks in the graph (newest edit first) or on one page, with page title and edit time.",
    parameters: {
      type: "object",
      properties: {
        page: { type: "string", description: "Optional page title or page uid to scope the list (element counts are given then)." },
        limit: { type: "integer", minimum: 1, maximum: LIST_CAP, description: "Max drawings (default 50, max 200)." },
      },
      additionalProperties: false,
    },
    execute({ page, limit } = {}) {
      const cap = clamp(limit, 1, LIST_CAP, 50);
      const want = clean(page);
      if (want) {
        let pageUid = null;
        try { pageUid = host?.pageUidByTitle?.(want) ?? null; } catch { pageUid = null; }
        let title = pageUid ? want : null;
        if (!pageUid) {
          try { title = host?.pageTitleOf?.(want) ?? null; } catch { title = null; }
          if (title) pageUid = want;
        }
        if (!pageUid) return coded("NOT_FOUND", `No page ${want}`);
        let uids = [];
        try { uids = host?.drawingsOn?.(pageUid) ?? []; } catch { uids = []; }
        const drawings = uids.slice(0, cap).map((uid) => {
          let count;
          let updated;
          try {
            const d = host?.drawing?.(uid);
            if (Array.isArray(d?.elements)) count = d.elements.filter((el) => el && !el.isDeleted).length;
            updated = d?.editTime || undefined;
          } catch { /* counts are best effort */ }
          return { uid, pageTitle: title, pageUid, ...(count !== undefined ? { elementCount: count } : {}), ...(updated ? { updated } : {}) };
        });
        return { ok: true, drawings, count: drawings.length, truncated: uids.length > drawings.length };
      }
      let rows = [];
      try { rows = api?.data?.q?.(DRAWINGS_QUERY) ?? []; } catch (error) { return coded("INTERNAL", `Query failed: ${String(error?.message || error)}`); }
      const sorted = [...rows].sort((a, b) => (Number(b[3]) || 0) - (Number(a[3]) || 0) || String(a[0]).localeCompare(String(b[0])));
      const drawings = sorted.slice(0, cap).map((r) => ({ uid: r[0], pageTitle: r[2] ?? null, pageUid: r[1] ?? null, ...(Number(r[3]) ? { updated: Number(r[3]) } : {}) }));
      return { ok: true, drawings, count: drawings.length, totalCount: sorted.length, truncated: sorted.length > drawings.length };
    },
  };

  const readScene = {
    name: "px_read_scene",
    readOnly: true,
    description: "Read a drawing's elements in compact form plus its revision. detail 'images' lists the pictures instead (id, fileId, MIME, size, load state, label, tags) without pixels.",
    parameters: {
      type: "object",
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the drawing open full-screen. A closed drawing is read from its saved scene." },
        selectionOnly: { type: "boolean", description: "Only the selected elements and their labels (open drawing only)." },
        includeText: { type: "boolean", description: "Include text and labels (default true)." },
        detail: { type: "string", enum: ["scene", "images"], description: "scene (default) or images. A closed drawing gives no load state or byte size." },
      },
      additionalProperties: false,
    },
    execute({ uid, selectionOnly = false, includeText = true, detail = "scene" } = {}) {
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      if (detail !== "scene" && detail !== "images") return coded("BAD_INPUT", "detail must be scene or images");
      if (selectionOnly && !s.open) return coded("NOT_OPEN", "selectionOnly needs the drawing open full-screen");
      if (detail === "images") {
        const images = imageInventory(s.elements, s.open ? filesOf(s.app) : null);
        return { ok: true, uid: s.uid, revision: sceneRevision(s.elements), open: s.open, images: images.slice(0, 500), count: images.length, truncated: images.length > 500 };
      }
      const text = includeText !== false;
      if (selectionOnly) {
        const packet = selectionPacket({ elements: s.elements, selectedIds: selectedOf(s.app), drawingUid: s.uid, includeText: text });
        return { ok: true, uid: s.uid, revision: packet.revision, open: true, elements: packet.selection, count: packet.count, truncated: packet.truncated };
      }
      const summary = summarizeScene(s.elements, { includeText: text });
      return { ok: true, uid: s.uid, revision: sceneRevision(s.elements), open: s.open, elements: summary.elements, count: summary.total, truncated: summary.truncated };
    },
  };

  const revision = {
    name: "px_revision",
    readOnly: true,
    description: "Current revision (short hash) of a drawing, to check whether it changed since px_read_scene.",
    parameters: {
      type: "object",
      properties: { uid: { type: "string", description: "Drawing block uid; default the open drawing." } },
      additionalProperties: false,
    },
    execute({ uid } = {}) {
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      return { ok: true, uid: s.uid, open: s.open, revision: sceneRevision(s.elements), count: s.elements.filter((el) => el && !el.isDeleted).length };
    },
  };

  const apply = {
    name: "px_apply",
    readOnly: false,
    description: "Change the open drawing in one undo step: add, update, delete, move or select elements, place pictures. Needs expectedRevision from px_read_scene and a unique requestId. See px_guide.",
    parameters: {
      type: "object",
      required: ["expectedRevision", "requestId", "ops"],
      properties: {
        uid: { type: "string", description: "Drawing block uid; must be the drawing open full-screen." },
        expectedRevision: { type: "string", description: "Revision from px_read_scene or px_revision; a mismatch writes nothing." },
        requestId: { type: "string", description: "1-80 chars [A-Za-z0-9_.-]; a repeat returns the first receipt without writing again." },
        ops: {
          type: "array",
          maxItems: MAX_OPS,
          description: "{op:'add',element:{type,x,y,width?,height?,text?,label?,points?,start?,end?,id?,...}} (an arrow or line with both start and end element ids needs no x, y or points: {type:'arrow',start:'A',end:'B',label?}), {op:'update',id,set:{...}}, {op:'delete',id}, {op:'move',id,dx,dy}, {op:'select',ids}, {op:'image',src|fileId,x,y,scale?,anchor?,label?,tags?}, {op:'imageMeta',id,label?,tags?}.",
          items: { type: "object" },
        },
      },
      additionalProperties: false,
    },
    async execute({ uid, expectedRevision, requestId, ops } = {}) {
      if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return coded("BAD_INPUT", "requestId must be 1-80 characters of letters, digits, _ . -");
      const fingerprint = JSON.stringify({ uid: clean(uid) || openEditor()?.uid || null, ops: ops ?? null });
      const prior = receipts.get(requestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) return coded("BAD_INPUT", "requestId was already used for different ops; use a new requestId");
        return { ...structuredClone(prior.result), replayed: true };
      }
      const ed = liveTarget(uid);
      if (ed.error) return coded("NOT_OPEN", "not-open", { message: `${ed.error}. px_apply never writes a closed drawing.` });
      if (locks.has(ed.uid)) return coded("BUSY", "busy", { message: "A write to this drawing is still running; retry after the first call returns." });
      locks.add(ed.uid);
      try {
        const result = await writeOps(ed, { ops, expectedRevision: typeof expectedRevision === "string" ? expectedRevision : null, label: "Agent apply", requestId });
        if (!result.ok) return result;
        receipts.set(requestId, { fingerprint, result: structuredClone(result) });
        while (receipts.size > RECEIPT_CAP) receipts.delete(receipts.keys().next().value);
        return result;
      } finally {
        locks.delete(ed.uid);
      }
    },
  };

  const getSelection = {
    name: "px_get_selection",
    readOnly: true,
    description: "The selected elements of the open drawing (with their labels) in px_read_scene form, their bounds and the revision.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute() {
      const ed = liveTarget("");
      if (ed.error) return coded("NOT_OPEN", ed.error);
      const packet = selectionPacket({ elements: all(ed.app), selectedIds: selectedOf(ed.app), drawingUid: ed.uid, pageTitle: pageTitleOf(ed.uid) });
      return { ok: true, ...packet };
    },
  };

  const listCommands = {
    name: "px_list_commands",
    readOnly: true,
    description: "List Plexus commands (id, label, group, and when and hint where known). Rows with interactive: true need a person; px_run_command refuses them. Pass query to filter, e.g. 'align'.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Case-insensitive; every word must appear in the label, id or group." },
        group: { type: "string", description: "Exact group name, case-insensitive." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Max commands to return (default 500)." },
      },
      additionalProperties: false,
    },
    execute({ query, group, limit } = {}) {
      let commands = [];
      try { commands = publicApi?.commands?.() ?? []; } catch { commands = []; }
      if (!Array.isArray(commands)) commands = [];
      const words = clean(query).toLowerCase().split(/\s+/).filter(Boolean);
      const wantGroup = clean(group).toLowerCase();
      const matches = commands.filter((c) => {
        if (wantGroup && String(c?.group ?? "").toLowerCase() !== wantGroup) return false;
        const hay = `${c?.label ?? ""} ${c?.id ?? ""} ${c?.group ?? ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
      const slice = matches.slice(0, clamp(limit, 1, 500, 500)).map((c) => ({
        ...c,
        ...(c?.when !== undefined ? { when: c.when } : {}),
        ...(typeof c?.hint === "string" && c.hint ? { hint: c.hint } : {}),
      }));
      return { ok: true, commands: slice, count: slice.length, total: matches.length, truncated: matches.length > slice.length };
    },
  };

  const runCommand = {
    name: "px_run_command",
    readOnly: false,
    description: "Run one Plexus command by id. A command that needs input takes it from answers (an object per form, an id or index per pick); nothing opens.",
    parameters: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", minLength: 1, description: "Command id from px_list_commands." },
        answers: { type: "array", description: "Optional answers for the command's prompts, in order.", items: {} },
      },
      additionalProperties: false,
    },
    async execute({ id, answers } = {}) {
      const want = clean(id);
      if (!want) return coded("BAD_INPUT", "id is required");
      if (!publicApi?.run) return coded("UNAVAILABLE", "Commands are unavailable");
      const result = await publicApi.run(want, { answers: Array.isArray(answers) ? answers : [] });
      return result && result.ok === false ? withCode(result, codeForRun(result)) : result;
    },
  };

  const exportImage = {
    name: "px_export_image",
    readOnly: true,
    description: "Export a drawing as PNG (saved scene) or SVG (open drawing or its selection). images placeholder or none and maxBytes keep a picture-heavy SVG small; see px_guide images.",
    parameters: {
      type: "object",
      required: ["format"],
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the open drawing." },
        format: { type: "string", enum: ["png", "svg"] },
        selectionOnly: { type: "boolean", description: "SVG of the selected elements only (open drawing)." },
        maxWidth: { type: "integer", minimum: 64, maximum: 2000, description: "PNG width cap in pixels (default 800)." },
        images: { type: "string", enum: ["original", "placeholder", "none"], description: "SVG only: how pictures appear. Default original." },
        originalIds: { type: "array", items: { type: "string" }, description: "With images placeholder or none: picture element ids that stay original." },
        maxBytes: { type: "integer", minimum: 1000, maximum: MAX_BYTES_CAP, description: "Result size cap. SVG: the largest pictures become placeholders until it fits." },
      },
      additionalProperties: false,
    },
    async execute({ uid, format, selectionOnly = false, maxWidth, images = "original", originalIds, maxBytes } = {}) {
      if (format !== "png" && format !== "svg") return coded("BAD_INPUT", "format must be png or svg");
      if (images !== "original" && images !== "placeholder" && images !== "none") return coded("BAD_INPUT", "images must be original, placeholder or none");
      if (maxBytes !== undefined && !(Number.isInteger(maxBytes) && maxBytes >= 1000 && maxBytes <= MAX_BYTES_CAP)) return coded("BAD_INPUT", "maxBytes must be a whole number from 1000 to 33554432");
      if (originalIds !== undefined && !(Array.isArray(originalIds) && originalIds.length <= 500 && originalIds.every((id) => typeof id === "string"))) return coded("BAD_INPUT", "originalIds must be a list of element ids");
      if (format === "png") {
        if (selectionOnly) return coded("BAD_INPUT", "selectionOnly needs format svg");
        if (images !== "original") return coded("BAD_INPUT", "images placeholder and none need format svg");
        const target = clean(uid) || openEditor()?.uid;
        if (!target) return coded("NOT_OPEN", "No drawing is open; pass uid");
        const width = clamp(maxWidth, 64, 2000, 800);
        let blob = null;
        try { blob = await publicApi?.thumbnail?.(target, { maxWidth: width, render: true }); } catch { blob = null; }
        if (!blob || typeof blob.arrayBuffer !== "function") return coded("EXPORT_FAILED", `Could not render drawing ${target}`);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dataUrl = `data:image/png;base64,${toBase64(bytes)}`;
        if (dataUrl.length > PNG_CHARS_CAP || (maxBytes !== undefined && bytes.length > maxBytes)) return coded("TOO_LARGE", "The image is too large; lower maxWidth or use svg with images placeholder");
        return { ok: true, uid: target, format: "png", mimeType: "image/png", bytes: bytes.length, maxWidth: width, dataUrl, source: "saved" };
      }
      const ed = liveTarget(uid);
      if (ed.error) return coded("NOT_OPEN", `${ed.error}. SVG export needs the open drawing.`);
      const scene = publicApi?.scene?.(ed.uid);
      if (!scene?.exportSvg) return coded("UNAVAILABLE", "The drawing is not ready");
      let ids;
      if (selectionOnly) {
        ids = selectedOf(ed.app);
        if (!ids.length) return coded("BAD_INPUT", "Nothing is selected");
      }
      let svg;
      try { svg = await scene.exportSvg(ids); } catch (error) { return coded("EXPORT_FAILED", `Export failed: ${String(error?.message || error)}`); }
      if (typeof svg !== "string" || !svg) return coded("EXPORT_FAILED", "Export returned nothing");
      let imageReceipt;
      if (images !== "original" || maxBytes !== undefined) {
        const elements = all(ed.app);
        const labels = new Map();
        const keep = new Set();
        const wanted = new Set(originalIds ?? []);
        for (const row of imageInventory(elements, filesOf(ed.app))) {
          if (!row.fileId) continue;
          const text = row.label || (row.tags && row.tags.join(", ")) || "";
          if (text) labels.set(row.fileId, text);
          if (wanted.has(row.id)) keep.add(row.fileId);
        }
        const out = applyImagePolicy(svg, { mode: images, keep, labels, maxBytes: maxBytes ?? null });
        svg = out.svg;
        imageReceipt = out.receipt;
      }
      if (svg.length > SVG_CHARS_CAP || (maxBytes !== undefined && svg.length > maxBytes)) {
        return coded("TOO_LARGE", maxBytes !== undefined ? "The SVG is still over maxBytes; export a selection or raise maxBytes" : "The SVG is too large; export a selection or set images to placeholder", imageReceipt ? { images: imageReceipt } : {});
      }
      return { ok: true, uid: ed.uid, format: "svg", mimeType: "image/svg+xml", bytes: svg.length, svg, revision: sceneRevision(all(ed.app)), source: "live", ...(imageReceipt ? { images: imageReceipt } : {}) };
    },
  };

  const status = {
    name: "px_status",
    readOnly: true,
    description: "Readiness report: Plexus and API version, the open drawing, whether Compass and Plexus Diagram are present, command and tool counts, the error codes, and a list of problems.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute() {
      const problems = [];
      let graph = null;
      try { graph = host?.graphName?.() ?? null; } catch { graph = null; }
      if (!graph) problems.push("Roam graph is not available");
      let commandCount = null;
      try { commandCount = publicApi?.commands?.().length ?? null; } catch { commandCount = null; }
      if (!publicApi) problems.push("The Plexus API is not available");
      else if (!commandCount) problems.push("No commands are registered yet");
      const open = openEditor();
      let compass = false;
      try { compass = !!compassApi(win); } catch { compass = false; }
      let diagram = false;
      try {
        diagram = !!win?.RoamPlexusDiagram || Object.keys(win?.RoamExtensionTools ?? {}).some((k) => /diagram/i.test(k));
      } catch { diagram = false; }
      return {
        ok: true,
        ready: problems.length === 0,
        version: String(version),
        apiVersion: publicApi?.apiVersion ?? null,
        open: open ? { uid: open.uid, pageTitle: pageTitleOf(open.uid) } : null,
        compass,
        plexusDiagram: diagram,
        commands: commandCount,
        tools: list.length + extraToolCount,
        errorCodes: [...ERROR_CODE_LIST],
        problems,
      };
    },
  };

  const createDrawing = {
    name: "px_create_drawing",
    readOnly: false,
    description: "Create a drawing block on a page, under a block, or on a new page Drawings/<name>. With ops or a template it opens the drawing on screen to fill it; do that only when the person expects it.",
    parameters: {
      type: "object",
      properties: {
        page: { type: "string", description: "Title of an existing page to add the drawing to." },
        parentUid: { type: "string", description: "Block or page uid to add the drawing under." },
        name: { type: "string", description: "Name for a new page Drawings/<name>. Refused when it exists." },
        template: { type: "string", description: "A starter name or a template from the Plexus/Templates page." },
        ops: { type: "array", maxItems: MAX_OPS, items: { type: "object" }, description: "First batch, the same ops px_apply takes." },
      },
      additionalProperties: false,
    },
    async execute({ page, parentUid, name, template, ops } = {}) {
      const given = [page, parentUid, name].filter((v) => v !== undefined && v !== null && v !== "");
      if (given.length !== 1 || given.some((v) => typeof v !== "string")) return coded("BAD_INPUT", "Give exactly one of page, parentUid or name");
      if (template !== undefined && typeof template !== "string") return coded("BAD_INPUT", "template must be a name");
      if (ops !== undefined && !Array.isArray(ops)) return coded("BAD_INPUT", "ops must be a list");
      if (ops !== undefined && ops.length > MAX_OPS) return coded("BAD_INPUT", `At most ${MAX_OPS} ops per call`);
      const wantsContent = (Array.isArray(ops) && ops.length > 0) || !!clean(template);
      if (wantsContent && openEditor()) return coded("BUSY", "another-drawing-open", { message: "Another drawing is open full-screen; close it, or create without ops or template." });
      let args;
      if (clean(page)) {
        let pageUid = null;
        try { pageUid = host?.pageUidByTitle?.(clean(page)) ?? null; } catch { pageUid = null; }
        if (!pageUid) return coded("NOT_FOUND", "That page does not exist");
        args = { pageUid, order: "last" };
      } else if (clean(parentUid)) {
        const want = clean(parentUid);
        let known = false;
        try { known = !!host?.blockInfo?.(want) || host?.pageTitleOf?.(want) != null; } catch { known = false; }
        if (!known) return coded("NOT_FOUND", "That block or page does not exist");
        args = { parentUid: want, order: "last" };
      } else {
        const title = String(name).replace(/\[\[|\]\]|#/g, "").replace(/\s+/g, " ").trim();
        if (!title || title.length > NAME_MAX) return coded("BAD_INPUT", `name must be 1 to ${NAME_MAX} characters`);
        let exists = null;
        try { exists = host?.pageUidByTitle?.(`Drawings/${title}`) ?? null; } catch { exists = null; }
        if (exists) return coded("ALREADY_EXISTS", "A drawing page with that name exists");
        args = { title };
      }
      let base = null;
      if (clean(template)) {
        const found = templateElements(clean(template));
        if (!found) return coded("NOT_FOUND", "No starter or template with that name", { templates: templateNames() });
        base = found;
      }
      if (Array.isArray(ops) && ops.length && !ops.some((o) => isPlain(o) && o.op === "image")) {
        const dry = planOps(base ?? [], ops, { newId, measure: scenes?.measure });
        if (dry.errors.length) return coded("BAD_INPUT", "invalid", { errors: dry.errors, message: "Nothing was created." });
      }
      if (locks.has("create")) return coded("BUSY", "busy", { message: "A drawing is still being created; retry after the first call returns." });
      locks.add("create");
      try {
        let made;
        try { made = await publicApi?.create?.(args); } catch (error) { return coded("WRITE_FAILED", "create-failed", { message: String(error?.message || error) }); }
        if (!made?.uid) return coded("UNAVAILABLE", "The drawing could not be created");
        const where = { uid: made.uid, pageUid: made.pageUid ?? null };
        if (!wantsContent) return { ok: true, ...where, opened: false, created: [], revision: sceneRevision([]) };
        try { await publicApi.whenOpen(made.uid); } catch (error) { return coded("NOT_OPEN", "open-failed", { ...where, message: `The drawing was created but could not be opened to fill it: ${String(error?.message || error)}` }); }
        const ed = openEditor();
        if (!ed || ed.uid !== made.uid) return coded("NOT_OPEN", "open-failed", { ...where, message: "The drawing was created but is not open to fill." });
        const result = await writeOps(ed, { ops, base, label: "Agent create", requestId: null });
        if (!result.ok) return { ...result, ...where, message: `${result.message ?? ""} The empty drawing was created.`.trim() };
        const { receipt: _receipt, ...rest } = result;
        return { ...rest, ...where, opened: true };
      } finally {
        locks.delete("create");
      }
    },
  };

  function templateNames() {
    const out = STARTERS.map((s) => s.name);
    for (const row of userTemplateRows()) out.push(row.name);
    return out.slice(0, 50);
  }

  function userTemplateRows() {
    let pageUid = null;
    try { pageUid = host?.pageUidByTitle?.(TEMPLATES_PAGE) ?? null; } catch { pageUid = null; }
    if (!pageUid) return [];
    let children = [];
    try { children = host?.pullBlock?.(pageUid)?.children ?? []; } catch { children = []; }
    return children.map((c) => ({ uid: c.uid, name: plainText(c.string) })).filter((r) => r.name);
  }

  // Fresh-id elements of a starter or user template, centred at the origin, or null when the name is unknown.
  function templateElements(want) {
    const lower = want.toLowerCase();
    const starter = STARTERS.find((s) => s.id === lower || s.name.toLowerCase() === lower);
    let source = null;
    if (starter) {
      source = buildStarter(starter, { measure: scenes?.measure });
    } else {
      const row = userTemplateRows().find((r) => r.name.toLowerCase() === lower);
      if (!row) return null;
      let drawingUid = null;
      try { drawingUid = host?.pullBlock?.(row.uid)?.children.find((k) => DRAWING_BLOCK.test(k.string))?.uid ?? null; } catch { drawingUid = null; }
      const saved = drawingUid ? host?.drawing?.(drawingUid) : null;
      source = liveElements(saved?.elements);
    }
    if (!source?.length) return null;
    return remapForInsert(source, { newId });
  }

  const checkLayoutTool = {
    name: "px_check_layout",
    readOnly: true,
    description: "Check a drawing for duplicate ids, bad numbers, overflowing labels, overlaps, broken arrow ends and stray elements. Also gives its bounds and free space for new shapes.",
    parameters: {
      type: "object",
      properties: { uid: { type: "string", description: "Drawing block uid; default the open drawing. A closed drawing is read from its saved scene." } },
      additionalProperties: false,
    },
    execute({ uid } = {}) {
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      const report = checkLayout(s.elements);
      return { ok: true, uid: s.uid, open: s.open, revision: sceneRevision(s.elements), ...report };
    },
  };

  const inspectLibraryTool = {
    name: "px_inspect_library",
    readOnly: true,
    description: "Describe the text of a library file: item count, each item's size, groups, bound text, missing pictures, and a content hash. Changes nothing.",
    parameters: {
      type: "object",
      required: ["text"],
      properties: { text: { type: "string", description: "The library file's contents (JSON), at most 5 MB." } },
      additionalProperties: false,
    },
    execute({ text } = {}) {
      const out = inspectLibrary(text);
      if (!out.ok) return coded(out.reason === "too-large" ? "TOO_LARGE" : "BAD_INPUT", out.error);
      return out;
    },
  };

  const guideTool = {
    name: "px_guide",
    readOnly: true,
    description: `Short how-to with worked px_apply examples. Topics: ${TOPIC_NAMES.join(", ")}. Call without a topic for the list.`,
    parameters: {
      type: "object",
      properties: { topic: { type: "string", enum: [...TOPIC_NAMES], description: "One topic; leave out for the list." } },
      additionalProperties: false,
    },
    execute({ topic } = {}) {
      const out = guideFor(topic);
      return out.ok ? out : coded("NOT_FOUND", "Unknown topic", { topics: out.topics });
    },
  };

  const list = [listDrawings, readScene, revision, apply, getSelection, listCommands, runCommand, exportImage, status, createDrawing, checkLayoutTool, inspectLibraryTool, guideTool];
  return list;
}
