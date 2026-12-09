// Paste pack: clipboard text as a code block, a link card, linked cards or a grid. Every command opens one form
// whose text field is prefilled from the clipboard when it can be read. Pure logic lives in model/paste-tools.js.
import {
  CARDS_MAX, CODE_MAX_CHARS, CODE_MAX_LINES, TABLE_MAX_COLS, TABLE_MAX_ROWS, cardsGrid, clampColumns, codeBlockElements,
  parseHttpUrl, tableElements, urlCardElements,
} from "../model/paste-tools.js";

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
  const textField = (value, hint) => ({ key: "text", label: "Text", type: "textarea", value, hint });

  return [
    {
      id: "code",
      label: "Paste as code block",
      keywords: ["code", "monospace", "snippet", "clipboard", "text"],
      run: () => run("code", "Paste as code block",
        (v, ed) => codeBlockElements({ text: v.text, center: centerOf(env, ed.app), newId: env.newId }),
        (text) => [textField(text, `Up to ${CODE_MAX_LINES} lines and ${CODE_MAX_CHARS} characters.`)]),
    },
    {
      id: "url-card",
      label: "Paste URL as link card",
      keywords: ["url", "link", "web", "address", "bookmark", "card"],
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
