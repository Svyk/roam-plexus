// Paste pack: clipboard text as a code block, a link card, linked cards or a grid. Every command opens one form
// whose text field is prefilled from the clipboard when it can be read. Pure logic lives in model/paste-tools.js.
// setup(env) adds one capture listener: a single web address pasted on the canvas follows the pasteUrl setting.
import {
  CARDS_MAX, CODE_MAX_CHARS, CODE_MAX_LINES, TABLE_MAX_COLS, TABLE_MAX_ROWS, cardsGrid, clampColumns, codeBlockElements, codeImageElement, codeImageSource, codeImageSvg,
  parseHttpUrl, swapCardForElement, tableElements, urlCardElements, urlPasteMode,
} from "../model/paste-tools.js";
import { linkedTextElement } from "../model/behaviour-tools.js";
import { viewportToScene } from "../model/scene.js";
import { vetoed } from "../host/script-hooks.js";
import { svgDataURLFromText } from "../model/image-tools.js";
import { serializeRegion } from "../model/region.js";
import { matchingRegion, regionSpecFor, selectionShape } from "../view/paste.js";

export const id = "paste";
export const group = "Paste";

const last = new Map();

// Real-browser clipboard read. Tests inject their own through the second argument of commands().
export function readClipboardIn(win) {
  return async () => {
    try {
      const text = await win?.navigator?.clipboard?.readText?.();
      return typeof text === "string" ? text : "";
    } catch { return ""; }
  };
}

const centerOf = (env, app) => {
  const c = env.center(app);
  return { x: Number.isFinite(c?.x) ? c.x : 0, y: Number.isFinite(c?.y) ? c.y : 0 };
};

function report(env, error) {
  if (error?.name === "PasteError") env.toast(error.message);
  else { console.warn("[plexus] paste failed", error); env.toast("Could not build that"); }
}

