// LaTeX formulas (EXT-01, EXT-02, EXT-12, EXT-15; CMD-076/077). Formulas draw through Roam's own KaTeX by default, so
// they need nothing but Roam; the "Formula renderer" setting can pick Plexus Extras (MathJax with the preamble page)
// when it is installed. A formula image keeps its TeX and colour, and records which renderer drew it.
// PDF pages (EXP-8): pages of a local PDF become images on the drawing, rendered by Plexus Extras (pdf.js).
// Pure logic lives in model/extras-compat.js, model/extras-tex.js, model/extras-pdf.js and model/tex-engine.js.
import { bump, replaceById } from "../model/elements.js";
import { DEPENDENCY_HINT, EXTRAS_URL, checkExtras, extrasProblem, pdfGate, preambleInfo, texGate } from "../model/extras-compat.js";
import { PDF_LAYOUTS, PDF_MAX_BYTES, PDF_MAX_PAGES, PDF_SCALES, parsePdfPageSpec, pdfPageElements } from "../model/extras-pdf.js";
import { TEX_SIZE, editTexPatch, pendingTexRecolor, readTexForm, selectedFormula, svgSize, texColor, texImageElement, texOf } from "../model/extras-tex.js";
import { isResettable, resetSizePatches } from "../model/mm-math.js";
import { dataURLToBytes, parseUploadResult, shortName } from "../model/file-tools.js";
import { svgDataURLFromText } from "../model/image-tools.js";
import { extrasRenderer, setTexChoiceSource, texChoiceOf, texEngine } from "../model/tex-engine.js";
import { roamTexOf } from "../host/roam-katex.js";
import { openExtrasNeededDialog, openTexDialog } from "../view/extras-dialogs.js";
import { pickImageFileIn } from "./images.js";

export const id = "extras";
export const group = "Text";

const HINT_INSERT = "Inserts a TeX formula image, drawn with Roam's KaTeX";
const HINT_RESET = "Puts each selected formula back to its natural size";
const HINT_PREAMBLE = "Opens the LaTeX preamble page; needs Plexus Extras";
const HINT_EDIT = "Opens the formula's TeX again";
const HINT_COLOR = "Changes the colour of selected LaTeX formulas";
const RECOLOR_DEBOUNCE_MS = 350;
const OFF_MESSAGE = "LaTeX is off. Turn it on in Roam Settings, Plexus Extras, LaTeX formulas";
const HINT_PDF = "Imports pages of a local PDF as images; needs Plexus Extras";
const PDF_OFF_MESSAGE = "PDF import is off. Turn it on in Roam Settings, Plexus Extras, PDF pages";
const PDF_ACCEPT = "application/pdf,.pdf";
const last = new Map();
// Open LaTeX and "Extras needed" dialogs: closed when the drawing closes and on teardown.
const dialogs = new Set();

const isFormula = (el) => !!texOf(el);

function track(handle) {
  if (handle && typeof handle.close === "function") dialogs.add(handle);
  return handle;
}

export function closeDialogs() {
  for (const handle of [...dialogs]) {
    dialogs.delete(handle);
    try { handle.close(); } catch (error) { console.warn("[plexus] extras dialog close failed", error); }
  }
}

const choiceOf = (env) => {
  try { return texChoiceOf(env.settings?.()?.texRenderer); } catch { return "roam"; }
};

