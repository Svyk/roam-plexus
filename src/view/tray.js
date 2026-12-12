// Breadcrumb, unplaced tray, and comment thread. Display only. The actions own every write.

const MIN_Z = 100003;

function stop(e) {
  e.preventDefault?.();
  e.stopPropagation?.();
}

function mountRoot(doc, className, zIndex) {
  const root = doc.createElement("div");
  root.className = className;
  root.style.zIndex = String(Math.max(zIndex || 0, MIN_Z));
  root.addEventListener?.("pointerdown", stop);
  root.addEventListener?.("mousedown", stop);
  return root;
}

const SEP = "\u203a";

function icon(doc, name) {
  const el = doc.createElement("span");
  el.className = `bp3-icon bp3-icon-${name} plexus-crumb-icon`;
  el.setAttribute?.("aria-hidden", "true");
  return el;
}

function iconButton(doc, name, label, onClick) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "plexus-crumb-btn";
  btn.title = label;
  btn.setAttribute?.("aria-label", label);
  btn.append(icon(doc, name));
  btn.addEventListener?.("click", (event) => { stop(event); onClick?.(); });
  return btn;
}

function setDisabled(btn, off) {
  btn.disabled = !!off;
  if (off) btn.setAttribute?.("disabled", "true"); else btn.removeAttribute?.("disabled");
}

// The full-screen bar: Back and Forward, the page and parent block, the nested drawings, the current name (click to
// rename) and a chevron that opens a drawing switcher. `nav` is { canBack, canForward, onBack, onForward, onRename,
// switcherRows(query), onSwitch(row) }. Without `nav` it is the plain flat crumb.
export function mountBreadcrumb({ doc, container, rows = [], onOpen, nav } = {}) {
  if (!doc?.createElement || !rows.length) return { close() {} };
  const root = mountRoot(doc, nav ? "plexus-portal plexus-crumbs plexus-crumbs-nav" : "plexus-portal plexus-crumbs", 0);
  const call = (fn, ...args) => { try { return fn?.(...args); } catch (error) { console.warn("[plexus] breadcrumb failed", error); return undefined; } };
  const open = (row, event) => call(onOpen, row, { sidebar: !!event?.shiftKey && !(event?.metaKey || event?.ctrlKey) });
  const parts = {};
  if (nav) {
    parts.back = iconButton(doc, "arrow-left", "Back", () => call(nav.onBack));
    parts.forward = iconButton(doc, "arrow-right", "Forward", () => call(nav.onForward));
    root.append(parts.back, parts.forward);
  }
  let editing = null;
  let panel = null;
  const closePanel = () => { if (panel) { panel.remove?.(); panel = null; } };
  rows.forEach((row, index) => {
    if (index) {
      const sep = doc.createElement("span");
      sep.className = "plexus-crumb-sep";
      sep.textContent = nav ? SEP : "/";
      root.append(sep);
    }
    const last = index === rows.length - 1;
    const editable = !!nav && last && row.drawing;
    const el = doc.createElement(last && !editable ? "span" : "button");
    el.className = last ? "plexus-crumb plexus-crumb-current" : "plexus-crumb";
    if (nav && row.daily) el.append(icon(doc, "calendar"));
    const text = doc.createElement("span");
    text.className = "plexus-crumb-label";
    text.textContent = row.label;
    el.append(text);
    if (editable && row.unnamed) { parts.pencil = icon(doc, "edit"); el.append(parts.pencil); }
    if (!last) {
      el.type = "button";
      el.addEventListener?.("click", (event) => { stop(event); open(row, event); });
    } else if (editable) {
      el.type = "button";
      el.title = "Rename drawing";
      parts.current = el;
      parts.label = text;
      parts.row = row;
    }
    root.append(el);
  });
  if (parts.current) {
    const input = doc.createElement("input");
    input.className = "plexus-crumb-input";
    input.type = "text";
    input.setAttribute?.("aria-label", "Drawing name");
    input.style.display = "none";
    parts.input = input;
    const finish = () => {
      editing = null;
      input.style.display = "none";
      parts.current.style.display = "";
    };
    const commit = async () => {
      if (editing !== "on") return;
      const next = String(input.value ?? "").trim();
      if (!next) { input.className = "plexus-crumb-input plexus-crumb-input-bad"; return; }
      editing = "saving";
      if (next === parts.label.textContent && !parts.row.unnamed) return finish();
      const done = await call(nav.onRename, next);
      if (done !== null && done !== false && done !== undefined) {
        parts.label.textContent = next;
        parts.row.unnamed = false;
        parts.pencil?.remove?.();
      }
      finish();
    };
    input.addEventListener?.("keydown", (event) => {
      event.stopPropagation?.();
      if (event.key === "Enter") { event.preventDefault?.(); commit(); }
      else if (event.key === "Escape") { event.preventDefault?.(); finish(); }
    });
    input.addEventListener?.("blur", () => { if (editing === "on") finish(); });
    parts.current.addEventListener?.("click", (event) => {
      stop(event);
      closePanel();
      if (editing) return;
      editing = "on";
      input.className = "plexus-crumb-input";
      input.value = parts.row.unnamed ? "" : parts.label.textContent;
      parts.current.style.display = "none";
      input.style.display = "";
      input.focus?.();
      input.select?.();
    });
    root.append(input);
    parts.chevron = iconButton(doc, "chevron-down", "Switch drawing", () => {
      if (panel) return closePanel();
      openPanel();
    });
    root.append(parts.chevron);
  }
  function openPanel() {
    panel = doc.createElement("div");
    panel.className = "plexus-crumb-switcher";
    const search = doc.createElement("input");
    search.className = "plexus-crumb-search";
    search.type = "text";
    search.setAttribute?.("placeholder", "Find a drawing");
    search.setAttribute?.("aria-label", "Find a drawing");
    const list = doc.createElement("div");
    list.className = "plexus-crumb-list";
    let shown = [];
    let at = 0;
    const pick = (row) => { closePanel(); call(nav.onSwitch, row); };
    const paint = () => {
      list.replaceChildren?.();
      if (!list.replaceChildren) list.children = [];
      shown = call(nav.switcherRows, search.value || "") || [];
      if (at >= shown.length) at = Math.max(0, shown.length - 1);
      if (!shown.length) {
        const none = doc.createElement("div");
        none.className = "plexus-crumb-none";
        none.textContent = "No other drawings";
        list.append(none);
      }
      shown.forEach((row, i) => {
        const item = doc.createElement("button");
        item.type = "button";
        item.className = i === at ? "plexus-crumb-item plexus-crumb-item-on" : "plexus-crumb-item";
        item.textContent = row.label;
        item.addEventListener?.("click", (event) => { stop(event); pick(row); });
        list.append(item);
      });
    };
    search.addEventListener?.("input", () => { at = 0; paint(); });
    search.addEventListener?.("keydown", (event) => {
      event.stopPropagation?.();
      if (event.key === "Escape") { event.preventDefault?.(); closePanel(); }
      else if (event.key === "Enter") { event.preventDefault?.(); if (shown[at]) pick(shown[at]); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault?.();
        at = shown.length ? (at + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length : 0;
        paint();
      }
    });
    panel.append(search, list);
    root.append(panel);
    paint();
    search.focus?.();
  }
  const refresh = () => {
    if (!nav) return;
    setDisabled(parts.back, !call(nav.canBack));
    setDisabled(parts.forward, !call(nav.canForward));
  };
  refresh();
  try { (container || doc.body)?.append?.(root); }
  catch (error) { console.warn("[plexus] breadcrumb failed", error); }
  return { root, refresh, close() { try { root.remove?.(); } catch { /* already gone */ } } };
}

export function openTray({ doc, rows = [], onPick, zIndex = 0 } = {}) {
  if (!doc?.createElement) return { close() {} };
  const root = mountRoot(doc, "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-picker plexus-tray", zIndex);
  const title = doc.createElement("div");
  title.className = "plexus-picker-header";
  title.textContent = "Unplaced";
  const list = doc.createElement("div");
  list.className = "rm-autocomplete__results-scroll";
  for (const row of rows) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "plexus-tray-row";
    button.textContent = row.label;
    button.setAttribute?.("data-uid", row.uid);
    button.addEventListener?.("click", (event) => {
      stop(event);
      try { onPick?.(row.uid); } catch (error) { console.warn("[plexus] inbox place failed", error); }
    });
    list.append(button);
  }
  root.append(title, list);
  try { doc.body?.append?.(root); }
  catch (error) { console.warn("[plexus] inbox failed", error); }
  return { root, close() { try { root.remove?.(); } catch { /* already gone */ } } };
}

