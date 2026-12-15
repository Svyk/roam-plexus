// Printing: one dialog for frames, the selection or the whole drawing (paper, orientation, margin, fit, tiling, handouts,
// page ranges), and a "Printable layout" that lays page-sized frames over the content. The browser's print dialog does the
// printing, and "Save as PDF" there gives the PDF. Pure logic lives in src/model/print-tools.js.
import { baseElement } from "../model/embeds.js";
import { backsPageHtml, paginateBacks } from "../model/back-export.js";
import { exportBacks } from "../model/back-text.js";
import { flipBackOf } from "../model/flip-draw.js";
import { commonBounds } from "../model/scene.js";
import { liveFrames, unitIds } from "../model/frame-tools.js";
import { orderFrames, presentFrames } from "../model/slides.js";
import { isMarker, markerPrintItems, withoutMarkerIds } from "../model/marker-tools.js";
import {
  buildSheetsHtml, defaultChoice, describePlan, layoutFrames, maxMmByItem, nextPageNumber, notesLines, notesRegionFor, PAPER_LABELS, planPrint,
  previewPages, printFields, readPrintChoice, renderScale, SLIDE_MM,
} from "../model/print-tools.js";
import { bump, replaceById } from "../model/elements.js";
import {
  exportRect, LIFT_CAP_TEXT, LIFT_CORE, MAX_LIFT_SHEETS, newSheetId, planSheetWrites, sheetGeometry, sheetIdsQuery, sheetRecord,
  SHEET_CONTAINER, takenIds,
} from "../model/lift-sheet.js";
import { sharedWriteLimiter } from "../host/write-limiter.js";
import {
  firstPageBox, makePage, nextSlot, orderPages, pageCountText, pageData, pageFrames, PAGE_PAPERS, rotatePage, summarize,
} from "../model/print-pages.js";
import { printPages } from "../view/print.js";
import { openPrintDialog } from "../view/print-dialog.js";
import { openPrintStrip } from "../view/print-strip.js";

export const id = "print";
export const group = "Print";

const MAX_IMAGES = 100;
const PAD = 10;
const last = new Map();
let dialog = null;
let job = null;
let strip = null;
const MAX_PAGES = 400;
const REFRESH_MS = 150;

// "Include frame outlines & names": a print default the settings may hold; the dialog box starts from it, else from
// what the drawing shows now. Off draws frames without their border and title; their clipping stays.
export const PRINT_FRAMES_KEY = "printIncludeFrames";
const FRAME_RENDERING = { enabled: true, name: true, outline: true, clip: true };
const renderingOf = (current) => (current && typeof current === "object" ? current : FRAME_RENDERING);
export const framesShownIn = (current) => {
  const fr = renderingOf(current);
  return fr.enabled !== false && fr.outline !== false && fr.name !== false;
};
// The frameRendering to export with, or null when the drawing already shows frames the way the print wants them.
export function frameRenderingFor(current, include) {
  if (typeof include !== "boolean" || include === framesShownIn(current)) return null;
  const fr = renderingOf(current);
  return include ? { ...fr, enabled: true, outline: true, name: true } : { ...fr, outline: false, name: false };
}

