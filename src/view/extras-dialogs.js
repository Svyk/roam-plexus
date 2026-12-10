// Dialogs for the Plexus Extras commands: "Plexus Extras needed" (what it is, where to get it, versions) and the LaTeX
// form with a live preview. Keys never reach Roam or Excalidraw; Escape closes; focus goes back to where it was.
// No user text ever goes into innerHTML: the preview is an <img> of the rendered SVG.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const PREVIEW_MS = 150;
let current = null;
const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

function shell(doc, className, title, zIndex) {
  if (current) current.close();
  const listeners = [];
  const timers = new Set();
  const state = { done: false };
  const returnTo = doc.activeElement ?? null;
  const mk = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };
  const root = mk("div", `plexus-portal plexus-extras-dialog ${className}`);
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", title);
  root.append(mk("div", "plexus-form-title", title));
  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); if (!state.done) fn(); }, ms);
    timers.add(t);
    return t;
  };
  const cancelLater = (t) => { clearTimeout(t); timers.delete(t); };
  const handle = { state, root, mk, on, later, cancelLater, close: null, onClose: null };
  handle.close = () => {
    if (state.done) return;
    state.done = true;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    for (const [node, type, fn] of listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch (e) { console.warn("[plexus] extras dialog remove failed", e); }
    if (current === handle) current = null;
    try { if (returnTo?.isConnected !== false) returnTo?.focus?.(); } catch { /* the canvas went away */ }
    try { handle.onClose?.(); } catch (e) { console.warn("[plexus] extras dialog onClose failed", e); }
  };
  // Keys stay inside the dialog. submit() runs on Enter (Ctrl or Cmd+Enter inside a textarea).
  handle.isolate = (nodes, submit) => {
    const keydown = (e) => {
      e.stopPropagation?.();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault?.(); handle.close(); return; }
      if (e.key !== "Enter" || !submit) return;
      const t = tagOf(e.target);
      if (t === "button") return;
      if (t === "textarea" && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault?.();
      submit();
    };
    for (const node of nodes) {
      on(node, "keydown", keydown);
      for (const type of ISOLATED) on(node, type, (e) => e.stopPropagation?.());
    }
  };
  handle.mount = (focus) => {
    try {
      doc.body.append(root);
      focus?.focus?.();
    } catch (e) {
      console.warn("[plexus] extras dialog failed", e);
      handle.close();
      return false;
    }
    current = handle;
    return true;
  };
  return handle;
}

// check: the result of checkExtras. copy(text) resolves true when the URL reached the clipboard.
export function openExtrasNeededDialog({ doc, check, problem = "", url, copy = async () => false, onClose = () => {}, zIndex = 100003 } = {}) {
  const h = shell(doc, "plexus-extras-needed", "Plexus Extras needed", zIndex);
  h.onClose = onClose;
  const { mk, root, on } = h;
  root.append(
    mk("p", "plexus-extras-text", "Plexus Extras is a second Roam extension that holds the heavy parts, such as MathJax and the LaTeX preamble, so Plexus itself stays small."),
  );
  if (problem) root.append(mk("p", "plexus-extras-problem", problem));
  const versions = mk("dl", "plexus-extras-versions");
  versions.append(
    mk("dt", "", "Needed"), mk("dd", "", `${check?.needed?.extras ?? "0.1.0"} or newer`),
    mk("dt", "", "Found"), mk("dd", "", check?.found?.extras ? `${check.found.extras}` : "not installed"),
  );
  root.append(versions);
  root.append(mk("p", "plexus-extras-text", "In Roam: Settings, Roam Depot, Developer extensions, then add this address:"));
  const field = mk("input", "plexus-form-input plexus-extras-url");
  field.type = "text";
  field.readOnly = true;
  field.value = String(url ?? "");
  field.setAttribute?.("aria-label", "Plexus Extras address");
  root.append(field);
  const copyBtn = mk("button", "plexus-toolbar-button", "Copy URL");
  copyBtn.type = "button";
  const closeBtn = mk("button", "plexus-toolbar-button", "Close");
  closeBtn.type = "button";
  const actions = mk("div", "plexus-form-actions");
  actions.append(copyBtn, closeBtn);
  root.append(actions);
  on(copyBtn, "click", async (e) => {
    e.stopPropagation?.();
    let ok = false;
    try { ok = await copy(String(url ?? "")); } catch { ok = false; }
    if (h.state.done) return;
    copyBtn.textContent = ok ? "Copied" : "Copy failed";
    h.later(() => { copyBtn.textContent = "Copy URL"; }, 1600);
  });
  on(closeBtn, "click", (e) => { e.stopPropagation?.(); h.close(); });
  on(field, "focus", () => { try { field.select?.(); } catch { /* not selectable */ } });
  h.isolate([root, field], null);
  if (!h.mount(copyBtn)) return null;
  return { el: root, close: h.close, isOpen: () => !h.state.done };
}