export function openThread({ doc, thread, onReply, zIndex = 0 } = {}) {
  if (!doc?.createElement || !thread) return { close() {} };
  let dead = false;
  const root = mountRoot(doc, "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-picker plexus-thread", zIndex);
  const title = doc.createElement("div");
  title.className = "plexus-picker-header";
  title.textContent = "Comment";
  const list = doc.createElement("div");
  list.className = "rm-autocomplete__results-scroll";
  const paint = (current) => {
    if (typeof list.replaceChildren === "function") list.replaceChildren();
    else list.children = [];
    const head = doc.createElement("div");
    head.className = "plexus-thread-head";
    head.textContent = current?.text || "";
    list.append(head);
    for (const reply of current?.replies || []) {
      const line = doc.createElement("div");
      line.className = "plexus-thread-reply";
      line.textContent = reply.text;
      list.append(line);
    }
  };
  paint(thread);
  const input = doc.createElement("input");
  input.type = "text";
  input.className = "plexus-name-input";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "plexus-toolbar-button";
  button.textContent = "Reply";
  const send = () => {
    const text = String(input.value ?? "").trim();
    if (!text || dead) return;
    Promise.resolve(onReply?.(text)).then((next) => {
      input.value = "";
      if (next && Array.isArray(next.replies)) paint(next);
    }).catch((error) => {
      console.warn("[plexus] comment reply failed", error);
    });
  };
  button.addEventListener?.("click", (event) => { stop(event); send(); });
  input.addEventListener?.("keydown", (event) => {
    event.stopPropagation?.();
    if (event.key === "Enter") { event.preventDefault?.(); send(); }
  });
  root.append(title, list, input, button);
  try { doc.body?.append?.(root); }
  catch (error) { console.warn("[plexus] comment thread failed", error); }
  return {
    root,
    close() {
      dead = true;
      try { root.remove?.(); } catch { /* already gone */ }
    },
  };
}