// Shared LaTeX helpers for commands() and setup() (live stroke-color recoloring + selection-bar actions).
function texController(env, deps = {}) {
  const win = () => deps.win ?? env.win;
  const openNeeded = deps.openNeeded ?? openExtrasNeededDialog;
  const openTex = deps.openTex ?? openTexDialog;
  const roamTex = () => deps.roamTex ?? roamTexOf(win(), env.api);
  // ask: a person in the dialog may allow an Extras set to "Ask each time"; a scripted run never asks.
  const engineNow = ({ ask = false } = {}) => texEngine({ choice: choiceOf(env), roam: roamTex(), extras: extrasRenderer(win(), { ask }) });

  const strokeColor = (editor) => texColor(editor?.app?.state?.currentItemStrokeColor);

  // Missing, old or failed Extras: a dialog for a person, a coded result for a scripted run.
  const unavailable = (check) => {
    const result = { ok: false, code: "DEPENDENCY_UNAVAILABLE", hint: DEPENDENCY_HINT, reason: check.reason, needed: check.needed, found: check.found };
    if (env.scripted?.()) return result;
    const copy = async (text) => {
      const clipboard = win()?.navigator?.clipboard;
      if (!clipboard?.writeText) return false;
      try { await clipboard.writeText(text); return true; } catch { return false; }
    };
    let handle = null;
    handle = track(openNeeded({ doc: env.doc, check, problem: extrasProblem(check), url: EXTRAS_URL, copy, onClose: () => { dialogs.delete(handle); } }));
    return result;
  };

  const errorText = (error) => {
    if (error?.code === "FEATURE_OFF") return OFF_MESSAGE;
    if (error?.code === "RENDERER_FAILED") return extrasProblem({ reason: "failed" });
    return String(error?.message || error || "Could not draw that formula");
  };

  const draw = async (engine, form) => {
    try {
      return await engine.render(form.tex, { display: form.display, color: form.color, fontSize: form.fontSize });
    } catch (error) {
      throw new Error(errorText(error));
    }
  };

  // Rendered SVG to a staged file (uploaded to Roam when it can be). Throws an Error with a short message.
  const prepare = async (editor, engine, form) => {
    const { svg, renderer } = await draw(engine, form);
    const size = svgSize(svg);
    if (!size) throw new Error("Could not draw that formula");
    const dataURL = svgDataURLFromText(svg);
    const fileId = env.newId();
    let url = null;
    const send = env.api?.file?.upload;
    const decoded = typeof send === "function" ? dataURLToBytes(dataURL) : null;
    const FileCtor = win()?.File ?? globalThis.File;
    if (decoded && typeof FileCtor === "function") {
      try { url = parseUploadResult(await send.call(env.api.file, { file: new FileCtor([decoded.bytes], "formula.svg", { type: "image/svg+xml" }), toast: { hide: true } }))?.url ?? null; } catch (error) { console.warn("[plexus] formula upload failed", error); }
    }
    if (!env.addFiles(editor, [{ id: fileId, dataURL, mimeType: "image/svg+xml", created: Date.now() }])) throw new Error("Could not add the formula image");
    return { fileId, size, url, renderer };
  };

  const insertFormula = async (editor, engine, form) => {
    const file = await prepare(editor, engine, form);
    const el = texImageElement({ id: env.newId(), fileId: file.fileId, center: env.center(editor.app), size: file.size, form, url: file.url, renderer: file.renderer });
    if (!el) throw new Error("Could not draw that formula");
    if (!env.insert(editor, "LaTeX formula", [el])) throw new Error("Could not change the drawing");
    return el.id;
  };

  const editFormula = async (editor, engine, target, form) => {
    const file = await prepare(editor, engine, form);
    let done = false;
    const ok = env.apply(editor, "Edit LaTeX formula", (current) => {
      const changed = new Map();
      for (const el of current) {
        if (el.id !== target.id || el.isDeleted || el.locked) continue;
        const patch = editTexPatch(el, { fileId: file.fileId, size: file.size, form, url: file.url, renderer: file.renderer });
        if (patch) { changed.set(el.id, bump(el, patch)); done = true; }
      }
      return replaceById(current, changed);
    }, { select: [target.id] });
    if (!ok) throw new Error("Could not change the drawing");
    return done;
  };

  // Re-renders one or more formula images in new colours as a single undo step.
  const recolorFormulas = async (editor, engine, entries, { select = null } = {}) => {
    const rendered = [];
    for (const entry of entries) {
      const form = { tex: entry.tex.tex, display: entry.tex.display, fontSize: entry.tex.fontSize, color: texColor(entry.nextColor) };
      const file = await prepare(editor, engine, form);
      rendered.push({ id: entry.el.id, form, file });
    }
    if (!rendered.length || env.editor?.()?.app !== editor.app) return 0;
    const byId = new Map(rendered.map((r) => [r.id, r]));
    let count = 0;
    const opts = Array.isArray(select) ? { select } : undefined;
    const ok = env.apply(editor, "Recolour LaTeX formula", (current) => {
      const changed = new Map();
      for (const el of current) {
        const hit = byId.get(el.id);
        if (!hit || el.isDeleted || el.locked) continue;
        const patch = editTexPatch(el, {
          fileId: hit.file.fileId,
          size: hit.file.size,
          form: hit.form,
          url: hit.file.url,
          renderer: hit.file.renderer,
        });
        if (patch) { changed.set(el.id, bump(el, patch)); count += 1; }
      }
      return replaceById(current, changed);
    }, opts);
    if (!ok) throw new Error("Could not change the drawing");
    return count;
  };

  // Neither renderer can run: the Extras dialog when Extras is the reason, else a toast (or a coded result).
  const noRenderer = () => {
    const check = checkExtras(win());
    if (!check.ok) return unavailable(check);
    const gate = texGate(win());
    if (gate.mode === "off") {
      env.toast(OFF_MESSAGE);
      return env.scripted?.() ? { ok: false, code: "FEATURE_OFF", hint: OFF_MESSAGE } : undefined;
    }
    const hint = "Allow LaTeX formulas in Plexus Extras settings";
    if (env.scripted?.()) return { ok: false, code: "FEATURE_OFF", hint };
    env.toast(hint);
    return undefined;
  };

  const runColor = async () => {
    const scripted = !!env.scripted?.();
    const engine = engineNow({ ask: !scripted });
    if (!engine.available()) return noRenderer();
    const editor = env.need();
    if (!editor) return scripted ? { ok: false, code: "NOT_OPEN" } : undefined;
    const picked = (env.selected(editor.app, { groups: false, boundText: false }) ?? []).filter((el) => !el.locked && texOf(el));
    if (!picked.length) {
      env.toast("Select LaTeX formulas first");
      return scripted ? { ok: false, code: "BAD_INPUT" } : undefined;
    }
    const current = texOf(picked[0])?.color ?? strokeColor(editor);
    const answer = await env.form({
      title: "LaTeX colour",
      submitLabel: "Apply",
      fields: [{ key: "color", type: "color", label: "Colour", value: current }],
    });
    if (!answer) return scripted ? { ok: false, code: "BAD_INPUT", error: "No answer" } : undefined;
    const nextColor = texColor(answer.color);
    try {
      const entries = picked.map((el) => ({ el, tex: texOf(el), nextColor }));
      const count = await recolorFormulas(editor, engine, entries);
      return scripted ? { ok: true, count, color: nextColor } : undefined;
    } catch (error) {
      const message = String(error?.message || error || "Could not recolour that formula");
      if (scripted) return { ok: false, code: "BAD_INPUT", error: message };
      env.toast(message, { kind: "error" });
      return undefined;
    }
  };

  return { win, openNeeded, openTex, engineNow, strokeColor, unavailable, draw, prepare, insertFormula, editFormula, recolorFormulas, noRenderer, runColor };
}

