// The print dialog: one small modal with the fields, a live page count and a strip of at most 12 page thumbnails drawn
// one at a time. Keys never reach Roam or Excalidraw. Enter prints, Escape closes, focus goes back to where it was.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
let currentDialog = null;
const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

// fields: [{ key, type, label, value, options?, show?(values), min, max, step, hint, placeholder }]. plan(values) returns
// { summary, error?, preview: { pages: [{ number, orient, w, h, item, cells }], more } }. thumb(item) resolves a Blob or null.
// onSubmit(values) may throw to show a message; otherwise the dialog closes.
export function openPrintDialog({
  doc, title = "Print or save as PDF", fields = [], submitLabel = "Print", plan, thumb, onSubmit = () => {}, onClose = () => {}, zIndex = 100003,
} = {}) {
  if (currentDialog) currentDialog.close();
  const view = doc.defaultView;
  const state = { done: false, busy: false };
  const listeners = [];
  const urls = new Map();
  const failed = new Set();
  const queue = [];
  let pumping = false;
  const returnTo = doc.activeElement ?? null;
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };

  const root = mk("div", "plexus-portal plexus-print-dialog");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", title);
  const controls = [];
  const rows = mk("div", "plexus-print-fields");
  for (const f of fields) {
    const type = f.type ?? "text";
    const row = mk("div", "plexus-form-row");
    const label = mk("label", "plexus-form-label", f.label ?? f.key);
    let input;
    if (type === "select") {
      input = mk("select", "plexus-form-input");
      for (const o of f.options ?? []) {
        const opt = mk("option", "", o.label ?? o.value);
        opt.value = String(o.value);
        input.append(opt);
      }
      input.value = String(f.value ?? f.options?.[0]?.value ?? "");
    } else {
      input = mk("input", "plexus-form-input");
      input.type = type === "number" || type === "checkbox" ? type : "text";
      if (type === "checkbox") input.checked = !!f.value;
      else input.value = f.value == null ? "" : String(f.value);
      if (type === "number") {
        if (f.min != null) input.min = String(f.min);
        if (f.max != null) input.max = String(f.max);
        if (f.step != null) input.step = String(f.step);
      }
    }
    if (f.placeholder) input.placeholder = String(f.placeholder);
    if (type === "checkbox") row.append(input, label); else row.append(label, input);
    if (f.hint) row.append(mk("div", "plexus-form-hint", f.hint));
    rows.append(row);
    controls.push({ f, type, input, row });
  }
  const count = mk("div", "plexus-print-count", "");
  count.setAttribute?.("aria-live", "polite");
  const strip = mk("div", "plexus-print-strip");
  const error = mk("div", "plexus-form-error", "");
  const save = mk("button", "plexus-toolbar-button", submitLabel);
  save.type = "button";
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  const actions = mk("div", "plexus-form-actions");
  actions.append(save, cancel);
  root.append(mk("div", "plexus-form-title", title), rows, count, strip, error, actions);

  const readValues = () => {
    const values = {};
    for (const { f, type, input } of controls) values[f.key] = type === "checkbox" ? !!input.checked : String(input.value ?? "");
    return values;
  };
  const safe = (fn, fallback) => {
    try { return fn(); } catch (e) { console.warn("[plexus] print dialog callback failed", e); return fallback; }
  };

  const makeUrl = (blob) => {
    try { return view?.URL?.createObjectURL?.(blob) ?? null; } catch { return null; }
  };
  const paintThumb = (item) => {
    const url = urls.get(item);
    for (const card of strip.children) {
      if (card.getAttribute?.("data-item") !== String(item)) continue;
      card.setAttribute?.("data-state", url ? "ready" : "failed");
      if (!url || Array.from(card.children).some((c) => tagOf(c) === "img")) continue;
      const img = mk("img", "plexus-print-thumb");
      img.src = url;
      img.alt = "";
      img.draggable = false;
      card.append(img);
    }
  };
  const pump = async () => {
    if (pumping || state.done) return;
    pumping = true;
    try {
      while (queue.length && !state.done) {
        const item = queue.shift();
        if (urls.has(item) || failed.has(item) || !thumb) continue;
        let url = null;
        try {
          const blob = await thumb(item);
          if (blob && !state.done) url = makeUrl(blob);
        } catch (e) { console.warn("[plexus] print thumbnail failed", e); }
        if (state.done) { if (url) view?.URL?.revokeObjectURL?.(url); break; }
        if (url) urls.set(item, url); else failed.add(item);
        paintThumb(item);
      }
    } finally {
      pumping = false;
    }
  };

  const refresh = () => {
    if (state.done) return;
    const values = readValues();
    for (const { f, row } of controls) {
      const show = f.show ? safe(() => f.show(values), true) : true;
      row.hidden = !show;
      row.style.display = show ? "" : "none";
    }
    const out = safe(() => plan?.(values), null) ?? { summary: "", preview: { pages: [], more: 0 } };
    count.textContent = out.summary ?? "";
    error.textContent = out.error ?? "";
    strip.replaceChildren?.();
    const pages = out.preview?.pages ?? [];
    for (const p of pages) {
      const card = mk("div", "plexus-print-page");
      card.setAttribute?.("data-item", String(p.item));
      card.setAttribute?.("data-state", urls.has(p.item) ? "ready" : "pending");
      card.setAttribute?.("title", `Page ${p.number}`);
      card.style.width = p.orient === "l" ? "64px" : "46px";
      card.style.aspectRatio = `${p.w} / ${p.h}`;
      card.append(mk("span", "plexus-print-num", p.number));
      strip.append(card);
      if (urls.has(p.item)) paintThumb(p.item);
      else if (!failed.has(p.item) && !queue.includes(p.item)) queue.push(p.item);
    }
    if (out.preview?.more > 0) strip.append(mk("div", "plexus-print-more", `+ ${out.preview.more} more`));
    strip.hidden = !pages.length;
    if (queue.length) Promise.resolve().then(pump);
  };

  const close = () => {
    if (state.done) return;
    state.done = true;
    for (const [node, type, fn] of listeners.splice(0)) node.removeEventListener?.(type, fn);
    for (const url of urls.values()) {
      try { view?.URL?.revokeObjectURL?.(url); } catch { /* already gone */ }
    }
    urls.clear();
    queue.length = 0;
    try { root.remove?.(); } catch (e) { console.warn("[plexus] print dialog remove failed", e); }
    if (currentDialog === handle) currentDialog = null;
    try { if (returnTo?.isConnected !== false) returnTo?.focus?.(); } catch { /* the canvas went away */ }
    try { onClose(); } catch (e) { console.warn("[plexus] print dialog onClose failed", e); }
  };
  const handle = { close, isOpen: () => !state.done, el: root, refresh };

  const submit = async () => {
    if (state.done || state.busy) return;
    state.busy = true;
    error.textContent = "";
    try {
      await onSubmit(readValues());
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
      if (tagOf(e.target) === "button") return;
      e.preventDefault?.();
      submit();
    } else if (e.key === "Escape") { e.preventDefault?.(); close(); }
  };
  for (const node of [root, ...controls.map((c) => c.input)]) {
    on(node, "keydown", keydown);
    for (const type of ISOLATED) on(node, type, (e) => { e.stopPropagation?.(); if (type === "input" && node !== root) refresh(); });
  }
  for (const { input } of controls) on(input, "change", (e) => { e.stopPropagation?.(); refresh(); });
  on(save, "click", (e) => { e.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e.stopPropagation?.(); close(); });

  try {
    doc.body.append(root);
    refresh();
    controls[0]?.input.focus?.();
  } catch (e) {
    console.warn("[plexus] print dialog failed", e);
    close();
    return null;
  }
  currentDialog = handle;
  return handle;
}
