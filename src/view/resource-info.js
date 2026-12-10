// A small popover for the "Resource information" entry of a tile: the rows of resourceInfo(), a page link per row
// that has one, and the actions Open and Copy reference. Keys never leave it, Escape and a click outside close it,
// and only one is open at a time. The caller returns focus to the tile in onClose.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const WIDTH = 288;
const GAP = 4;
const EDGE = 8;

let current = null;

// openResourceInfo({ doc, anchor, info, zIndex, onOpenPage(link, { sidebar }), onOpen({ sidebar }), onCopy(text), onClose })
// info is the result of resourceInfo(). Returns { el, close, isOpen } or null when the page cannot show it.
export function openResourceInfo({ doc, anchor = null, info, zIndex = 100005, onOpenPage = () => {}, onOpen = () => {}, onCopy = () => {}, onClose = () => {} } = {}) {
  if (!doc?.createElement || !doc.body || !info) return null;
  if (current) current.close();
  const listeners = [];
  let done = false;
  let handle = null;
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push(() => node.removeEventListener?.(type, fn, opts)); };

  const root = mk("div", "plexus-portal plexus-ri");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", `Resource information: ${info.title}`);
  root.setAttribute?.("tabindex", "-1");
  root.append(mk("div", "plexus-ri-title", info.title));
  const list = mk("div", "plexus-ri-rows");
  for (const row of info.rows) {
    const line = mk("div", "plexus-ri-row");
    line.append(mk("span", "plexus-ri-label", row.label));
    if (row.link?.title) {
      const link = mk("button", "plexus-ri-link", row.value);
      link.type = "button";
      link.title = "Open the page. Shift opens it in the sidebar.";
      on(link, "click", (e) => { e.stopPropagation?.(); e.preventDefault?.(); try { onOpenPage(row.link, { sidebar: !!e.shiftKey }); } catch (error) { console.warn("[plexus] resource info link failed", error); } });
      line.append(link);
    } else line.append(mk("span", "plexus-ri-value", row.value));
    list.append(line);
  }
  root.append(list);

  const actions = mk("div", "plexus-ri-actions");
  const buttons = [];
  if (info.open) {
    const open = mk("button", "plexus-ri-act", "Open");
    open.type = "button";
    open.title = "Open. Shift opens it in the sidebar.";
    on(open, "click", (e) => { e.stopPropagation?.(); try { onOpen({ sidebar: !!e.shiftKey }); } catch (error) { console.warn("[plexus] resource info open failed", error); } close(); });
    buttons.push(open);
  }
  if (info.reference) {
    const copy = mk("button", "plexus-ri-act", "Copy reference");
    copy.type = "button";
    copy.title = `Copy ${info.reference}`;
    on(copy, "click", (e) => { e.stopPropagation?.(); try { onCopy(info.reference); } catch (error) { console.warn("[plexus] resource info copy failed", error); } });
    buttons.push(copy);
  }
  if (buttons.length) { actions.append(...buttons); root.append(actions); }

  function close() {
    if (done) return;
    done = true;
    for (const off of listeners.splice(0)) { try { off(); } catch { /* already gone */ } }
    try { root.remove(); } catch { /* detached */ }
    if (current === handle) current = null;
    try { onClose(); } catch (error) { console.warn("[plexus] resource info close failed", error); }
  }

  on(root, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault?.(); close(); }
  });
  for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation?.());
  on(doc, "pointerdown", (e) => {
    let n = e.target;
    while (n) { if (n === root || n === anchor) return; n = n.parentNode; }
    close();
  }, true);

  try {
    const view = doc.defaultView;
    const rect = anchor?.getBoundingClientRect?.();
    const vw = Number(view?.innerWidth) || 1200;
    const vh = Number(view?.innerHeight) || 800;
    const left = Number.isFinite(rect?.left) ? Math.max(EDGE, Math.min(rect.left, vw - WIDTH - EDGE)) : EDGE;
    const below = Number.isFinite(rect?.bottom) ? rect.bottom + GAP : EDGE;
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(Math.min(below, Math.max(EDGE, vh - 160)))}px`;
    doc.body.append(root);
    (buttons[0] ?? root).focus?.();
  } catch (error) {
    console.warn("[plexus] resource info failed", error);
    close();
    return null;
  }
  handle = { el: root, close, isOpen: () => !done };
  current = handle;
  return handle;
}

export const closeResourceInfo = () => { current?.close(); };
