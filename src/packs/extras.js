// LaTeX formulas (EXT-01, EXT-02, EXT-12, EXT-15; CMD-076/077). Formulas draw through Roam's own KaTeX by default, so
// they need nothing but Roam; the "Formula renderer" setting can pick Plexus Extras (MathJax with the preamble page)
// when it is installed. A formula image keeps its TeX and colour, and records which renderer drew it.
// Pure logic lives in model/extras-compat.js, model/extras-tex.js and model/tex-engine.js.
import { bump, replaceById } from "../model/elements.js";
import { DEPENDENCY_HINT, EXTRAS_URL, checkExtras, extrasProblem, preambleInfo, texGate } from "../model/extras-compat.js";
import { TEX_SIZE, editTexPatch, readTexForm, selectedFormula, svgSize, texColor, texImageElement, texOf } from "../model/extras-tex.js";
import { isResettable, resetSizePatches } from "../model/mm-math.js";
import { dataURLToBytes, parseUploadResult } from "../model/file-tools.js";
import { svgDataURLFromText } from "../model/image-tools.js";
import { extrasRenderer, setTexChoiceSource, texChoiceOf, texEngine } from "../model/tex-engine.js";
import { roamTexOf } from "../host/roam-katex.js";
import { openExtrasNeededDialog, openTexDialog } from "../view/extras-dialogs.js";

export const id = "extras";
export const group = "Text";

const HINT_INSERT = "Inserts a TeX formula image, drawn with Roam's KaTeX";
const HINT_RESET = "Puts each selected formula back to its natural size";
const HINT_PREAMBLE = "Opens the LaTeX preamble page; needs Plexus Extras";
const HINT_EDIT = "Opens the formula's TeX again";
const OFF_MESSAGE = "LaTeX is off. Turn it on in Roam Settings, Plexus Extras, LaTeX formulas";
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

export function commands(env, deps = {}) {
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
  ];
}

// No dialog outlives the drawing it was opened for, or the pack. The script API follows the Formula renderer setting.
export function setup(env) {
  const offChoice = setTexChoiceSource(() => env.settings?.()?.texRenderer);
  const offClose = env.onEditorClose?.(() => closeDialogs()) ?? (() => {});
  return () => {
    offClose();
    offChoice();
    closeDialogs();
  };
}
