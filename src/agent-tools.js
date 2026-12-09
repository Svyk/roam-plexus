import { MAX_OPS, planOps, sceneRevision, selectionPacket, summarizeScene } from "./model/agent-ops.js";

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

export function createAgentTools({ host, publicApi, api, scenes, guard, native, now = () => Date.now(), rnd = Math.random } = {}) {
  const receipts = new Map();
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
    if (!ed) return { error: want ? `Drawing ${want} is not open; open it full-screen first` : "No drawing is open; pass uid or open one full-screen" };
    if (want && want !== ed.uid) return { error: `Drawing ${want} is not open (${ed.uid} is); open it full-screen first` };
    return ed;
  };
  // Elements of uid: live when it is the open drawing, else from its saved block props.
  const sceneOf = (uid) => {
    const ed = openEditor();
    const want = clean(uid) || ed?.uid;
    if (!want) return { error: "No drawing is open; pass uid" };
    if (ed && ed.uid === want) return { uid: want, open: true, app: ed.app, elements: all(ed.app) };
    let drawing = null;
    try { drawing = host?.drawing?.(want) ?? null; } catch { drawing = null; }
    if (!drawing || !Array.isArray(drawing.elements)) return { error: `Block ${want} is not a drawing with a saved scene` };
    return { uid: want, open: false, app: null, elements: drawing.elements };
  };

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
        if (!pageUid) return { ok: false, error: `No page ${want}` };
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
      try { rows = api?.data?.q?.(DRAWINGS_QUERY) ?? []; } catch (error) { return { ok: false, error: `Query failed: ${String(error?.message || error)}` }; }
      const sorted = [...rows].sort((a, b) => (Number(b[3]) || 0) - (Number(a[3]) || 0) || String(a[0]).localeCompare(String(b[0])));
      const drawings = sorted.slice(0, cap).map((r) => ({ uid: r[0], pageTitle: r[2] ?? null, pageUid: r[1] ?? null, ...(Number(r[3]) ? { updated: Number(r[3]) } : {}) }));
      return { ok: true, drawings, count: drawings.length, totalCount: sorted.length, truncated: sorted.length > drawings.length };
    },
  };

  const readScene = {
    name: "px_read_scene",
    readOnly: true,
    description: "Read a drawing's elements in compact form (id, type, geometry, text, label, links, bindings, non-default style) plus its revision.",
    parameters: {
      type: "object",
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the drawing open full-screen. A closed drawing is read from its saved scene." },
        selectionOnly: { type: "boolean", description: "Only the selected elements and their labels (open drawing only)." },
        includeText: { type: "boolean", description: "Include text and labels (default true)." },
      },
      additionalProperties: false,
    },
    execute({ uid, selectionOnly = false, includeText = true } = {}) {
      const s = sceneOf(uid);
      if (s.error) return { ok: false, error: s.error };
      if (selectionOnly && !s.open) return { ok: false, error: "selectionOnly needs the drawing open full-screen" };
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
      if (s.error) return { ok: false, error: s.error };
      return { ok: true, uid: s.uid, open: s.open, revision: sceneRevision(s.elements), count: s.elements.filter((el) => el && !el.isDeleted).length };
    },
  };

  const apply = {
    name: "px_apply",
    readOnly: false,
    description: "Change the open drawing in one undo step: add, update, delete, move or select elements. Needs expectedRevision from px_read_scene and a unique requestId.",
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
          description: "{op:'add',element:{type,x,y,width?,height?,text?,label?,points?,start?,end?,id?,...}} (an arrow or line with both start and end element ids needs no x, y or points: {type:'arrow',start:'A',end:'B',label?}), {op:'update',id,set:{...}}, {op:'delete',id}, {op:'move',id,dx,dy}, {op:'select',ids}.",
          items: { type: "object" },
        },
      },
      additionalProperties: false,
    },
    execute({ uid, expectedRevision, requestId, ops } = {}) {
      if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return { ok: false, error: "requestId must be 1-80 characters of letters, digits, _ . -" };
      const fingerprint = JSON.stringify({ uid: clean(uid) || openEditor()?.uid || null, ops: ops ?? null });
      const prior = receipts.get(requestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) return { ok: false, error: "requestId was already used for different ops; use a new requestId" };
        return { ...structuredClone(prior.result), replayed: true };
      }
      const ed = liveTarget(uid);
      if (ed.error) return { ok: false, error: "not-open", message: `${ed.error}. px_apply never writes a closed drawing.` };
      const current = all(ed.app);
      const rev = sceneRevision(current);
      if (typeof expectedRevision !== "string" || expectedRevision !== rev) return { ok: false, error: "stale", revision: rev, message: "The drawing changed; read it again and resend with the new revision." };
      const plan = planOps(current, ops, { newId, measure: scenes?.measure });
      if (plan.errors.length) return { ok: false, error: "invalid", errors: plan.errors, revision: rev, message: "Nothing was written." };
      const select = plan.selection ?? (plan.created.length ? plan.created.map((c) => c.id) : null);
      try { scenes?.beforeBulk?.(ed.app, ed.uid, "before Agent apply"); } catch { /* the snapshot is best effort */ }
      let written = false;
      try {
        written = !!guard?.guardedWrite?.(ed.app, {
          drawingUid: ed.uid,
          label: "Agent apply",
          captureUpdate: "IMMEDIATELY",
          next: plan.next,
          ...(select ? { appState: { selectedElementIds: Object.fromEntries(select.map((id) => [id, true])), selectedGroupIds: {} } } : {}),
        });
      } catch (error) {
        return { ok: false, error: "write-failed", message: String(error?.message || error), revision: rev };
      }
      if (!written) return { ok: false, error: "refused", revision: rev, message: "The write guard refused a change that would remove most of the drawing. Nothing was written." };
      const result = {
        ok: true,
        uid: ed.uid,
        revision: sceneRevision(all(ed.app)),
        created: plan.created,
        updated: plan.updated,
        deleted: plan.deleted,
        receipt: { requestId, at: now(), counts: { created: plan.created.length, updated: plan.updated.length, deleted: plan.deleted.length } },
      };
      receipts.set(requestId, { fingerprint, result: structuredClone(result) });
      while (receipts.size > RECEIPT_CAP) receipts.delete(receipts.keys().next().value);
      return result;
    },
  };

  const getSelection = {
    name: "px_get_selection",
    readOnly: true,
    description: "The selected elements of the open drawing (with their labels) in px_read_scene form, their bounds and the revision.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute() {
      const ed = liveTarget("");
      if (ed.error) return { ok: false, error: ed.error };
      const packet = selectionPacket({ elements: all(ed.app), selectedIds: selectedOf(ed.app), drawingUid: ed.uid, pageTitle: pageTitleOf(ed.uid) });
      return { ok: true, ...packet };
    },
  };

  const listCommands = {
    name: "px_list_commands",
    readOnly: true,
    description: "List Plexus commands (id, label, group). Rows with interactive: true need a person; px_run_command refuses them. Pass query to filter, e.g. 'align'.",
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
      const slice = matches.slice(0, clamp(limit, 1, 500, 500));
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
      if (!want) return { ok: false, error: "id is required" };
      if (!publicApi?.run) return { ok: false, error: "Commands are unavailable" };
      return publicApi.run(want, { answers: Array.isArray(answers) ? answers : [] });
    },
  };

  const exportImage = {
    name: "px_export_image",
    readOnly: true,
    description: "Export a drawing as PNG (saved scene, data URL) or SVG (open drawing, or its selection). format is required: png or svg.",
    parameters: {
      type: "object",
      required: ["format"],
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the open drawing." },
        format: { type: "string", enum: ["png", "svg"] },
        selectionOnly: { type: "boolean", description: "SVG of the selected elements only (open drawing)." },
        maxWidth: { type: "integer", minimum: 64, maximum: 2000, description: "PNG width cap in pixels (default 800)." },
      },
      additionalProperties: false,
    },
    async execute({ uid, format, selectionOnly = false, maxWidth } = {}) {
      if (format !== "png" && format !== "svg") return { ok: false, error: "format must be png or svg" };
      if (format === "png") {
        if (selectionOnly) return { ok: false, error: "selectionOnly needs format svg" };
        const target = clean(uid) || openEditor()?.uid;
        if (!target) return { ok: false, error: "No drawing is open; pass uid" };
        const width = clamp(maxWidth, 64, 2000, 800);
        let blob = null;
        try { blob = await publicApi?.thumbnail?.(target, { maxWidth: width, render: true }); } catch { blob = null; }
        if (!blob || typeof blob.arrayBuffer !== "function") return { ok: false, error: `Could not render drawing ${target}` };
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dataUrl = `data:image/png;base64,${toBase64(bytes)}`;
        if (dataUrl.length > PNG_CHARS_CAP) return { ok: false, error: "The image is too large; lower maxWidth" };
        return { ok: true, uid: target, format: "png", mimeType: "image/png", bytes: bytes.length, maxWidth: width, dataUrl, source: "saved" };
      }
      const ed = liveTarget(uid);
      if (ed.error) return { ok: false, error: `${ed.error}. SVG export needs the open drawing.` };
      const scene = publicApi?.scene?.(ed.uid);
      if (!scene?.exportSvg) return { ok: false, error: "The drawing is not ready" };
      let ids;
      if (selectionOnly) {
        ids = selectedOf(ed.app);
        if (!ids.length) return { ok: false, error: "Nothing is selected" };
      }
      let svg;
      try { svg = await scene.exportSvg(ids); } catch (error) { return { ok: false, error: `Export failed: ${String(error?.message || error)}` }; }
      if (typeof svg !== "string" || !svg) return { ok: false, error: "Export returned nothing" };
      if (svg.length > SVG_CHARS_CAP) return { ok: false, error: "The SVG is too large; export a selection" };
      return { ok: true, uid: ed.uid, format: "svg", mimeType: "image/svg+xml", bytes: svg.length, svg, revision: sceneRevision(all(ed.app)), source: "live" };
    },
  };

  return [listDrawings, readScene, revision, apply, getSelection, listCommands, runCommand, exportImage];
}
