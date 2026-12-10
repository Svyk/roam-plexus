// The "Capture note…" form: Target page (live search), Kind (Visual or Outline), Relation (with recent chips), Title.
// Same key isolation as the form prompt: typing never reaches Roam or Excalidraw, Escape closes, one form at a time.
// Arrow keys move through the page rows, Enter picks a row and then submits, Alt+1 / Alt+2 pick the kind.
import { uiIconSvg } from "../model/ui-icons.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const KIND_ROWS = Object.freeze([
  Object.freeze({ id: "visual", label: "Visual", title: "A named frame on the page's drawing (Alt+1)" }),
  Object.freeze({ id: "outline", label: "Outline", title: "A block on the page (Alt+2)" }),
]);
const ROW_ICONS = Object.freeze({ day: "calendar", page: "file-text", create: "file-plus" });

let current = null;

const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

// rowsFor(query) -> { items, pending, error }; items are page rows ({ key, name, meta, title, uid, daily, create }).
// onSubmit({ target, kind, relation, title }) may throw or reject to show the message in the form; else the form closes.
// onClose(submitted) runs once. restoreFocus() runs when the form closes without a capture.
export function openCaptureForm({
  doc, zIndex = 1000, last = null, kind = "visual", relation = "", relations = [], title = "",
  rowsFor = () => ({ items: [], pending: false, error: "" }), onSubmit = () => {}, onClose = () => {}, restoreFocus = () => {},
} = {}) {
  if (current) current.close();
  const handle = { done: false, busy: false, listeners: [], submitted: false };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); handle.listeners.push([node, type, fn]); };
  const icon = (name) => {
    const span = mk("span", "plexus-capture-icon");
    span.setAttribute?.("aria-hidden", "true");
    span.innerHTML = uiIconSvg(name, { size: 14 });
    return span;
  };

  const state = { target: last && last.title ? last : null, kind: kind === "outline" ? "outline" : "visual", rows: [], active: 0 };

  const root = mk("div", "plexus-portal plexus-form-prompt plexus-capture");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", "Capture note");
  const heading = mk("div", "plexus-form-title", "Capture note");

  // ---- Target
  const targetRow = mk("div", "plexus-form-row");
  const targetLabel = mk("label", "plexus-form-label", "Target page");
  const target = mk("input", "plexus-form-input plexus-capture-target");
  target.type = "text";
  target.placeholder = "Search pages, or type tomorrow";
  target.value = state.target?.title ?? "";
  target.setAttribute?.("role", "combobox");
  target.setAttribute?.("aria-autocomplete", "list");
  const list = mk("div", "plexus-capture-rows");
  list.setAttribute?.("role", "listbox");
  const status = mk("div", "plexus-form-hint plexus-capture-status", "");
  targetRow.append(targetLabel, target, list, status);

  // ---- Kind
  const kindRow = mk("div", "plexus-form-row");
  const kinds = mk("div", "plexus-capture-kinds");
  kinds.setAttribute?.("role", "radiogroup");
  kinds.setAttribute?.("aria-label", "Kind");
  const kindButtons = KIND_ROWS.map((k) => {
    const b = mk("button", "plexus-capture-kind", k.label);
    b.type = "button";
    b.title = k.title;
    b.setAttribute?.("role", "radio");
    b.setAttribute?.("data-kind", k.id);
    kinds.append(b);
    return { id: k.id, node: b };
  });
  kindRow.append(mk("div", "plexus-form-label", "Kind"), kinds);

  // ---- Relation
  const relRow = mk("div", "plexus-form-row");
  const rel = mk("input", "plexus-form-input plexus-capture-relation");
  rel.type = "text";
  rel.placeholder = "meeting, idea, reading…";
  rel.value = String(relation ?? "");
  const chips = mk("div", "plexus-capture-chips");
  const chipButtons = [];
  for (const r of (Array.isArray(relations) ? relations : []).slice(0, 8)) {
    const c = mk("button", "plexus-capture-chip", r);
    c.type = "button";
    c.title = `Relation: ${r}`;
    chips.append(c);
    chipButtons.push({ value: r, node: c });
  }
  relRow.append(mk("label", "plexus-form-label", "Relation"), rel);
  if (chipButtons.length) relRow.append(chips);

  // ---- Title
  const titleRow = mk("div", "plexus-form-row");
  const titleInput = mk("input", "plexus-form-input plexus-capture-title");
  titleInput.type = "text";
  titleInput.placeholder = "Note";
  titleInput.value = String(title ?? "");
  titleRow.append(mk("label", "plexus-form-label", "Title"), titleInput);

  const error = mk("div", "plexus-form-error", "");
  const save = mk("button", "plexus-toolbar-button", "Capture");
  save.type = "button";
  save.title = "Capture (Enter)";
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  cancel.title = "Cancel (Escape)";
  const actions = mk("div", "plexus-form-actions");
  actions.append(save, cancel);
  root.append(heading, targetRow, kindRow, relRow, titleRow, error, actions);

  // ---- rendering
  const paintKind = () => {
    for (const k of kindButtons) {
      const on_ = k.id === state.kind;
      k.node.className = `plexus-capture-kind${on_ ? " is-active" : ""}`;
      k.node.setAttribute?.("aria-checked", on_ ? "true" : "false");
      k.node.tabIndex = on_ ? 0 : -1;
    }
  };
  const setKind = (id) => { if (id === "visual" || id === "outline") { state.kind = id; paintKind(); } };

  const query = () => String(target.value ?? "");
  const renderRows = () => {
    let got;
    try { got = rowsFor(query()) ?? {}; } catch (e) { got = { items: [], error: String(e?.message || e) }; }
    state.rows = Array.isArray(got.items) ? got.items.slice(0, 8) : [];
    if (state.active >= state.rows.length) state.active = 0;
    const nodes = state.rows.map((item, i) => {
      const b = mk("button", `plexus-capture-row${i === state.active ? " is-active" : ""}${state.target && state.target.key === item.key ? " is-chosen" : ""}`);
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute?.("role", "option");
      b.setAttribute?.("aria-selected", i === state.active ? "true" : "false");
      b.setAttribute?.("data-index", String(i));
      b.append(icon(item.create ? ROW_ICONS.create : item.daily ? ROW_ICONS.day : ROW_ICONS.page), mk("span", "plexus-capture-name", item.name ?? item.title));
      if (item.meta) b.append(mk("span", "plexus-capture-meta", item.meta));
      return b;
    });
    list.replaceChildren ? list.replaceChildren(...nodes) : (list.children = nodes);
    status.textContent = got.error ? String(got.error) : got.pending && !state.rows.length ? "Searching…" : "";
  };

  const choose = (item, { next = true } = {}) => {
    if (!item) return;
    state.target = item;
    target.value = item.title;
    error.textContent = "";
    renderRows();
    if (next) { titleInput.focus?.(); titleInput.select?.(); }
  };

  const close = () => {
    if (handle.done) return;
    handle.done = true;
    for (const [node, type, fn] of handle.listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch (e) { console.warn("[plexus] capture form remove failed", e); }
    if (current === handle) current = null;
    if (!handle.submitted) { try { restoreFocus(); } catch (e) { console.warn("[plexus] capture focus failed", e); } }
    try { onClose(handle.submitted); } catch (e) { console.warn("[plexus] capture onClose failed", e); }
  };
  handle.close = close;

  const values = () => ({ target: state.target, kind: state.kind, relation: String(rel.value ?? ""), title: String(titleInput.value ?? "") });

  const submit = async () => {
    if (handle.done || handle.busy) return;
    if (!state.target || state.target.title !== query()) {
      const typed = query().trim();
      const row = typed ? state.rows[state.active] : null;
      if (!row) {
        error.textContent = typed ? "Pick a page from the list" : "Pick a target page";
        target.focus?.();
        return;
      }
      state.target = row;
      target.value = row.title;
    }
    handle.busy = true;
    error.textContent = "";
    save.textContent = "Capturing…";
    try {
      await onSubmit(values());
      handle.busy = false;
      handle.submitted = true;
      close();
    } catch (e) {
      handle.busy = false;
      save.textContent = "Capture";
      if (!handle.done) error.textContent = String(e?.message || e);
    }
  };

  const move = (step) => {
    if (!state.rows.length) return;
    state.active = (state.active + step + state.rows.length) % state.rows.length;
    renderRows();
  };

  const keydown = (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") { e.preventDefault?.(); close(); return; }
    if (e.altKey && !mod && (e.code === "Digit1" || e.code === "Digit2" || e.key === "1" || e.key === "2")) {
      e.preventDefault?.();
      setKind(e.code === "Digit2" || e.key === "2" ? "outline" : "visual");
      return;
    }
    const t = e.target;
    if (t === target && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault?.(); move(e.key === "ArrowDown" ? 1 : -1); return; }
    if (kindButtons.some((k) => k.node === t) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault?.();
      setKind(state.kind === "visual" ? "outline" : "visual");
      kindButtons.find((k) => k.id === state.kind)?.node.focus?.();
      return;
    }
    if (e.key !== "Enter") return;
    if (mod) { e.preventDefault?.(); submit(); return; }
    const tag = tagOf(t);
    if (tag === "button" || tag === "textarea") return;
    e.preventDefault?.();
    if (t === target && !(state.target && state.target.title === query())) {
      const row = state.rows[state.active];
      if (row) { choose(row); return; }
    }
    submit();
  };

  on(root, "keydown", keydown);
  for (const node of [root, target, rel, titleInput]) {
    for (const type of ISOLATED) on(node, type, (e) => e.stopPropagation?.());
  }
  for (const node of [target, rel, titleInput]) on(node, "keydown", keydown);
  on(target, "input", () => {
    if (state.target && state.target.title !== query()) state.target = null;
    state.active = 0;
    renderRows();
  });
  const rowAt = (node) => {
    for (let n = node; n && n !== list; n = n.parentNode) {
      const at = n.getAttribute?.("data-index");
      if (at != null) return state.rows[Number(at)] ?? null;
    }
    return null;
  };
  // Rows keep the focus in the Target box; one pair of listeners on the list serves every row.
  on(list, "mousedown", (e) => { e.preventDefault?.(); });
  on(list, "click", (e) => {
    e.stopPropagation?.();
    const row = rowAt(e.target);
    if (row) choose(row);
  });
  for (const k of kindButtons) on(k.node, "click", (e) => { e.stopPropagation?.(); setKind(k.id); });
  for (const c of chipButtons) on(c.node, "click", (e) => { e.stopPropagation?.(); rel.value = c.value; titleInput.focus?.(); });
  on(save, "click", (e) => { e.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e.stopPropagation?.(); close(); });

  paintKind();
  renderRows();
  try {
    doc.body.append(root);
    const first = state.target ? titleInput : target;
    first.focus?.();
    first.select?.();
  } catch (e) {
    console.warn("[plexus] capture form failed", e);
    close();
    return null;
  }
  current = handle;
  return {
    el: root,
    close,
    isOpen: () => !handle.done,
    refresh: () => { if (!handle.done) renderRows(); },
    values,
    setKind,
  };
}