export const ALLOW_CHOICES = Object.freeze([
  { value: "minutes", label: "For 30 minutes" },
  { value: "session", label: "For this session" },
  { value: "permanent", label: "Always" },
]);

// preamble: { info() -> { on, lines }, open() } adds the "Preamble: on (N lines)" row with a link that opens the preamble page.
// values: { tex, display, fontSize, color }. ask: show the "Allow LaTeX" choice (gate set to Ask each time).
// preview(values) resolves an SVG string or rejects with { message }; null turns the preview off.
// onSubmit(values) may throw to keep the dialog open with the message; values.allow holds the choice when asked.
export function openTexDialog({
  doc, title = "LaTeX formula", submitLabel = "Insert", values = {}, ask = false, preview = null,
  toDataURL, preamble: preambleRow = null, onSubmit = () => {}, onClose = () => {}, zIndex = 100003,
} = {}) {
  const h = shell(doc, "plexus-tex-dialog", title, zIndex);
  h.onClose = onClose;
  const { mk, root, on } = h;
  const row = (labelText, input, cls = "plexus-form-row") => {
    const r = mk("div", cls);
    const label = mk("label", "plexus-form-label", labelText);
    if (input.type === "checkbox") r.append(input, label); else r.append(label, input);
    return r;
  };
  const tex = mk("textarea", "plexus-form-input plexus-tex-source");
  tex.value = String(values.tex ?? "");
  tex.placeholder = "\\frac{a}{b}";
  tex.spellcheck = false;
  tex.setAttribute?.("aria-label", "TeX");
  const display = mk("input", "plexus-form-input");
  display.type = "checkbox";
  display.checked = values.display !== false;
  const size = mk("input", "plexus-form-input");
  size.type = "number";
  size.min = "8";
  size.max = "200";
  size.step = "1";
  size.value = String(values.fontSize ?? 20);
  const color = mk("input", "plexus-form-input");
  color.type = "color";
  color.value = String(values.color ?? "#1e1e1e");
  const options = mk("div", "plexus-tex-options");
  options.append(row("Display style", display), row("Size", size), row("Colour", color));

  const view = mk("div", "plexus-tex-preview");
  view.setAttribute?.("aria-live", "polite");
  const note = mk("div", "plexus-tex-note", "");
  view.append(note);
  let img = null;

  const radios = [];
  let allowRow = null;
  if (ask) {
    allowRow = mk("fieldset", "plexus-tex-allow");
    allowRow.append(mk("legend", "plexus-form-label", "Allow LaTeX in this graph"));
    for (const [i, c] of ALLOW_CHOICES.entries()) {
      const item = mk("label", "plexus-form-radio");
      const dot = mk("input", "plexus-form-input");
      dot.type = "radio";
      dot.name = "plexus-tex-allow";
      dot.value = c.value;
      dot.checked = i === 0;
      item.append(dot, mk("span", "", c.label));
      allowRow.append(item);
      radios.push(dot);
    }
  }
  let preambleText = null;
  let preambleLink = null;
  let preambleBox = null;
  if (preambleRow) {
    preambleBox = mk("div", "plexus-tex-preamble");
    preambleText = mk("span", "plexus-tex-preamble-text", "");
    preambleLink = mk("button", "plexus-tex-link", "Edit");
    preambleLink.type = "button";
    preambleLink.title = "Open the Plexus/LaTeX preamble page in the sidebar";
    preambleBox.append(preambleText, preambleLink);
  }
  const showPreamble = () => {
    if (!preambleText) return;
    let info = null;
    try { info = preambleRow.info(); } catch { info = null; }
    preambleText.textContent = info ? (info.on ? `Preamble: on (${info.lines} ${info.lines === 1 ? "line" : "lines"})` : "Preamble: off") : "";
  };
  showPreamble();
  const error = mk("div", "plexus-form-error", "");
  const save = mk("button", "plexus-toolbar-button", submitLabel);
  save.type = "button";
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  const actions = mk("div", "plexus-form-actions");
  actions.append(save, cancel);
  root.append(tex, options, view);
  if (preambleBox) root.append(preambleBox);
  if (allowRow) root.append(allowRow);
  root.append(error, actions);

  const read = () => ({
    tex: String(tex.value ?? ""),
    display: !!display.checked,
    fontSize: Number(size.value),
    color: String(color.value ?? ""),
    ...(ask ? { allow: String(radios.find((r) => r.checked)?.value ?? "minutes") } : {}),
  });

  let seq = 0;
  let pending = null;
  const show = (svg) => {
    if (!img) {
      img = mk("img", "plexus-tex-image");
      img.alt = "Formula preview";
      img.draggable = false;
      view.append(img);
    }
    img.src = toDataURL ? toDataURL(svg) : "";
    img.hidden = false;
    note.textContent = "";
    view.setAttribute?.("data-state", "ready");
  };
  const showNote = (text, stateName) => {
    if (img) img.hidden = true;
    note.textContent = text;
    view.setAttribute?.("data-state", stateName);
  };
  const runPreview = async () => {
    showPreamble();
    if (!preview) return;
    const mine = ++seq;
    const v = read();
    if (!v.tex.trim()) { showNote("Type TeX above to see the formula", "empty"); return; }
    try {
      const svg = await preview(v);
      if (h.state.done || mine !== seq) return;
      show(svg);
    } catch (e) {
      if (h.state.done || mine !== seq) return;
      showNote(String(e?.message || e || "Could not draw that formula"), "error");
    }
  };
  const schedule = () => {
    if (!preview) return;
    if (pending != null) h.cancelLater(pending);
    pending = h.later(() => { pending = null; runPreview(); }, PREVIEW_MS);
  };
  if (!preview) showNote(ask ? `${submitLabel} allows LaTeX, then shows the formula` : "No preview", "off");

  const state = { busy: false };
  const submit = async () => {
    if (h.state.done || state.busy) return;
    state.busy = true;
    save.disabled = true;
    error.textContent = "";
    try {
      await onSubmit(read());
      state.busy = false;
      h.close();
    } catch (e) {
      state.busy = false;
      save.disabled = false;
      if (!h.state.done) error.textContent = String(e?.message || e);
    }
  };
  const inputs = [tex, display, size, color, ...radios, ...(preambleLink ? [preambleLink] : [])];
  h.isolate([root, ...inputs], submit);
  if (preambleLink) {
    on(preambleLink, "click", async (e) => {
      e.stopPropagation?.();
      error.textContent = "";
      try { await preambleRow.open(); } catch (err) { if (!h.state.done) error.textContent = String(err?.message || err); }
      if (!h.state.done) showPreamble();
    });
  }
  for (const node of [tex, size]) on(node, "input", () => schedule());
  for (const node of [display, size, color]) on(node, "change", (e) => { e.stopPropagation?.(); schedule(); });
  on(save, "click", (e) => { e.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e.stopPropagation?.(); h.close(); });

  if (!h.mount(tex)) return null;
  if (preview) runPreview();
  return { el: root, close: h.close, isOpen: () => !h.state.done, refresh: runPreview };
}