export function commands(env, deps = {}) {
  const ctrl = texController(env, deps);
  const { win, engineNow, strokeColor, unavailable, draw, insertFormula, editFormula, noRenderer, runColor } = ctrl;
  const openTex = ctrl.openTex;

  // Opens the preamble page in the right sidebar (creating it with one empty code block first). Returns the page uid.
  const openPreamble = async (extras, { open = true } = {}) => {
    const uid = await extras.preamble.ensure();
    if (open) {
      const sidebar = env.api?.ui?.rightSidebar;
      if (typeof sidebar?.addWindow === "function") await sidebar.addWindow({ window: { type: "outline", "block-uid": uid } });
      else await env.host?.openBlock?.(uid, { sidebar: true });
    }
    return uid;
  };

  // Pure drawing edit: no renderer, no dialog. Mind map nodes that draw a formula count too.
  const runReset = () => {
    const editor = env.need();
    if (!editor) return env.scripted?.() ? { ok: false, code: "NOT_OPEN" } : undefined;
    const picked = env.selected(editor.app, { groups: false, boundText: false }) ?? [];
    const scene = env.all?.(editor.app) ?? picked;
    const count = resetSizePatches(picked, scene).length;
    if (!count) {
      env.toast(picked.some(isResettable) ? "Already at natural size" : "Select LaTeX formulas first");
      return env.scripted?.() ? { ok: false, code: "BAD_INPUT" } : undefined;
    }
    const ok = env.apply(editor, "Reset LaTeX size", (current) => {
      const byId = new Map(current.map((el) => [el.id, el]));
      return replaceById(current, new Map(resetSizePatches(picked, current).map(({ id, patch }) => [id, bump(byId.get(id), patch)])));
    });
    if (!ok) return env.scripted?.() ? { ok: false, code: "BAD_INPUT" } : undefined;
    return env.scripted?.() ? { ok: true, count } : undefined;
  };

  const runPreamble = async () => {
    const check = checkExtras(win());
    if (!check.ok) return unavailable(check);
    const extras = win().PlexusExtras;
    if (typeof extras?.preamble?.ensure !== "function") return unavailable({ ok: false, reason: "old", found: check.found, needed: { ...check.needed, extras: "0.2.0" } });
    const scripted = !!env.scripted?.();
    try {
      const uid = await openPreamble(extras, { open: !scripted });
      return scripted ? { ok: true, uid } : undefined;
    } catch (error) {
      console.warn("[plexus] LaTeX preamble page failed", error);
      if (scripted) return { ok: false, code: "BAD_INPUT", error: String(error?.message || error) };
      env.toast("Could not open the LaTeX preamble page");
      return undefined;
    }
  };

  // A scripted run takes its answers through env.form; a person gets the dialog with the live preview.
  const run = async ({ mode }) => {
    const scripted = !!env.scripted?.();
    const engine = engineNow({ ask: !scripted });
    if (!engine.available()) return noRenderer();
    const editor = env.need();
    if (!editor) return scripted ? { ok: false, code: "NOT_OPEN" } : undefined;
    let target = null;
    if (mode === "edit") {
      target = selectedFormula(env.selected(editor.app, { groups: false, boundText: false }));
      if (!target) {
        env.toast("Select one LaTeX formula first");
        return scripted ? { ok: false, code: "BAD_INPUT" } : undefined;
      }
    }
    const stored = target ? texOf(target) : null;
    const remembered = last.get("form") ?? {};
    const values = stored
      ? { tex: stored.tex, display: stored.display, fontSize: stored.fontSize, color: stored.color }
      : { tex: "", display: remembered.display ?? true, fontSize: remembered.fontSize ?? TEX_SIZE.value, color: strokeColor(editor) };

    if (scripted) {
      const answer = await env.form({
        title: mode === "edit" ? "Edit LaTeX formula" : "LaTeX formula",
        fields: [
          { key: "tex", type: "textarea", label: "TeX", value: values.tex },
          { key: "display", type: "checkbox", label: "Display style", value: values.display },
          { key: "fontSize", type: "number", label: "Size", value: values.fontSize, min: TEX_SIZE.min, max: TEX_SIZE.max },
          { key: "color", type: "color", label: "Colour", value: values.color },
        ],
      });
      if (!answer) return { ok: false, code: "BAD_INPUT", error: "No answer" };
      const form = readTexForm(answer);
      if (form.error) return { ok: false, code: "BAD_INPUT", error: form.error };
      try {
        if (mode === "edit") { await editFormula(editor, engine, target, form); return { ok: true, id: target.id }; }
        return { ok: true, id: await insertFormula(editor, engine, form) };
      } catch (error) {
        return { ok: false, code: "BAD_INPUT", error: String(error?.message || error) };
      }
    }

    // The Extras "allow" step shows only when Extras is the renderer in use and is set to ask.
    const extras = win()?.PlexusExtras;
    const ask = engine.id === "extras" && !texGate(win()).active;
    const preview = ask ? null : async (v) => {
      const form = readTexForm(v);
      if (form.error) throw new Error(form.error);
      return (await draw(engine, form)).svg;
    };
    let handle = null;
    handle = track(openTex({
      doc: env.doc,
      onClose: () => { dialogs.delete(handle); },
      title: mode === "edit" ? "Edit LaTeX formula" : "LaTeX formula",
      submitLabel: mode === "edit" ? "Update" : "Insert",
      values,
      ask,
      preview,
      toDataURL: svgDataURLFromText,
      preamble: engine.id === "extras" && preambleInfo(win()) ? { info: () => preambleInfo(win()), open: () => openPreamble(extras) } : null,
      onSubmit: async (v) => {
        const form = readTexForm(v);
        if (form.error) throw new Error(form.error);
        if (ask) {
          const kind = ["minutes", "session", "permanent"].includes(v.allow) ? v.allow : "minutes";
          let enabled = false;
          try { enabled = extras.features.tex.enable(kind, 30) !== false; } catch { enabled = false; }
          if (!enabled) throw new Error("Plexus Extras did not allow LaTeX");
        }
        // The same drawing must still be open: another one may have opened while the dialog was up.
        if (env.editor?.()?.app !== editor.app) throw new Error("Open a drawing full-screen first");
        if (mode === "edit") await editFormula(editor, engine, target, form);
        else await insertFormula(editor, engine, form);
        last.set("form", { display: form.display, fontSize: form.fontSize });
      },
    }));
    return undefined;
  };

  // ---- PDF pages ------------------------------------------------------------------------------------------------------

  const pickPdf = deps.pickPdfFile ?? (() => pickImageFileIn(env.doc, PDF_ACCEPT));
  const readBytes = deps.readPdfBytes ?? (async (file) => new Uint8Array(await file.arrayBuffer()));

  // Bytes from a scripted answer: a Uint8Array, an ArrayBuffer or a data URL. null for anything else.
  const bytesOf = (value) => {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (typeof value === "string" && value.startsWith("data:")) return dataURLToBytes(value)?.bytes ?? null;
    return null;
  };

  const defaultPages = (n) => (n > 5 ? "1-5" : n === 1 ? "1" : `1-${n}`);

  // The Extras gate for PDF pages. true when on (a person set to "Ask each time" is asked first); otherwise the coded
  // result (scripted) or undefined after a toast.
  const allowPdf = async (extras, scripted) => {
    const gate = pdfGate(win());
    if (gate.active) return true;
    if (gate.mode === "off") {
      env.toast(PDF_OFF_MESSAGE);
      return scripted ? { ok: false, code: "FEATURE_OFF", hint: PDF_OFF_MESSAGE } : undefined;
    }
    const hint = "Allow PDF pages in Plexus Extras settings";
    if (scripted) return { ok: false, code: "FEATURE_OFF", hint };
    const answer = await env.form({
      title: "Allow PDF pages?",
      submitLabel: "Allow",
      fields: [{
        key: "allow", type: "select", label: "Plexus Extras reads the PDF in Roam and turns pages into images", value: "minutes",
        options: [{ value: "minutes", label: "For 30 minutes" }, { value: "session", label: "For this session" }, { value: "permanent", label: "Always" }],
      }],
    });
    if (!answer) return undefined;
    const kind = ["minutes", "session", "permanent"].includes(answer.allow) ? answer.allow : "minutes";
    let enabled = false;
    try { enabled = extras.features.pdf.enable(kind, 30) !== false; } catch { enabled = false; }
    if (!enabled) { env.toast("Plexus Extras did not allow PDF pages", { kind: "error" }); return undefined; }
    return true;
  };

  const pdfError = (error) => {
    if (error?.code === "FEATURE_OFF") return PDF_OFF_MESSAGE;
    if (error?.code === "RENDERER_FAILED") return extrasProblem({ reason: "failed", feature: "pdf" });
    return String(error?.message || error || "Could not read that PDF");
  };

  // Each rendered page to a Roam upload when it can be; a page that does not upload keeps its picture in the drawing.
  const uploadPage = async (page, name) => {
    const send = env.api?.file?.upload;
    const FileCtor = win()?.File ?? globalThis.File;
    if (typeof send !== "function" || typeof FileCtor !== "function") return null;
    const decoded = dataURLToBytes(page.dataURL);
    if (!decoded) return null;
    const ext = page.mimeType === "image/jpeg" ? "jpg" : "png";
    try {
      const file = new FileCtor([decoded.bytes], `${name}-p${page.page}.${ext}`, { type: page.mimeType || decoded.mime });
      return parseUploadResult(await send.call(env.api.file, { file, toast: { hide: true } }))?.url ?? null;
    } catch (error) {
      console.warn("[plexus] PDF page upload failed", error);
      return null;
    }
  };

  const runPdf = async () => {
    const scripted = !!env.scripted?.();
    const check = checkExtras(win(), { feature: "pdf" });
    if (!check.ok) return unavailable(check);
    const extras = win().PlexusExtras;
    const editor = env.need();
    if (!editor) return scripted ? { ok: false, code: "NOT_OPEN" } : undefined;
    const allowed = await allowPdf(extras, scripted);
    if (allowed !== true) return allowed;
    const bad = (error) => {
      if (scripted) return { ok: false, code: "BAD_INPUT", error };
      env.toast(error, { kind: "error" });
      return undefined;
    };

    let bytes = null;
    let fileName = "";
    let answer = null;
    if (scripted) {
      answer = await env.form({
        title: "Insert PDF pages",
        fields: [
          { key: "bytes", type: "text", label: "PDF bytes or data URL", value: "" },
          { key: "fileName", type: "text", label: "File name", value: "" },
          { key: "pages", type: "text", label: "Pages", value: "" },
          { key: "scale", type: "select", label: "Sharpness", value: "2", options: PDF_SCALES.map((v) => ({ value: String(v), label: `${v}x` })) },
          { key: "layout", type: "select", label: "Layout", value: "column", options: PDF_LAYOUTS.map((v) => ({ value: v, label: v })) },
          { key: "frame", type: "checkbox", label: "Put each page in a frame", value: false },
          { key: "lock", type: "checkbox", label: "Lock pages for markup", value: false },
        ],
      });
      if (!answer) return { ok: false, code: "BAD_INPUT", error: "No answer" };
      bytes = bytesOf(answer.bytes);
      fileName = String(answer.fileName ?? "").trim();
      if (!bytes?.length) return bad("Give the PDF as bytes or a data URL");
    } else {
      const file = await pickPdf();
      if (!file) return undefined;
      fileName = String(file.name ?? "");
      if (file.size > PDF_MAX_BYTES) return bad(`${shortName(fileName || "That PDF")} is over 50 MB`);
      try { bytes = await readBytes(file); } catch { bytes = null; }
      if (!bytes?.length) return bad("Could not read that PDF");
    }
    if (bytes.length > PDF_MAX_BYTES) return bad("That PDF is over 50 MB");
    const sourceName = fileName.replace(/\.pdf$/i, "");

    let info = null;
    try { info = await extras.inspectPdf(bytes, { pages: false }); } catch (error) { return bad(pdfError(error)); }
    const numPages = Number(info?.numPages) || 0;
    if (numPages < 1) return bad("That PDF has no pages");

    let values = answer;
    if (!scripted) {
      const prev = last.get("pdf") ?? {};
      values = await env.form({
        title: `Insert pages from ${shortName(fileName || "PDF")} (${numPages} page${numPages === 1 ? "" : "s"})`,
        submitLabel: "Insert",
        fields: [
          { key: "pages", type: "text", label: "Pages", value: defaultPages(numPages), hint: `e.g. 1-5 or 1, 3, 7 (up to ${PDF_MAX_PAGES} pages)` },
          { key: "scale", type: "select", label: "Sharpness", value: String(prev.scale ?? 2), options: [{ value: "1.5", label: "1.5x" }, { value: "2", label: "2x" }, { value: "3", label: "3x" }] },
          { key: "layout", type: "select", label: "Layout", value: prev.layout ?? "column", options: [{ value: "column", label: "Column (vertical)" }, { value: "row", label: "Row (horizontal)" }, { value: "grid", label: "Grid" }] },
          { key: "frame", type: "checkbox", label: "Put each page in a frame", value: prev.frame ?? false },
          { key: "lock", type: "checkbox", label: "Lock pages for markup", value: prev.lock ?? false },
        ],
      });
      if (!values) return undefined;
    }
    const spec = String(values.pages ?? "").trim() || defaultPages(numPages);
    const parsed = parsePdfPageSpec(spec, numPages);
    if (parsed.error) return bad(parsed.error);
    const scale = PDF_SCALES.includes(Number(values.scale)) ? Number(values.scale) : 2;
    const layout = PDF_LAYOUTS.includes(values.layout) ? values.layout : "column";
    const frame = values.frame === true || values.frame === "true";
    const lock = values.lock === true || values.lock === "true";
    if (!scripted) last.set("pdf", { scale, layout, frame, lock });

    const stillOpen = () => {
      const cur = env.editor?.();
      return !!cur && cur.app === editor.app;
    };
    if (!scripted && parsed.pages.length > 1) env.toast(`Rendering ${parsed.pages.length} PDF pages…`);
    let out = null;
    try { out = await extras.renderPdfPages(bytes, { pages: parsed.pages.join(","), scale }); } catch (error) { return bad(pdfError(error)); }
    const rendered = (out?.rendered ?? []).filter((r) => typeof r?.dataURL === "string" && r.dataURL.startsWith("data:image/"));
    if (!rendered.length) return bad("Could not draw those pages");
    // The same drawing must still be open before uploading pages to Roam.
    if (!stillOpen()) return bad("Open a drawing full-screen first");

    const name = (sourceName || "pdf").replace(/[^\w.-]+/g, "-").slice(0, 40) || "pdf";
    const urls = [];
    for (const page of rendered) urls.push(await uploadPage(page, name));
    const created = Date.now();
    const files = rendered.map((page) => ({ id: env.newId(), dataURL: page.dataURL, mimeType: page.mimeType || "image/png", created }));
    // Check again after uploads await: the drawing may have closed or changed in the meantime.
    if (!stillOpen()) return bad("Open a drawing full-screen first");
    if (!env.addFiles(editor, files)) return bad("Could not add the page images");
    const built = pdfPageElements({
      rendered, fileIds: files.map((f) => f.id), urls, sourceName, totalPages: numPages, center: env.center(editor.app),
      layout, frame, lock, newId: env.newId,
    });
    if (!env.insert(editor, "Insert PDF pages", built.elements)) return bad("Could not change the drawing");
    const count = built.imageIds.length;
    env.toast(`Inserted ${count} PDF page${count === 1 ? "" : "s"}`);
    return scripted ? { ok: true, count, ids: built.imageIds, frameIds: built.frameIds, uploaded: urls.filter(Boolean).length } : undefined;
  };

  return [
    {
      id: "latex",
      label: "LaTeX formula…",
      keywords: ["tex", "math", "equation", "katex", "mathjax", "formula", "chemistry", "mhchem"],
      when: "any",
      hint: HINT_INSERT,
      interactive: true,
      run: () => run({ mode: "insert" }),
    },
    {
      id: "latex-edit",
      label: "Edit LaTeX formula",
      keywords: ["tex", "math", "equation", "formula", "change", "katex"],
      when: { min: 1, max: 1, types: ["image"], match: isFormula },
      hint: HINT_EDIT,
      interactive: true,
      run: () => run({ mode: "edit" }),
    },
    {
      id: "latex-color",
      label: "LaTeX colour…",
      keywords: ["tex", "math", "equation", "formula", "color", "colour", "stroke", "recolour", "recolor"],
      when: { min: 1, types: ["image"], match: isFormula },
      hint: HINT_COLOR,
      interactive: true,
      run: () => runColor(),
    },
    {
      id: "latex-reset-size",
      label: "Reset LaTeX size",
      keywords: ["tex", "math", "equation", "formula", "size", "scale", "natural", "original", "katex"],
      when: { min: 1, types: ["image", "rectangle", "ellipse", "diamond"], match: isResettable },
      hint: HINT_RESET,
      run: () => runReset(),
    },
    {
      id: "latex-preamble",
      label: "Edit LaTeX preamble",
      keywords: ["tex", "math", "newcommand", "macro", "macros", "definitions", "preamble", "latex"],
      when: "any",
      hint: HINT_PREAMBLE,
      interactive: true,
      run: () => runPreamble(),
    },
    {
      id: "pdf-pages",
      label: "Insert PDF pages…",
      keywords: ["pdf", "document", "pages", "import", "extras", "annotate", "slides"],
      when: "any",
      hint: HINT_PDF,
      interactive: true,
      run: () => runPdf(),
    },
  ];
}