export function commands(env) {
  // Lift marks (print for markup): the mark renderer and its layout come from the lift core shared with Plexus Diagram
  // (env.lift = { available, renderMarks, layout }); a host that injects { available: () => false } hides the checkbox.
  const lift = env.lift ?? LIFT_CORE;
  const liftOn = () => (lift.available ?? LIFT_CORE.available)() === true;
  const liftLayout = () => lift.layout ?? LIFT_CORE.layout;
  const planOpts = () => ({ liftLayout: liftLayout() });
  const stateOf = (ed) => { try { return ed.app?.state; } catch { return undefined; } };
  const settingsChoice = () => {
    const s = env.settings?.() ?? {};
    const paper = String(s.printSize ?? "letter").toLowerCase();
    const margin = Number(s.printMargin);
    const base = { margin: Number.isFinite(margin) ? Math.min(50, Math.max(0, margin)) : 10 };
    if (paper === "16:9") return { ...base, paper: "custom", customW: SLIDE_MM[0], customH: SLIDE_MM[1] };
    return { ...base, paper: ["a4", "letter"].includes(paper) ? paper : "letter" };
  };

  const scene = (ed) => env.plexus?.()?.scene?.(ed.drawingUid) ?? null;

  // The notes pages of an "Include backs" print: the drawing's Notes back, then each numbered card. Nothing when empty.
  const backPages = (ed, items, used, page, margin) => {
    try {
      const ids = new Set(used.flatMap((i) => items[i]?.ids ?? []));
      const elements = env.live(ed.app).filter((el) => ids.has(el.id));
      const pull = (uid) => env.host?.pullBlock?.(uid) ?? null;
      const backs = exportBacks({ elements, drawingUid: ed.drawingUid, pull, mode: flipBackOf(env.settings?.()?.flipBack) });
      if (!backs.any) return [];
      return paginateBacks(backs, { w: page.w, h: page.h, margin }).map((rows) => ({ orient: page.orient, w: page.w, h: page.h, html: backsPageHtml(rows, { margin }) }));
    } catch (error) {
      console.warn("[plexus] print backs failed", error);
      return [];
    }
  };

  // What can be printed, built once per command run. Items are in scene pixels; ids are what the export takes.
  const sources = (ed) => {
    const live = env.live(ed.app);
    const all = env.all(ed.app);
    const frames = orderFrames(live);
    const kept = presentFrames(live);
    const byFrame = new Map();
    const frameOf = new Map();
    for (const el of live) {
      if (!el.frameId || el.id === el.frameId) continue;
      frameOf.set(el.id, el.frameId);
      if (!byFrame.has(el.frameId)) byFrame.set(el.frameId, []);
      byFrame.get(el.frameId).push(el.id);
    }
    for (const el of live) {
      if (el.type === "text" && el.containerId && !el.frameId && frameOf.has(el.containerId)) byFrame.get(frameOf.get(el.containerId)).push(el.id);
    }
    // Every item carries x, y, w, h: the scene rectangle of the picture its export makes (see exportRect). With frame names on,
    // that picture is taller than the frame by the name label, so the plan sizes the cell from it. includeFrames: the print's
    // answer, which decides whether the export shows the names.
    const exportState = (includeFrames) => {
      const state = stateOf(ed);
      const patch = frameRenderingFor(state?.frameRendering, includeFrames);
      return patch ? { ...state, frameRendering: patch } : state;
    };
    const placeFor = (state) => (it) => {
      const r = exportRect(live, it.ids, it.pad, state);
      return r ? { ...it, x: r.x, y: r.y, w: r.w, h: r.h } : { ...it, x: 0, y: 0 };
    };
    const markerHeld = markerPrintItems(live).length > 0;
    const markerIds = new Set(live.filter(isMarker).map((el) => el.id));
    // Markers count as frames: a marker's page is what lies inside it (markerPrintItems); an empty marker has none.
    const frameItems = (list, place, markerItem) => list.flatMap((f, i) => {
      const name = String(f.name ?? "").trim() || `Frame ${i + 1}`;
      if (markerIds.has(f.id)) return markerItem.has(f.id) ? [{ ...markerItem.get(f.id), name }] : [];
      return [place({ key: f.id, name, w: f.width, h: f.height, ids: withoutMarkerIds(all, [f.id, ...(byFrame.get(f.id) ?? [])]), pad: 0, frameId: f.id })];
    });
    // Markers never print: they and their titles are left out of the ids and of the bounds.
    const group = (els, pad, place) => {
      const shown = new Set(withoutMarkerIds(all, els.map((e) => e.id)));
      const kept = els.filter((e) => shown.has(e.id));
      const b = commonBounds(kept);
      if (!b) return [];
      const ids = new Set(kept.map((e) => e.id));
      for (const f of kept) if (f.type === "frame" || f.type === "magicframe") for (const c of unitIds(all, f)) ids.add(c);
      return [place({ key: "all", name: "Drawing", w: b[2] - b[0] + 2 * pad, h: b[3] - b[1] + 2 * pad, ids: withoutMarkerIds(all, [...ids]), pad })];
    };
    const picked = env.selected(ed.app, { groups: true }).filter((el) => !el.isDeleted);
    const cache = new Map();
    return {
      hasFrames: frames.length > 0,
      hasMarkers: markerHeld,
      hasSelection: withoutMarkerIds(all, picked.map((el) => el.id)).length > 0,
      items: (what, skipped, includeFrames) => {
        const place = placeFor(exportState(includeFrames));
        const markerItems = markerPrintItems(live).map(place);
        if (what === "markers") return markerItems;
        const key = `${what === "frames" ? `frames${skipped ? "-kept" : ""}` : what}|${typeof includeFrames === "boolean" ? includeFrames : ""}`;
        if (!cache.has(key)) {
          const markerItem = new Map(markerItems.map((it) => [it.key, it]));
          cache.set(key, what === "frames" ? frameItems(skipped ? kept : frames, place, markerItem) : group(what === "selection" ? picked : live, PAD, place));
        }
        return cache.get(key);
      },
    };
  };

  const notesFor = (ed, frameIds) => {
    const out = new Map();
    const host = env.host;
    if (!host?.regionsOf || !host.pullEmbedContent) return out;
    try {
      const regions = host.regionsOf(ed.drawingUid) ?? [];
      const kids = (r) => host.pullBlock?.(r.uid)?.children?.length ?? 0;
      frameIds.forEach((frameId, i) => {
        const region = notesRegionFor(regions, frameId, kids);
        if (!region) return;
        const content = host.pullEmbedContent(`((${region.uid}))`);
        const lines = notesLines(content?.children ?? []);
        if (lines.length) out.set(i, lines);
      });
    } catch (error) { console.warn("[plexus] print notes failed", error); }
    return out;
  };

  const choiceFrom = (values, ctx) => {
    const read = readPrintChoice(values, last.get("choice") ?? {});
    if (read.error) return read;
    if (values && Object.hasOwn(values, "includeFrames") && ctx.hasFrames) read.choice.includeFrames = values.includeFrames === true || values.includeFrames === "yes";
    if (read.choice.what === "markers" && !ctx.hasMarkers) return { error: "No marker frames hold anything" };
    if (read.choice.what === "selection" && !ctx.hasSelection) return { error: "Select something first" };
    if (read.choice.what === "frames" && !ctx.hasFrames) return { error: "No frames in this drawing" };
    if (!liftOn()) read.choice.lift = false;
    return read;
  };

  const resolveTheme = (choice, ed) => (choice.theme === "shown" ? (ed.app?.state?.theme === "dark" ? "dark" : "light") : choice.theme);

  // The sheet records of a lift print: one batch of block creates through the shared write limiter, after the sheet was handed
  // to the browser. Failing here never undoes the print.
  async function writeSheets(ed, sheets) {
    try {
      const create = env.api?.data?.block?.create;
      if (typeof create !== "function") throw new Error("block create is not available");
      const kids = env.host?.pullBlock?.(ed.drawingUid)?.children ?? [];
      const containerUid = kids.find((c) => String(c?.string ?? "").trim() === SHEET_CONTAINER)?.uid ?? "";
      const plan = planSheetWrites({ drawingUid: ed.drawingUid, containerUid, sheets, generateUid: () => env.api.util.generateUID() });
      if (plan.error) throw new Error(plan.error);
      const limiter = sharedWriteLimiter(env.api ?? env);
      for (const c of plan.creates) {
        await limiter.run(() => create.call(env.api.data.block, {
          location: { "parent-uid": c.parentUid, order: c.order },
          block: { uid: c.uid, string: c.string, ...(c.open === undefined ? {} : { open: c.open }), ...(c.props ? { props: c.props } : {}) },
        }));
      }
    } catch (error) {
      console.warn("[plexus] sheet records failed", error);
      env.toast("Printed, but the sheet records could not be saved", { kind: "error" });
    }
  }

  // Renders what the plan needs, builds the sheet and hands it to the browser. Returns { pages, summary }.
  // labels: Map(item index -> text) printed at the foot of a page (page numbers, frame names).
  async function run(ed, ctx, choice, labels = new Map()) {
    const items = ctx.items(choice.what, choice.skipped, choice.includeFrames);
    const plan = planPrint(items, choice, planOpts());
    if (!plan.ok) { env.toast(plan.error); return null; }
    const withLift = choice.lift === true && liftOn() && !env.scripted?.();
    if (withLift && plan.count > MAX_LIFT_SHEETS) { env.toast(LIFT_CAP_TEXT); return null; }
    if (!plan.total) { env.toast(choice.what === "frames" || choice.what === "markers" ? "No frames to print" : "Nothing to print"); return null; }
    const summary = describePlan(plan);
    if (env.scripted?.()) {
      env.toast(`Would print ${summary}`);
      return { pages: plan.count, total: plan.total, summary, grid: plan.grid, items: items.length, ...(typeof choice.includeFrames === "boolean" ? { includeFrames: choice.includeFrames } : {}) };
    }
    let shown = plan.shown;
    const order = [...plan.used].sort((a, b) => a - b);
    let allowed = new Set(order);
    if (order.length > MAX_IMAGES) {
      allowed = new Set(order.slice(0, MAX_IMAGES));
      shown = shown.filter((p) => p.cells.every((cell) => allowed.has(cell.item)));
      env.toast(`Printing the first ${MAX_IMAGES} of ${order.length} items. Use a page range for the rest.`);
    }
    if (!shown.length) return null;
    const api = scene(ed);
    if (!api?.exportPng) { env.toast("Printing is not available here", { kind: "error" }); return null; }
    env.toast(`Preparing ${summary}…`);
    let restoreFrames = null;
    const win = env.win;
    const urls = new Map();
    const revoke = () => {
      for (const url of urls.values()) { try { win.URL.revokeObjectURL(url); } catch { /* already gone */ } }
      urls.clear();
    };
    const mine = { dispose: () => { revoke(); active?.dispose?.(); } };
    let active = null;
    job?.dispose();
    job = mine;
    try {
      const shownFrames = (() => { try { return ed.app?.state?.frameRendering; } catch { return undefined; } })();
      const framePatch = frameRenderingFor(shownFrames, choice.includeFrames);
      if (framePatch && env.setAppState?.(ed, { frameRendering: framePatch })) {
        const back = { ...renderingOf(shownFrames) };
        restoreFrames = () => { try { env.setAppState(ed, { frameRendering: back }); } catch (error) { console.warn("[plexus] print frame restore failed", error); } };
      }
      const sizes = maxMmByItem(shown);
      const theme = resolveTheme(choice, ed);
      const rects = new Map();
      const liveNow = withLift ? env.live(ed.app) : [];
      let failed = 0;
      for (const i of [...allowed].filter((n) => sizes.has(n))) {
        if (job !== mine) return null;
        const item = items[i];
        if (withLift) {
          const r = exportRect(liveNow, item.ids, item.pad, stateOf(ed));
          if (r) rects.set(i, r);
        }
        const opts = { scale: renderScale(item, sizes.get(i)), theme, padding: item.pad };
        if (choice.background === "white") opts.background = "#ffffff";
        try {
          const blob = await api.exportPng(item.ids, opts);
          const url = blob ? win.URL.createObjectURL(blob) : null;
          if (url) urls.set(i, url); else failed += 1;
        } catch (error) { console.warn("[plexus] print render failed", error); failed += 1; }
      }
      restoreFrames?.();
      restoreFrames = null;
      if (job !== mine) return null;
      const printable = shown.filter((p) => p.cells.every((cell) => urls.has(cell.item)));
      if (!printable.length) { env.toast("Could not render the pages", { kind: "error" }); return null; }
      if (failed) env.toast(`${failed} item${failed === 1 ? "" : "s"} could not be rendered`, { kind: "error" });
      const texts = choice.what === "frames" && (choice.notes !== "none") ? notesFor(ed, items.map((it) => it.frameId)) : new Map();
      const names = new Map(items.map((it, i) => [i, it.name]));
      const extra = choice.backs ? backPages(ed, items, order, printable[0], Math.min(20, Math.max(8, choice.margin))) : [];
      let sheets = [];
      const overlays = new Map();
      if (withLift) {
        let taken;
        try { taken = takenIds(env.api?.data?.q?.(sheetIdsQuery) ?? []); } catch (error) {
          console.warn("[plexus] sheet codes read failed", error);
          env.toast("Could not read the sheet codes", { kind: "error" });
          return null;
        }
        const made = env.now?.() ?? Date.now();
        const render = lift.renderMarks ?? LIFT_CORE.renderMarks;
        for (const page of printable) {
          const rect = rects.get(page.cells[0]?.item);
          const sceneRect = rect ? sheetGeometry(page, rect) : null;
          if (!sceneRect) continue;
          const id = newSheetId(taken, env.random);
          const marks = String(render({ id, w: page.w, h: page.h, layout: liftLayout() }) ?? "");
          if (!marks) continue;
          taken.add(id);
          overlays.set(page.number, marks);
          sheets.push({ id, record: sheetRecord({ id, drawingUid: ed.drawingUid, sceneRect, paper: choice.paper, w: page.w, h: page.h, made, print: { theme, background: choice.background, includeFrames: choice.includeFrames } }) });
        }
      }
      const html = buildSheetsHtml(printable, urls, { title: choice.what === "frames" || choice.what === "markers" ? "Frames" : "Drawing", texts, names, labels, extra, overlays });
      active = printPages({ doc: env.doc, html, print: (w) => w?.print?.() });
      const outcome = await active.done;
      if (sheets.length && outcome?.printed !== false) await writeSheets(ed, sheets);
      return { pages: printable.length, total: plan.total, summary, grid: plan.grid, items: items.length, ...(withLift ? { sheets: sheets.length } : {}) };
    } catch (error) {
      console.warn("[plexus] print failed", error);
      env.toast("Could not print", { kind: "error" });
      return null;
    } finally {
      restoreFrames?.();
      revoke();
      if (job === mine) job = null;
    }
  }

  async function ask(ed, ctx, preset) {
    const prev = last.get("choice") ?? {};
    const initial = {
      ...defaultChoice(), ...settingsChoice(), ...prev, ...preset,
      what: ctx.hasSelection ? "selection" : ctx.hasFrames ? "frames" : "drawing",
      range: "",
    };
    if (preset?.what) initial.what = preset.what;
    initial.backs = env.settings?.()?.exportBacks === true;
    if (initial.what !== "frames" && !preset?.layout) initial.layout = "1";
    const fields = printFields(initial, { hasSelection: ctx.hasSelection, hasFrames: ctx.hasFrames, hasMarkers: ctx.hasMarkers, lift: liftOn() });
    if (ctx.hasFrames) {
      const stored = env.settings?.()?.[PRINT_FRAMES_KEY];
      let include = typeof prev.includeFrames === "boolean" ? prev.includeFrames : typeof stored === "boolean" ? stored : null;
      if (include === null) { try { include = framesShownIn(ed.app?.state?.frameRendering); } catch { include = true; } }
      const at = fields.findIndex((f) => f.key === "backs");
      fields.splice(at < 0 ? fields.length : at, 0, {
        key: "includeFrames", type: "checkbox", label: "Include frame outlines & names", value: include,
        show: (x) => x.what !== "markers",
      });
    }
    if (env.scripted?.()) {
      const values = await env.form({ title: "Print or save as PDF", submitLabel: "Print", fields });
      if (!values) return null;
      const read = choiceFrom(values, ctx);
      if (read.error) { env.toast(read.error); return null; }
      last.set("choice", { ...read.choice, range: "" });
      return read.choice;
    }
    const thumbs = new Map();
    const thumb = async (item) => {
      const choice = thumbs.get("choice");
      const list = ctx.items(choice?.what ?? initial.what, choice?.skipped ?? false, choice?.includeFrames);
      const it = list[item];
      const api = scene(ed);
      if (!it || !api?.exportSvg) return null;
      const svg = await api.exportSvg(it.ids, { padding: it.pad });
      return typeof svg === "string" && svg ? new env.win.Blob([svg], { type: "image/svg+xml" }) : null;
    };
    return new Promise((resolve) => {
      let result = null;
      dialog?.close();
      const handle = openPrintDialog({
        doc: env.doc, fields, submitLabel: "Print", thumb,
        plan: (values) => {
          const read = choiceFrom(values, ctx);
          if (read.error) return { summary: "", error: read.error, preview: { pages: [], more: 0 } };
          thumbs.set("choice", read.choice);
          const plan = planPrint(ctx.items(read.choice.what, read.choice.skipped, read.choice.includeFrames), read.choice, planOpts());
          return { summary: describePlan(plan), error: plan.ok ? "" : plan.error, preview: previewPages(plan) };
        },
        onSubmit: (values) => {
          const read = choiceFrom(values, ctx);
          if (read.error) throw new Error(read.error);
          const plan = planPrint(ctx.items(read.choice.what, read.choice.skipped, read.choice.includeFrames), read.choice, planOpts());
          if (!plan.ok) throw new Error(plan.error);
          if (!plan.total) throw new Error(read.choice.what === "frames" || read.choice.what === "markers" ? "No frames to print" : "Nothing to print");
          result = read.choice;
        },
        onClose: () => { if (dialog === handle) dialog = null; resolve(result); },
      });
      dialog = handle;
      if (!handle) resolve(null);
    });
  }

  const open = (preset, noneText) => async () => {
    const ed = env.need();
    if (!ed) return;
    const ctx = sources(ed);
    if (!ctx.hasFrames && !ctx.hasSelection && !env.live(ed.app).length) return env.toast(noneText ?? "Nothing to print");
    if (preset?.layout && !ctx.hasFrames) return env.toast("No frames in this drawing");
    const choice = await ask(ed, ctx, preset);
    if (!choice) return;
    last.set("choice", { ...choice, range: "" });
    return run(ed, ctx, choice);
  };

  const layoutGrid = async () => {
    const ed = env.need();
    if (!ed) return;
    const picked = env.selected(ed.app, { groups: true, boundText: false }).filter((el) => !el.isDeleted);
    const live = env.live(ed.app);
    const covered = picked.length ? picked : live;
    if (!covered.length) return env.toast("Nothing to cover");
    const prev = last.get("layout") ?? {};
    const values = await env.form({
      title: "Printable layout",
      submitLabel: "Add pages",
      fields: [
        { key: "paper", type: "select", label: "Paper", value: prev.paper ?? settingsChoice().paper ?? "a4", options: [
          { value: "a4", label: "A4" }, { value: "a3", label: "A3" }, { value: "letter", label: "Letter" }, { value: "legal", label: "Legal" },
        ] },
        { key: "orientation", type: "select", label: "Orientation", value: prev.orientation ?? "portrait", options: [{ value: "portrait", label: "Portrait" }, { value: "landscape", label: "Landscape" }] },
        { key: "overlap", type: "number", label: "Overlap (mm)", value: prev.overlap ?? 0, min: 0, max: 50, step: 1 },
        { key: "prefix", type: "text", label: "Page names", value: prev.prefix ?? "Page" },
      ],
    });
    if (!values) return;
    const paper = ["a4", "a3", "letter", "legal"].includes(String(values.paper)) ? String(values.paper) : "a4";
    const orientation = values.orientation === "landscape" ? "landscape" : "portrait";
    const overlap = Number(values.overlap);
    if (!Number.isFinite(overlap) || overlap < 0 || overlap > 50) return env.toast("Overlap must be a number from 0 to 50");
    const prefix = String(values.prefix ?? "").trim().slice(0, 60) || "Page";
    last.set("layout", { paper, orientation, overlap, prefix });
    const bounds = commonBounds(covered);
    const plan = layoutFrames(bounds, { paper, orientation, overlap });
    if (plan.error) return env.toast(plan.error);
    const start = nextPageNumber(liveFrames(live).map((f) => f.name), prefix);
    const made = plan.frames.map((f, i) => ({
      ...baseElement(String(env.newId()), "frame", f.x, f.y, f.width, f.height),
      name: `${prefix} ${start + i}`,
      customData: pageData(undefined),
    }));
    env.insert(ed, "Printable layout", made, { select: true });
    if (made.length > 1) env.toast(`Added ${plan.cols} × ${plan.rows} pages`);
  };

  // ---- the page builder strip ----

  const stripState = (ed, view) => {
    const all = env.all(ed.app);
    const sum = summarize(all, { printEmpty: view.printEmpty });
    const picked = new Set(env.selectedIds(ed.app) ?? []);
    return {
      count: pageCountText(sum),
      hasPages: sum.pages.length > 0,
      selected: sum.pages.filter((p) => picked.has(p.id)).length,
      numbering: view.numbering,
      printEmpty: view.printEmpty,
      paper: view.paper,
      busy: view.busy,
    };
  };

  const selectedPages = (ed) => {
    const picked = new Set(env.selectedIds(ed.app) ?? []);
    return pageFrames(env.all(ed.app)).filter((p) => picked.has(p.id));
  };

  const addPage = (ed, view, dir) => {
    const all = env.all(ed.app);
    const pages = pageFrames(all);
    if (pages.length >= MAX_PAGES) return env.toast(`A drawing holds up to ${MAX_PAGES} pages`);
    const picked = selectedPages(ed);
    const ref = picked.at(-1) ?? pages.at(-1);
    const box = ref ? nextSlot(ref, dir, pages) : firstPageBox(all, { paper: view.paper, orientation: "portrait" });
    if (!box) return env.toast("No free spot for another page");
    env.insert(ed, "Add page", [makePage(all, box, env.newId)], { select: true });
  };

  const rotatePages = (ed) => {
    const picked = selectedPages(ed);
    if (!picked.length) return env.toast("Select a page first");
    const changed = new Map(picked.flatMap((p) => { const r = rotatePage(p); return r ? [[p.id, r]] : []; }));
    env.apply(ed, picked.length === 1 ? "Rotate page" : "Rotate pages", (cur) => replaceById(cur, changed));
  };

  // The frames go; what was on them stays in the drawing, loose.
  const removePages = (ed) => {
    const picked = selectedPages(ed);
    if (!picked.length) return env.toast("Select a page first");
    const gone = new Set(picked.map((p) => p.id));
    env.apply(ed, picked.length === 1 ? "Remove page" : "Remove pages", (cur) => replaceById(cur, new Map(cur.flatMap((el) => {
      if (gone.has(el.id)) return [[el.id, bump(el, { isDeleted: true })]];
      return !el.isDeleted && gone.has(el.frameId) ? [[el.id, bump(el, { frameId: null })]] : [];
    }))));
  };

  const printPagesNow = async (ed, view) => {
    const all = env.all(ed.app);
    const sum = summarize(all, { printEmpty: view.printEmpty });
    if (!sum.pages.length) return env.toast("No pages yet");
    if (!sum.printable.length) return env.toast("Every page is empty. Turn on Print empty pages to print them");
    const order = orderPages(sum.printable, view.numbering);
    const live = env.live(ed.app);
    const items = order.pages.map((p, i) => {
      const ids = withoutMarkerIds(all, sum.contents.get(p.id) ?? [p.id]);
      const r = exportRect(live, ids, 0, stateOf(ed));
      return { key: p.id, name: String(p.name ?? "").trim() || `Page ${i + 1}`, w: p.width, h: p.height, x: r?.x ?? 0, y: r?.y ?? 0, ids, pad: 0, frameId: p.id };
    });
    const labels = new Map(order.pages.flatMap((p, i) => (order.labels.has(p.id) ? [[i, order.labels.get(p.id)]] : [])));
    const choice = defaultChoice({ what: "frames", paper: "frame", margin: 0, fit: "fit", orientation: "auto", background: "white", theme: "light" });
    return run(ed, { items: () => items }, choice, labels);
  };

  const layout = async () => {
    const ed = env.need();
    if (!ed) return;
    if (env.scripted?.()) return env.toast("The page builder opens from the command list, not in a scripted run");
    strip?.close();
    const paper = settingsChoice().paper;
    const view = { numbering: "none", printEmpty: false, paper: PAGE_PAPERS.includes(paper) ? paper : "a4", busy: false };
    const win = env.win;
    let timer = null;
    let off = null;
    const sync = () => { timer = null; if (handle?.isOpen()) handle.refresh(stripState(ed, view)); };
    const later = () => {
      if (timer != null) return;
      timer = typeof win?.setTimeout === "function" ? win.setTimeout(sync, REFRESH_MS) : (sync(), null);
    };
    const handle = openPrintStrip({
      doc: env.doc,
      papers: PAGE_PAPERS.map((value) => ({ value, label: PAPER_LABELS[value] ?? value })),
      state: stripState(ed, view),
      onAdd: (dir) => addPage(ed, view, dir),
      onRotate: () => rotatePages(ed),
      onRemove: () => removePages(ed),
      onCover: () => layoutGrid(),
      onPaper: (value) => { view.paper = PAGE_PAPERS.includes(value) ? value : view.paper; },
      onNumbering: (value) => { view.numbering = value; },
      onEmpty: (value) => { view.printEmpty = !!value; sync(); },
      onPrint: async () => {
        if (view.busy) return;
        view.busy = true;
        sync();
        try { await printPagesNow(ed, view); } finally { view.busy = false; if (handle?.isOpen()) sync(); }
      },
      onClose: () => {
        if (timer != null) { try { win.clearTimeout(timer); } catch { /* gone */ } timer = null; }
        try { off?.(); } catch { /* already gone */ }
        off = null;
        if (strip === handle) strip = null;
      },
      focusCanvas: () => { try { ed.el?.focus?.(); } catch { /* no focus */ } },
    });
    if (!handle) return env.toast("Could not open the page builder", { kind: "error" });
    strip = handle;
    const stop = ed.app?.onChangeEmitter?.on?.(later);
    off = typeof stop === "function" ? stop : null;
    handle.focus();
  };

  return [
    {
      id: "print",
      label: "Print or save as PDF…",
      keywords: ["pdf", "paper", "pages", "tile", "a4", "letter", "margin", "frames", "slides"],
      when: "any",
      hint: "Opens the print dialog for frames or the drawing",
      run: open(null),
    },
    {
      id: "handouts",
      label: "Print handouts…",
      keywords: ["notes", "slides per page", "pdf", "speaker", "frames"],
      when: "any",
      hint: "Several slides per page, with notes if you want",
      run: open({ what: "frames", layout: "4" }),
    },
    {
      id: "layout",
      label: "Printable layout…",
      keywords: ["pages", "frames", "paper", "wizard", "builder", "number", "rotate", "a4", "pdf"],
      when: "any",
      hint: "Builds pages beside each other and prints them as one PDF",
      interactive: true,
      run: layout,
    },
    {
      id: "layout-grid",
      label: "Cover with pages…",
      keywords: ["pages", "frames", "paper", "tile", "grid", "a4", "cover"],
      when: "any",
      hint: "Adds page-sized frames over your content",
      run: layoutGrid,
    },
  ];
}

// Forgets the answers kept for the session (tests, or a fresh start).
export function forgetAnswers() {
  last.clear();
}

export function setup(env) {
  const off = env.onEditorClose?.(() => { dialog?.close(); strip?.close(); });
  return () => {
    try { off?.(); } catch { /* already gone */ }
    dialog?.close();
    dialog = null;
    strip?.close();
    strip = null;
    job?.dispose();
    job = null;
  };
}
