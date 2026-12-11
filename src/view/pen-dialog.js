// Pen editor dialog ("Edit pen…"): sets name, colour, width, opacity, stroke style, taper and smoothing, with a live
// stroke preview drawn by the same taper code used on the canvas. Isolates keyboard input from Roam and Excalidraw.
import {
  SMOOTH_MODES, STROKE_STYLES, TAPER_PROFILES, clashesBuiltin, previewStrokeSvg, smoothOf, strokeStyleOf, taperOf,
} from "../model/pen-tools.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
const HEX6_RE = /^#[0-9a-fA-F]{6}$/;

const STYLE_LABELS = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
const TAPER_LABELS = { none: "None", start: "Start", end: "End", both: "Both ends", "thick-thin-thick": "Thick-thin-thick" };
const SMOOTH_LABELS = { off: "Off", light: "Light", strong: "Strong" };

let current = null;

const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

function toHex6(color) {
  if (HEX6_RE.test(String(color ?? ""))) return String(color);
  if (/^#[0-9a-fA-F]{3}$/.test(String(color ?? ""))) {
    const [, r, g, b] = color;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "#1e1e1e";
}

// Opens the pen editor modal. Only one dialog is open at a time; closing removes all DOM nodes and listeners.
export function openPenDialog({ doc, zIndex = 100004, pen, isBuiltin = false, onSave, onReset, onClose } = {}) {
  if (!doc?.createElement || !doc.body || !pen) return null;
  if (current) current.close();

  const handle = { done: false, listeners: [] };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => {
    node.addEventListener?.(type, fn);
    handle.listeners.push([node, type, fn]);
  };

  const root = mk("div", "plexus-portal plexus-form-prompt plexus-pen-dialog");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", "Edit pen");

  const title = mk("div", "plexus-form-title", "Edit pen");
  const preview = mk("div", "plexus-pen-preview");

  // Name
  const nameInput = mk("input", "plexus-form-input");
  nameInput.type = "text";
  nameInput.value = String(pen.label ?? "");
  nameInput.setAttribute?.("data-field", "name");

  // Colour: "Use current ink" checkbox + colour picker + hex text
  const useCurrent = mk("input", "plexus-form-input");
  useCurrent.type = "checkbox";
  useCurrent.checked = !pen.color;
  useCurrent.setAttribute?.("data-field", "useCurrent");
  const colorPicker = mk("input", "plexus-pen-color-picker");
  colorPicker.type = "color";
  colorPicker.value = toHex6(pen.color);
  colorPicker.setAttribute?.("data-field", "colorPicker");
  const colorText = mk("input", "plexus-form-input plexus-pen-color-text");
  colorText.type = "text";
  colorText.placeholder = "#e03131";
  colorText.value = pen.color ?? "";
  colorText.setAttribute?.("data-field", "colour");

  // Width
  const widthInput = mk("input", "plexus-form-input");
  widthInput.type = "number";
  widthInput.min = "0.5";
  widthInput.max = "40";
  widthInput.step = "0.5";
  widthInput.value = String(pen.strokeWidth ?? 2);
  widthInput.setAttribute?.("data-field", "width");

  // Opacity
  const opacityInput = mk("input", "plexus-form-input");
  opacityInput.type = "number";
  opacityInput.min = "0";
  opacityInput.max = "100";
  opacityInput.step = "5";
  opacityInput.value = String(pen.opacity ?? 100);
  opacityInput.setAttribute?.("data-field", "opacity");

  // Selects
  const makeSelect = (field, values, labels, initial) => {
    const sel = mk("select", "plexus-form-input");
    sel.setAttribute?.("data-field", field);
    for (const v of values) {
      const o = mk("option", "", labels[v] ?? v);
      o.value = v;
      sel.append?.(o);
    }
    sel.value = initial;
    return sel;
  };
  const styleSelect = makeSelect("strokeStyle", STROKE_STYLES, STYLE_LABELS, strokeStyleOf(pen.strokeStyle));
  const taperSelect = makeSelect("taper", TAPER_PROFILES, TAPER_LABELS, taperOf(pen.taper));
  const smoothSelect = makeSelect("smooth", SMOOTH_MODES, SMOOTH_LABELS, smoothOf(pen.smooth));

  const row = (labelText, ...children) => {
    const r = mk("div", "plexus-form-row");
    r.append?.(mk("label", "plexus-form-label", labelText), ...children);
    return r;
  };

  const colorRow = mk("div", "plexus-form-row");
  colorRow.append?.(mk("label", "plexus-form-label", "Colour"));
  const colorControls = mk("div", "plexus-pen-color-row");
  const currentWrap = mk("label", "plexus-pen-current-ink");
  currentWrap.append?.(useCurrent, mk("span", "", "Current ink"));
  colorControls.append?.(colorPicker, colorText, currentWrap);
  colorRow.append?.(colorControls);

  const error = mk("div", "plexus-form-error", "");

  const readDraft = () => {
    const rawColour = String(colorText.value ?? "").trim();
    const color = useCurrent.checked || !rawColour ? null : rawColour;
    return {
      id: pen.id,
      label: String(nameInput.value ?? "").trim(),
      color,
      strokeWidth: Number(widthInput.value),
      opacity: Number(opacityInput.value),
      strokeStyle: strokeStyleOf(styleSelect.value),
      taper: taperOf(taperSelect.value),
      smooth: smoothOf(smoothSelect.value),
    };
  };

  const paintPreview = () => {
    const d = readDraft();
    preview.innerHTML = previewStrokeSvg({
      ...d,
      color: d.color && HEX_RE.test(d.color) ? d.color : null,
      strokeWidth: Number.isFinite(d.strokeWidth) ? d.strokeWidth : 2,
      opacity: Number.isFinite(d.opacity) ? d.opacity : 100,
    });
  };

  on(useCurrent, "change", () => {
    if (useCurrent.checked) colorText.value = "";
    else if (!HEX_RE.test(colorText.value.trim())) colorText.value = colorPicker.value;
    paintPreview();
  });
  on(colorPicker, "input", () => {
    useCurrent.checked = false;
    colorText.value = colorPicker.value;
    paintPreview();
  });
  on(colorText, "input", () => {
    const t = String(colorText.value ?? "").trim();
    useCurrent.checked = !t;
    if (HEX6_RE.test(t)) colorPicker.value = t;
    paintPreview();
  });
  for (const ctrl of [widthInput, opacityInput, styleSelect, taperSelect, smoothSelect]) {
    on(ctrl, "input", paintPreview);
    on(ctrl, "change", paintPreview);
  }

  const close = () => {
    if (handle.done) return;
    handle.done = true;
    for (const [node, type, fn] of handle.listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch { /* already removed */ }
    if (current === handle) current = null;
    try { onClose?.(); } catch (e) { console.warn("[plexus] pen dialog onClose failed", e); }
  };
  handle.close = close;

  const submit = () => {
    if (handle.done) return;
    error.textContent = "";
    const d = readDraft();
    if (!d.label) { error.textContent = "Give the pen a name"; return; }
    if (clashesBuiltin(d.label, isBuiltin ? pen.id : null)) {
      error.textContent = "That name belongs to a built-in pen";
      return;
    }
    if (!Number.isFinite(d.strokeWidth)) { error.textContent = "Stroke width must be a number"; return; }
    if (!Number.isFinite(d.opacity)) { error.textContent = "Opacity must be a number"; return; }
    if (d.color && !HEX_RE.test(d.color)) {
      error.textContent = "Use a colour like #e03131, or leave it blank";
      return;
    }
    try {
      onSave?.(d);
    } catch (e) {
      error.textContent = String(e?.message || e);
      return;
    }
    close();
  };

  const actions = mk("div", "plexus-form-actions");
  if (isBuiltin && typeof onReset === "function") {
    const reset = mk("button", "plexus-toolbar-button plexus-pen-reset", "Reset");
    reset.type = "button";
    on(reset, "click", (e) => {
      e?.stopPropagation?.();
      try { onReset(pen.id); } catch (err) { console.warn("[plexus] pen reset failed", err); }
      close();
    });
    actions.append?.(reset);
  }
  const save = mk("button", "plexus-toolbar-button plexus-pen-save", "Save");
  save.type = "button";
  const cancel = mk("button", "plexus-toolbar-button plexus-pen-cancel", "Cancel");
  cancel.type = "button";
  on(save, "click", (e) => { e?.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e?.stopPropagation?.(); close(); });
  actions.append?.(save, cancel);

  root.append?.(
    title,
    preview,
    row("Name", nameInput),
    colorRow,
    row("Stroke width", widthInput),
    row("Opacity (%)", opacityInput),
    row("Stroke style", styleSelect),
    row("Taper", taperSelect),
    row("Smooth strokes", smoothSelect),
    error,
    actions,
  );

  const keydown = (e) => {
    e?.stopPropagation?.();
    if (e?.isComposing || e?.keyCode === 229) return;
    if (e?.key === "Escape") { e.preventDefault?.(); close(); return; }
    if (e?.key === "Enter") {
      if (tagOf(e.target) === "button") return;
      e.preventDefault?.();
      submit();
    }
  };
  const allInputs = [nameInput, useCurrent, colorPicker, colorText, widthInput, opacityInput, styleSelect, taperSelect, smoothSelect];
  for (const node of [root, ...allInputs]) {
    on(node, "keydown", keydown);
    for (const type of ISOLATED) on(node, type, (e) => e?.stopPropagation?.());
  }

  paintPreview();
  doc.body.append?.(root);
  try { nameInput.focus?.(); nameInput.select?.(); } catch { /* best effort */ }
  current = handle;
  return { el: root, close, isOpen: () => !handle.done };
}