export function commands(env, deps = {}) {
  const readClipboard = deps.readClipboard ?? readClipboardIn(env.win);
  const blockText = deps.blockText ?? ((uid) => env.host?.blockInfo?.(uid)?.string ?? null);
  const clip = async () => {
    if (env.scripted?.()) return "";
    try { const t = await readClipboard(); return typeof t === "string" ? t : ""; } catch { return ""; }
  };
  // An empty prefill falls back to the last submitted value, so a failed clipboard read still reopens with something.
  const ask = async (key, title, fields) => {
    const mem = last.get(key) ?? {};
    const values = await env.form({ title, submitLabel: "Paste", fields: fields.map((f) => ({ ...f, value: f.value === "" && mem[f.key] !== undefined ? mem[f.key] : f.value })) });
    if (!values) return null;
    last.set(key, values);
    return values;
  };
  const run = async (key, title, build, fieldsFor) => {
    const editor = env.need();
    if (!editor) return;
    const text = await clip();
    const v = await ask(key, title, fieldsFor(text));
    if (!v) return;
    try {
      const out = build(v, editor);
      if (out.cut) env.toast(typeof out.cut === "string" ? out.cut : "Pasted text was cut to the limit");
      env.insert(editor, title, out.elements);
    } catch (error) { report(env, error); }
  };
  const writeClipboard = deps.writeClipboard ?? (async (text) => { await env.win?.navigator?.clipboard?.writeText?.(text); return true; });
  const textField = (value, hint) => ({ key: "text", label: "Text", type: "textarea", value, hint });

  // VIEWB-29: the selection as one Roam link. An existing region that covers exactly these shapes is reused; otherwise
  // a region is made (the one graph write, on this explicit run). Resolves "((uid))", or null after a toast.
  const linkForSelection = async (ed, ids) => {
    const shape = selectionShape(env.all(ed.app), ids);
    if (!shape) { env.toast("Select shapes first"); return null; }
    let regions = [];
    try { regions = env.host?.regionsOf?.(ed.drawingUid) ?? []; } catch (error) { console.warn("[plexus] region list failed", error); }
    const found = matchingRegion(regions, shape);
    if (found) return `((${found}))`;
    if (typeof env.host?.createRegion !== "function") { env.toast("Could not make a region", { kind: "error" }); return null; }
    try {
      const uid = await env.host.createRegion(ed.drawingUid, serializeRegion(regionSpecFor(ed.drawingUid, shape)));
      return uid ? `((${uid}))` : null;
    } catch (error) {
      console.warn("[plexus] copy as link failed", error);
      env.toast("Could not make a region", { kind: "error" });
      return null;
    }
  };

  return [
    {
      id: "copy-roam-link",
      label: "Copy selection as Roam link",
      keywords: ["region", "reference", "clipboard", "block", "outline", "paste into roam", "link"],
      when: { min: 1 },
      hint: "Copies ((region)) for the selection, to paste into a block",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const selected = env.selected(ed.app);
        if (!selected.length) return env.toast("Select shapes first");
        const link = await linkForSelection(ed, selected.map((el) => el.id));
        if (!link) return;
        try {
          await writeClipboard(link);
          env.toast(`Copied ${link}. Paste it into a block.`);
        } catch (error) {
          console.warn("[plexus] copy as link failed", error);
          env.toast("Could not copy to the clipboard", { kind: "error" });
        }
      },
    },
    {
      id: "code",
      label: "Paste as code block",
      keywords: ["code", "monospace", "snippet", "clipboard", "text"],
      when: "any",
      hint: "Pastes clipboard text as a monospace block",
      run: () => run("code", "Paste as code block",
        (v, ed) => codeBlockElements({ text: v.text, center: centerOf(env, ed.app), newId: env.newId }),
        (text) => [textField(text, `Up to ${CODE_MAX_LINES} lines and ${CODE_MAX_CHARS} characters.`)]),
    },
    {
      id: "code-image",
      label: "Paste code as image",
      keywords: ["code", "picture", "monospace", "snippet", "clipboard", "image", "svg"],
      when: "any",
      hint: "Pastes clipboard code as a picture that keeps its text",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const v = await ask("code-image", "Paste code as image", [textField(await clip(), `Up to ${CODE_MAX_LINES} lines and ${CODE_MAX_CHARS} characters.`)]);
        if (!v) return;
        try {
          const img = codeImageSvg(v.text);
          if (img.cut) env.toast("Pasted text was cut to the limit");
          const fileId = env.newId();
          if (!env.addFiles(editor, [{ id: fileId, dataURL: svgDataURLFromText(img.svg), mimeType: "image/svg+xml", created: Date.now() }])) return env.toast("Could not add the picture");
          const el = codeImageElement({ id: env.newId(), fileId, center: centerOf(env, editor.app), width: img.width, height: img.height, source: img.body });
          if (!el) return env.toast("Could not build that");
          env.insert(editor, "Paste code as image", [el]);
        } catch (error) { report(env, error); }
      },
    },
    {
      id: "edit-code-image",
      label: "Edit code image",
      keywords: ["code", "picture", "text", "copy", "source", "image"],
      when: { min: 1, max: 1, types: ["image"], match: (el) => !!codeImageSource(el) },
      hint: "Copies the code text of a code picture to the clipboard",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const sel = env.selectedIds?.(editor.app) ?? [];
        const ids = new Set(Array.isArray(sel) ? sel : sel instanceof Set ? [...sel] : Object.keys(sel));
        if (!ids.size) return;
        const el = env.all(editor.app).find((x) => ids.has(x.id) && codeImageSource(x));
        if (!el) return env.toast("Select a code image first");
        try {
          await writeClipboard(codeImageSource(el));
          env.toast("Code copied. Paste it as a code block");
        } catch { env.toast("Could not copy the code"); }
      },
    },
    {
      id: "url-card",
      label: "Paste URL as link card",
      keywords: ["url", "link", "web", "address", "bookmark", "card"],
      when: "any",
      hint: "Pastes a web address as a link card",
      run: () => run("url-card", "Paste URL as link card",
        (v, ed) => urlCardElements({ url: v.url, title: v.title, center: centerOf(env, ed.app), measure: env.measure, newId: env.newId }),
        (text) => [
          { key: "url", label: "URL", type: "text", value: parseHttpUrl(text) ?? "", hint: "http or https" },
          { key: "title", label: "Title (optional)", type: "text", value: "" },
        ]),
    },
    {
      id: "cards",
      label: "Paste lines as cards…",
      keywords: ["cards", "lines", "list", "grid", "page", "reference", "clipboard"],
      when: "any",
      hint: "Makes one card per clipboard line",
      run: () => run("cards", "Paste lines as cards",
        (v, ed) => {
          const out = cardsGrid({ text: v.text, columns: clampColumns(v.columns), blockText, center: centerOf(env, ed.app), measure: env.measure, newId: env.newId });
          return { ...out, cut: out.cut ? `Only the first ${CARDS_MAX} lines were used` : false };
        },
        (text) => [
          textField(text, "One card per line. [[Page]] and ((uid)) lines become linked cards."),
          { key: "columns", label: "Columns (1 to 8)", type: "number", value: 1 },
        ]),
    },
    {
      id: "table",
      label: "Paste table as grid…",
      keywords: ["table", "grid", "csv", "tsv", "markdown", "spreadsheet", "cells", "clipboard"],
      when: "any",
      hint: "Builds a grid from copied table rows",
      run: () => run("table", "Paste table as grid",
        (v, ed) => {
          const out = tableElements({ text: v.text, header: v.header, center: centerOf(env, ed.app), measure: env.measure, newId: env.newId });
          return { ...out, cut: out.cut ? `Only ${TABLE_MAX_ROWS} rows by ${TABLE_MAX_COLS} columns were used` : false };
        },
        (text) => [
          textField(text, "Tab or comma separated, or a Markdown table."),
          { key: "header", label: "Header row", type: "select", value: "auto", options: [{ value: "auto", label: "Auto" }, { value: "yes", label: "First row is a header" }, { value: "no", label: "No header" }] },
        ]),
    },
  ];
}