// No dialog outlives the drawing it was opened for, or the pack. The script API follows the Formula renderer setting.
// Also watches selected LaTeX formulas so changing strokeColor (via Excalidraw properties, Style, Inspect, or Remap
// colours) re-renders the SVG in place, and registers quick Edit/Colour buttons on the selection bar.
export function setup(env, deps = {}) {
  const offChoice = setTexChoiceSource(() => env.settings?.()?.texRenderer);
  const ctrl = texController(env, deps);
  const cmds = commands(env, deps);
  const editCmd = cmds.find((c) => c.id === "latex-edit");
  const colorCmd = cmds.find((c) => c.id === "latex-color");
  let activeEditor = null;
  let offChange = null;
  let timer = null;
  let inFlight = false;
  let disposed = false;
  const seenStroke = new Map();

  const stopTimer = () => {
    if (timer != null) {
      try { (env.win?.clearTimeout ?? clearTimeout).call(env.win ?? globalThis, timer); } catch { /* gone */ }
      timer = null;
    }
  };
  const detachChange = () => {
    stopTimer();
    seenStroke.clear();
    try { offChange?.(); } catch { /* gone */ }
    offChange = null;
  };

  const flushRecolor = async (editor) => {
    timer = null;
    if (disposed || inFlight || !editor?.app || env.editor?.()?.app !== editor.app) return;
    const selectedIds = editor.app.state?.selectedElementIds;
    if (!selectedIds) return;
    const live = env.live ? env.live(editor.app) : [];
    const pending = pendingTexRecolor(live, selectedIds, { seenStroke });
    if (!pending.length) return;
    const engine = ctrl.engineNow({ ask: false });
    if (!engine.available()) return;
    // Mark each target colour as seen up front so failed attempts never retry forever and Ctrl+Z isn't trapped.
    for (const item of pending) seenStroke.set(item.el.id, item.nextColor);
    inFlight = true;
    try {
      await ctrl.recolorFormulas(editor, engine, pending);
    } catch (error) {
      console.warn("[plexus] live LaTeX recolour failed", error);
    } finally {
      inFlight = false;
      // Check once more only for a *new* colour chosen while rendering was in flight.
      if (!disposed && activeEditor === editor) {
        const again = pendingTexRecolor(env.live ? env.live(editor.app) : [], editor.app.state?.selectedElementIds, { seenStroke });
        if (again.length) scheduleRecolor(editor);
      }
    }
  };

  const scheduleRecolor = (editor) => {
    if (disposed || inFlight) return;
    stopTimer();
    const setT = env.win?.setTimeout ?? setTimeout;
    timer = setT.call(env.win ?? globalThis, () => { flushRecolor(editor); }, deps.recolorDebounceMs ?? RECOLOR_DEBOUNCE_MS);
  };

  const onEditorChange = () => {
    const editor = activeEditor;
    if (!editor?.app || inFlight) return;
    const selectedIds = editor.app.state?.selectedElementIds;
    if (!selectedIds) return;
    const pending = pendingTexRecolor(env.live ? env.live(editor.app) : [], selectedIds, { seenStroke });
    if (pending.length) scheduleRecolor(editor);
  };

  const attachEditor = (ed) => {
    detachChange();
    activeEditor = ed ?? null;
    if (!ed?.app?.onChangeEmitter?.on) return;
    try { offChange = ed.app.onChangeEmitter.on(onEditorChange); } catch { offChange = null; }
  };

  const offOpen = env.onEditorOpen?.((ed) => attachEditor(ed)) ?? (() => {});
  const offClose = env.onEditorClose?.(() => { detachChange(); activeEditor = null; closeDialogs(); }) ?? (() => {});
  const cur = env.editor?.();
  if (cur) attachEditor(cur);

  const offActions = typeof env.selectionActions?.add === "function" ? env.selectionActions.add((ctx) => {
    const list = (ctx?.elements ?? []).filter((el) => el && !el.isDeleted && !el.locked);
    if (!list.length) return null;
    const formulas = list.filter(isFormula);
    if (!formulas.length || formulas.length !== list.length) return null;
    const out = [];
    if (formulas.length === 1 && editCmd) {
      out.push({ id: "pack.extras.latex-edit", label: "Edit LaTeX", title: "Edit LaTeX formula", run: () => editCmd.run({}) });
    }
    if (colorCmd) {
      out.push({ id: "pack.extras.latex-color", label: "Colour", title: HINT_COLOR, run: () => colorCmd.run({}) });
    }
    return out.length ? out : null;
  }) : () => {};

  return () => {
    disposed = true;
    detachChange();
    activeEditor = null;
    try { offOpen(); } catch { /* gone */ }
    try { offClose(); } catch { /* gone */ }
    try { offActions(); } catch { /* gone */ }
    offChoice();
    closeDialogs();
  };
}
