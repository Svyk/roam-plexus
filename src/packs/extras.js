// Plexus Extras pack (EXT-01, EXT-02, EXT-12, EXT-15; CMD-076/077): LaTeX formulas rendered by the companion
// extension Plexus Extras. Plexus keeps zero dependencies: it only finds window.PlexusExtras, checks its version, and
// calls it on an explicit command. Pure logic lives in model/extras-compat.js and model/extras-tex.js.
import { bump, replaceById } from "../model/elements.js";
import { DEPENDENCY_HINT, EXTRAS_URL, checkExtras, extrasProblem, preambleInfo, texGate } from "../model/extras-compat.js";
import { TEX_SIZE, editTexPatch, readTexForm, selectedFormula, svgSize, texColor, texImageElement, texOf } from "../model/extras-tex.js";
import { dataURLToBytes, parseUploadResult } from "../model/file-tools.js";
import { svgDataURLFromText } from "../model/image-tools.js";
import { openExtrasNeededDialog, openTexDialog } from "../view/extras-dialogs.js";

export const id = "extras";
export const group = "Text";

const HINT_INSERT = "Inserts a TeX formula image; needs Plexus Extras";
const HINT_PREAMBLE = "Opens the LaTeX preamble page; needs Plexus Extras";
const HINT_EDIT = "Opens the formula's TeX again; needs Plexus Extras";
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

export function commands(env, deps = {}) {
  const win = () => deps.win ?? env.win;
  const openNeeded = deps.openNeeded ?? openExtrasNeededDialog;
  const openTex = deps.openTex ?? openTexDialog;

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

  const render = (extras, form) => extras.tex2svg(form.tex, { display: form.display, color: form.color, fontSize: form.fontSize });

  const errorText = (error) => {
    if (error?.code === "FEATURE_OFF") return OFF_MESSAGE;
    if (error?.code === "RENDERER_FAILED") return extrasProblem({ reason: "failed" });
    return String(error?.message || error || "Could not draw that formula");
  };

  // Rendered SVG to a staged file (uploaded to Roam when it can be). Throws an Error with a short message.
  const prepare = async (editor, extras, form) => {
    let svg;
    try { svg = await render(extras, form); } catch (error) { throw new Error(errorText(error)); }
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
    return { fileId, size, url };
  };

  const insertFormula = async (editor, extras, form) => {
    const file = await prepare(editor, extras, form);
    const el = texImageElement({ id: env.newId(), fileId: file.fileId, center: env.center(editor.app), size: file.size, form, url: file.url });
    if (!el) throw new Error("Could not draw that formula");
    if (!env.insert(editor, "LaTeX formula", [el])) throw new Error("Could not change the drawing");
    return el.id;
  };

  const editFormula = async (editor, extras, target, form) => {
    const file = await prepare(editor, extras, form);
    let done = false;
    const ok = env.apply(editor, "Edit LaTeX formula", (current) => {
      const changed = new Map();
      for (const el of current) {
        if (el.id !== target.id || el.isDeleted || el.locked) continue;
        const patch = editTexPatch(el, { fileId: file.fileId, size: file.size, form, url: file.url });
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
    const check = checkExtras(win());
    if (!check.ok) return unavailable(check);
    const editor = env.need();
    if (!editor) return env.scripted?.() ? { ok: false, code: "NOT_OPEN" } : undefined;
    let target = null;
    if (mode === "edit") {
      target = selectedFormula(env.selected(editor.app, { groups: false, boundText: false }));
      if (!target) {
        env.toast("Select one LaTeX formula first");
        return env.scripted?.() ? { ok: false, code: "BAD_INPUT" } : undefined;
      }
    }
    const extras = win().PlexusExtras;
    const gate = texGate(win());
    if (!gate.active && gate.mode === "off") {
      env.toast(OFF_MESSAGE);
      return env.scripted?.() ? { ok: false, code: "FEATURE_OFF", hint: OFF_MESSAGE } : undefined;
    }
    const stored = target ? texOf(target) : null;
    const remembered = last.get("form") ?? {};
    const values = stored
      ? { tex: stored.tex, display: stored.display, fontSize: stored.fontSize, color: stored.color }
      : { tex: "", display: remembered.display ?? true, fontSize: remembered.fontSize ?? TEX_SIZE.value, color: strokeColor(editor) };

    if (env.scripted?.()) {
      if (!gate.active) return { ok: false, code: "FEATURE_OFF", hint: "Allow LaTeX formulas in Plexus Extras settings" };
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
        if (mode === "edit") { await editFormula(editor, extras, target, form); return { ok: true, id: target.id }; }
        return { ok: true, id: await insertFormula(editor, extras, form) };
      } catch (error) {
        return { ok: false, code: "BAD_INPUT", error: String(error?.message || error) };
      }
    }

    const ask = !gate.active;
    const preview = ask ? null : async (v) => {
      const form = readTexForm(v);
      if (form.error) throw new Error(form.error);
      try { return await render(extras, form); } catch (error) { throw new Error(errorText(error)); }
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
      preamble: preambleInfo(win()) ? { info: () => preambleInfo(win()), open: () => openPreamble(extras) } : null,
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
        if (mode === "edit") await editFormula(editor, extras, target, form);
        else await insertFormula(editor, extras, form);
        last.set("form", { display: form.display, fontSize: form.fontSize });
      },
    }));
    return undefined;
  };

  return [
    {
      id: "latex",
      label: "LaTeX formula…",
      keywords: ["tex", "math", "equation", "mathjax", "formula", "chemistry", "mhchem"],
      when: "any",
      hint: HINT_INSERT,
      interactive: true,
      run: () => run({ mode: "insert" }),
    },
    {
      id: "latex-edit",
      label: "Edit LaTeX formula",
      keywords: ["tex", "math", "equation", "formula", "change"],
      when: { min: 1, max: 1, types: ["image"], match: isFormula },
      hint: HINT_EDIT,
      interactive: true,
      run: () => run({ mode: "edit" }),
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

// No dialog outlives the drawing it was opened for, or the pack.
export function setup(env) {
  const offClose = env.onEditorClose?.(() => closeDialogs()) ?? (() => {});
  return () => {
    offClose();
    closeDialogs();
  };
}