function editing(doc, target) {
  const hit = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable || !!el.classList?.contains?.("excalidraw-wysiwyg");
  };
  return hit(target) || hit(doc?.activeElement);
}

// VIEW-17: a single web address pasted on the canvas. The listener tests the clipboard first and asks for the editor last,
// so it costs nothing while no drawing is open. Several lines of text belong to the behaviours pack and never reach this.
export function setup(env) {
  const doc = env.doc;

  const swap = (ed, ids, url) => {
    const cur = env.editor?.();
    if (!cur || cur.app !== ed.app) return;
    const textId = env.newId();
    const build = (center) => linkedTextElement({ url, center, measure: env.measure, newId: () => textId });
    const plan = swapCardForElement(env.all(cur.app), ids, build);
    if (!plan) return env.toast("That card is gone");
    env.apply(cur, "Paste URL as text", (current) => swapCardForElement(current, ids, build)?.next ?? current, { select: plan.select });
  };

  const onPaste = (e) => {
    if (e.defaultPrevented) return;
    const cd = e.clipboardData;
    if (!cd) return;
    let types;
    try { types = Array.from(cd.types ?? []); } catch { return; }
    if (!types.includes("text/plain") || types.includes("Files") || types.some((t) => /excalidraw/i.test(t))) return;
    let raw = "";
    try { raw = cd.getData("text/plain") || ""; } catch { return; }
    const url = parseHttpUrl(raw);
    if (!url) return;
    const target = e.target;
    if (editing(doc, target)) return;
    const ed = env.editor();
    if (!ed) return;
    const inside = target === doc.body || target === doc.documentElement || (target && typeof ed.el?.contains === "function" && ed.el.contains(target));
    if (!inside || ed.app?.state?.editingTextElement) return;
    if (vetoed(env.plexus, "paste", { uid: ed.drawingUid, text: raw, types })) return;
    const mode = urlPasteMode(env.settings?.().pasteUrl);
    const last = ed.app.lastViewportPosition;
    let c = null;
    if (Number.isFinite(last?.x) && Number.isFinite(last?.y)) {
      const rect = ed.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      c = viewportToScene({ x: last.x, y: last.y, appState: { ...(ed.app.state ?? {}), offsetLeft: rect.left, offsetTop: rect.top } });
    }
    if (!Number.isFinite(c?.x) || !Number.isFinite(c?.y)) c = env.center(ed.app);
    const center = { x: Number.isFinite(c?.x) ? c.x : 0, y: Number.isFinite(c?.y) ? c.y : 0 };
    let made;
    try {
      made = mode === "text"
        ? [linkedTextElement({ url, center, measure: env.measure, newId: env.newId })]
        : urlCardElements({ url, center, measure: env.measure, newId: env.newId }).elements;
    } catch (error) {
      console.warn("[plexus] url paste failed", error);
      return;
    }
    if (made.some((x) => !x)) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    if (!env.insert(ed, "Paste URL", made)) return;
    if (mode === "ask") {
      const ids = made.map((x) => x.id);
      env.toast("Pasted as a link card", { action: { label: "Make it text instead", run: () => swap(ed, ids, url) } });
    }
  };

  return env.listen(doc, "paste", onPaste, { capture: true });
}
