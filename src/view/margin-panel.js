// Small panel for "Link note to highlights": one row per highlight of the selected clippings (colour swatch, tick, first
// words) with a label field each, recent labels offered under the field. Same look and key isolation as the pack forms: typing
// never reaches Roam or Excalidraw, Enter submits, Escape and Cancel close. onSubmit(values) may throw to show its message.
import { FORM_MIN_Z_INDEX } from "./form-prompt.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const SWATCH = /^#[0-9a-f]{3,8}$/i;
let current = null;

// rows: [{ text, fill, ticked }]; values come back as { pick_i, label_i } (the keys the scripted form uses).
export function openMarginPanel({ doc, title = "Link note to highlights", note = "", rows = [], recent = [], defaultLabel = "about", submitLabel = "Link", zIndex = FORM_MIN_Z_INDEX, onSubmit = () => {}, onClose = () => {} } = {}) {
  if (current) current.close();
  const listeners = [];
  const state = { done: false, busy: false };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };

  const root = mk("div", "plexus-portal plexus-form-prompt plexus-margin-panel");
  root.style.zIndex = String(Math.max(Number(zIndex) || 0, FORM_MIN_Z_INDEX));
  root.setAttribute?.("role", "dialog");
  root.append(mk("div", "plexus-form-title", title));
  if (note) root.append(mk("div", "plexus-margin-note", note));
  const listId = `plexus-margin-labels-${Math.floor(Math.random() * 1e9).toString(36)}`;
  const datalist = mk("datalist", "");
  datalist.id = listId;
  for (const label of recent) {
    const opt = mk("option", "");
    opt.value = String(label);
    datalist.append(opt);
  }
  root.append(datalist);
  const controls = [];
  rows.forEach((row, i) => {
    const line = mk("div", "plexus-form-row plexus-margin-row");
    const tick = mk("input", "plexus-form-input plexus-margin-tick");
    tick.type = "checkbox";
    tick.checked = !!row.ticked;
    const swatch = mk("span", "plexus-form-swatch plexus-margin-swatch");
    if (SWATCH.test(String(row.fill ?? ""))) swatch.style.backgroundColor = row.fill;
    const text = mk("label", "plexus-form-label plexus-margin-text", row.text);
    const label = mk("input", "plexus-form-input plexus-margin-label");
    label.type = "text";
    label.value = defaultLabel;
    label.setAttribute?.("list", listId);
    label.setAttribute?.("aria-label", `Label for ${row.text}`);
    label.disabled = !tick.checked;
    on(tick, "change", () => { label.disabled = !tick.checked; });
    line.append(tick, swatch, text, label);
    root.append(line);
    controls.push({ i, tick, label });
  });
  const error = mk("div", "plexus-form-error", "");
  const save = mk("button", "plexus-toolbar-button", submitLabel);
  save.type = "button";
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  const actions = mk("div", "plexus-form-actions");
  actions.append(save, cancel);
  root.append(error, actions);

  const values = () => {
    const out = {};
    for (const c of controls) {
      out[`pick_${c.i}`] = !!c.tick.checked;
      out[`label_${c.i}`] = String(c.label.value ?? "");
    }
    return out;
  };
  const close = () => {
    if (state.done) return;
    state.done = true;
    for (const [node, type, fn] of listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch (e) { console.warn("[plexus] margin panel remove failed", e); }
    if (current === handle) current = null;
    try { onClose(); } catch (e) { console.warn("[plexus] margin panel onClose failed", e); }
  };
  const submit = async () => {
    if (state.done || state.busy) return;
    state.busy = true;
    error.textContent = "";
    try {
      await onSubmit(values());
      state.busy = false;
      close();
    } catch (e) {
      state.busy = false;
      if (!state.done) error.textContent = String(e?.message || e);
    }
  };
  const keydown = (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      if (String(e.target?.tagName ?? "").toLowerCase() === "button") return;
      e.preventDefault?.();
      submit();
    } else if (e.key === "Escape") { e.preventDefault?.(); close(); }
  };
  for (const node of [root, ...controls.flatMap((c) => [c.tick, c.label])]) {
    on(node, "keydown", keydown);
    for (const type of ISOLATED) on(node, type, (e) => e.stopPropagation?.());
  }
  on(save, "click", (e) => { e.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e.stopPropagation?.(); close(); });
  const handle = { el: root, close, submit, isOpen: () => !state.done };
  try {
    doc.body.append(root);
    const first = controls.find((c) => c.tick.checked)?.label ?? controls[0]?.tick;
    first?.focus?.();
  } catch (e) {
    console.warn("[plexus] margin panel failed", e);
    close();
    return null;
  }
  current = handle;
  return handle;
}
