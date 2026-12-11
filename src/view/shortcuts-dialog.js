import {
  SCOPES,
  SCOPE_LABELS,
  applyKeyOverride,
  buildKeymapEntries,
  filterKeymapEntries,
  findConflicts,
  parseCustomKeys,
  resetAllOverrides,
  resetKeyOverride,
  serializeCustomKeys,
  specFromEvent,
} from "../model/keymap.js";
import { formatHotkey } from "../settings.js";

const STOP_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut", "mousedown", "pointerdown", "wheel", "click"];
const openDialogs = new WeakMap();

// Modal dialog for viewing and customizing every Plexus keyboard shortcut across Palette, Canvas and Mind map scopes.
export function openShortcutsDialog({
  doc,
  commands = [],
  getOverrides = () => ({}),
  onSave = () => {},
  onClose = () => {},
  zIndex = 100004,
  dark = false,
  mac,
} = {}) {
  if (!doc?.createElement || !doc.body) return null;
  const existing = openDialogs.get(doc);
  if (existing) {
    try { existing.focus(); } catch (error) { console.warn("[plexus] shortcuts dialog focus failed", error); }
    return existing.handle;
  }

  const isMac = mac ?? /mac|iphone|ipad/i.test(String(doc?.defaultView?.navigator?.platform ?? ""));
  const fmt = (spec) => (spec ? formatHotkey(spec, { mac: isMac }) : "");

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };

  let overrides = { ...parseCustomKeys(typeof getOverrides === "function" ? getOverrides() : getOverrides) };
  let recordingId = null;
  let conflict = null; // { id, spec, scope, plexus, host }
  let closed = false;

  const d = el("dialog", `plexus-portal plexus-shortcuts${dark ? " plexus-shortcuts--dark" : ""}`);
  d.setAttribute?.("role", "dialog");
  d.setAttribute?.("aria-label", "Keyboard shortcuts");

  const stop = (e) => e?.stopPropagation?.();
  for (const type of STOP_EVENTS) d.addEventListener(type, stop);

  const head = el("div", "plexus-sc-header");
  head.append(el("div", "plexus-sc-title", "Keyboard shortcuts"));
  const search = el("input", "plexus-sc-search");
  search.type = "search";
  search.placeholder = "Search shortcuts and commands";
  search.setAttribute?.("aria-label", "Search shortcuts and commands");
  head.append(search);
  d.append(head);

  const list = el("div", "plexus-sc-body");
  d.append(list);

  const footer = el("div", "plexus-sc-footer");
  const resetAllBtn = el("button", "plexus-toolbar-button plexus-sc-reset-all", "Reset all");
  resetAllBtn.type = "button";
  resetAllBtn.setAttribute?.("data-action", "reset-all");
  const closeBtn = el("button", "plexus-toolbar-button plexus-sc-close", "Close");
  closeBtn.type = "button";
  closeBtn.setAttribute?.("data-action", "close");
  footer.append(resetAllBtn, closeBtn);
  d.append(footer);

  const currentEntries = () => buildKeymapEntries(typeof commands === "function" ? commands() : commands, overrides);

  const persist = (next) => {
    overrides = { ...parseCustomKeys(next) };
    const serialized = serializeCustomKeys(overrides);
    try {
      const out = onSave(overrides, serialized);
      if (out && typeof out.catch === "function") out.catch((error) => console.warn("[plexus] shortcuts save failed", error));
    } catch (error) {
      console.warn("[plexus] shortcuts save failed", error);
    }
    render();
  };

  const applySpec = (id, spec, { removeConflicts = false } = {}) => {
    const entries = currentEntries();
    const next = applyKeyOverride(overrides, id, spec, { entries, removeConflicts });
    recordingId = null;
    conflict = null;
    persist(next);
  };

  const tryRecordSpec = (id, scope, spec) => {
    const entries = currentEntries();
    const found = findConflicts({ id, spec, scope, entries });
    if (found.plexus.length || found.host) {
      recordingId = null;
      conflict = { id, spec, scope, plexus: found.plexus, host: found.host };
      render();
      return;
    }
    applySpec(id, spec);
  };

  const onRecordKey = (e) => {
    if (!recordingId || closed) return;
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    e.stopImmediatePropagation?.();

    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    if (plain && (e.key === "Escape" || e.code === "Escape")) {
      recordingId = null;
      render();
      return;
    }
    if (plain && (e.key === "Backspace" || e.code === "Backspace")) {
      applySpec(recordingId, "");
      return;
    }
    const spec = specFromEvent(e, { mac: isMac });
    if (!spec) return; // bare modifier: keep waiting
    const entry = currentEntries().find((x) => x.id === recordingId);
    if (!entry) {
      recordingId = null;
      render();
      return;
    }
    tryRecordSpec(entry.id, entry.scope, spec);
  };
  d.addEventListener("keydown", onRecordKey, true);

  const sortScopeEntries = (rows) => [
    ...rows.filter((r) => r.defaultSpec || r.spec),
    ...rows.filter((r) => !r.defaultSpec && !r.spec),
  ];

  function renderConflictBox(entry) {
    if (!conflict || conflict.id !== entry.id) return null;
    const box = el("div", "plexus-sc-conflict");
    box.setAttribute?.("role", "alert");
    const keyText = fmt(conflict.spec);
    const parts = [];
    if (conflict.plexus.length) {
      const names = conflict.plexus.map((c) => c.label).join(", ");
      parts.push(`${keyText} is already used by ${names}.`);
    }
    if (conflict.host) {
      parts.push(`${keyText} is used by ${conflict.host.label}.`);
    }
    box.append(el("div", "plexus-sc-conflict-msg", parts.join(" ")));
    const btns = el("div", "plexus-sc-conflict-actions");
    const useLabel = conflict.plexus.length
      ? `Use anyway (removes it from ${conflict.plexus.map((c) => c.label).join(", ")})`
      : "Use anyway";
    const useBtn = el("button", "plexus-sc-btn plexus-sc-btn--warn", useLabel);
    useBtn.type = "button";
    useBtn.setAttribute?.("data-action", "use-anyway");
    useBtn.addEventListener("click", (e) => {
      e.stopPropagation?.();
      applySpec(conflict.id, conflict.spec, { removeConflicts: true });
    });
    const cancelBtn = el("button", "plexus-sc-btn", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.setAttribute?.("data-action", "cancel-conflict");
    cancelBtn.addEventListener("click", (e) => {
      e.stopPropagation?.();
      conflict = null;
      render();
    });
    btns.append(useBtn, cancelBtn);
    box.append(btns);
    return box;
  }

  function renderRow(entry) {
    const isRec = recordingId === entry.id;
    const row = el("div", `plexus-sc-row${isRec ? " plexus-sc-row--recording" : ""}${entry.customized ? " plexus-sc-row--changed" : ""}`);
    row.setAttribute?.("data-key-id", entry.id);
    row.setAttribute?.("data-scope", entry.scope);

    const top = el("div", "plexus-sc-row-main");
    const info = el("div", "plexus-sc-info");
    const titleLine = el("div", "plexus-sc-name-line");
    if (entry.customized) {
      const dot = el("span", "plexus-sc-dot");
      dot.setAttribute?.("aria-hidden", "true");
      titleLine.append(dot);
    }
    titleLine.append(el("span", "plexus-sc-name", entry.label));
    if (entry.group) titleLine.append(el("span", "plexus-sc-group", entry.group));
    info.append(titleLine);

    const defText = entry.defaultSpec ? `Default: ${fmt(entry.defaultSpec)}` : "Default: None";
    info.append(el("div", "plexus-sc-default", defText));

    const controls = el("div", "plexus-sc-controls");
    if (isRec) {
      const prompt = el("span", "plexus-sc-recording", "Press keys\u2026 (Esc cancels, Backspace clears)");
      prompt.setAttribute?.("tabindex", "-1");
      controls.append(prompt);
    } else {
      const keyLabel = entry.spec ? fmt(entry.spec) : (entry.defaultSpec ? "Off" : "None");
      const kbd = el("kbd", `plexus-sc-kbd${!entry.spec ? " plexus-sc-kbd--empty" : ""}`, keyLabel);
      controls.append(kbd);
    }

    const changeBtn = el("button", "plexus-sc-btn", isRec ? "Cancel" : "Change");
    changeBtn.type = "button";
    changeBtn.setAttribute?.("data-action", "change");
    changeBtn.addEventListener("click", (e) => {
      e.stopPropagation?.();
      conflict = null;
      recordingId = isRec ? null : entry.id;
      render();
      // The clicked button was replaced, so focus fell to the page; keep it inside the dialog so its key listener hears the keys.
      try { (d.querySelector?.(".plexus-sc-recording") ?? d).focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
    });

    const offBtn = el("button", "plexus-sc-btn", "Turn off");
    offBtn.type = "button";
    offBtn.setAttribute?.("data-action", "disable");
    offBtn.disabled = !entry.spec;
    offBtn.addEventListener("click", (e) => {
      e.stopPropagation?.();
      applySpec(entry.id, "");
    });

    const resetBtn = el("button", "plexus-sc-btn", "Reset");
    resetBtn.type = "button";
    resetBtn.setAttribute?.("data-action", "reset");
    resetBtn.disabled = !entry.customized;
    resetBtn.addEventListener("click", (e) => {
      e.stopPropagation?.();
      recordingId = null;
      conflict = null;
      persist(resetKeyOverride(overrides, entry.id));
    });

    controls.append(changeBtn, offBtn, resetBtn);
    top.append(info, controls);
    row.append(top);

    const conflictBox = renderConflictBox(entry);
    if (conflictBox) row.append(conflictBox);
    return row;
  }

  function render() {
    for (const child of [...(list.children ?? [])]) child.remove?.();
    const all = currentEntries();
    const filtered = filterKeymapEntries(all, search.value, { mac: isMac });
    let shown = 0;

    for (const scope of SCOPES) {
      const rows = sortScopeEntries(filtered.filter((e) => e.scope === scope));
      if (!rows.length) continue;
      shown += rows.length;
      const sec = el("div", "plexus-sc-section");
      sec.setAttribute?.("data-scope", scope);
      sec.append(el("div", "plexus-sc-sechead", SCOPE_LABELS[scope] ?? scope));
      for (const entry of rows) sec.append(renderRow(entry));
      list.append(sec);
    }

    if (!shown) list.append(el("div", "plexus-sc-empty", "No shortcuts match"));
    resetAllBtn.disabled = Object.keys(overrides).length === 0;
  }

  const onSearch = () => {
    recordingId = null;
    conflict = null;
    render();
  };
  search.addEventListener("input", onSearch);

  const onResetAll = (e) => {
    e.stopPropagation?.();
    recordingId = null;
    conflict = null;
    persist(resetAllOverrides());
  };
  resetAllBtn.addEventListener("click", onResetAll);

  const close = () => {
    if (closed) return;
    closed = true;
    recordingId = null;
    conflict = null;
    openDialogs.delete(doc);
    for (const type of STOP_EVENTS) d.removeEventListener?.(type, stop);
    d.removeEventListener?.("keydown", onRecordKey, true);
    search.removeEventListener?.("input", onSearch);
    resetAllBtn.removeEventListener?.("click", onResetAll);
    closeBtn.removeEventListener?.("click", close);
    d.removeEventListener?.("cancel", onCancel);
    d.removeEventListener?.("close", close);
    try { if (typeof d.close === "function") d.close(); } catch (error) { console.warn("[plexus] shortcuts close failed", error); }
    d.remove?.();
    try { onClose(); } catch (error) { console.warn("[plexus] shortcuts onClose failed", error); }
  };

  const onCancel = (e) => {
    if (recordingId) {
      e?.preventDefault?.();
      recordingId = null;
      render();
      return;
    }
    close();
  };

  closeBtn.addEventListener("click", close);
  d.addEventListener("cancel", onCancel);
  d.addEventListener("close", close);

  render();
  doc.body.append(d);
  if (typeof d.showModal === "function") d.showModal();
  else {
    d.setAttribute?.("open", "");
    if (d.style) d.style.zIndex = String(zIndex);
  }

  const focusSearch = () => { try { search.focus?.(); } catch (error) { console.warn("[plexus] shortcuts focus failed", error); } };
  focusSearch();
  const handle = { close, refresh: render };
  openDialogs.set(doc, { handle, focus: focusSearch });
  return handle;
}
