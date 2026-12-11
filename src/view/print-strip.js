// The page builder strip of "Printable layout…": a bar docked at the bottom of the screen while pages are being built.
// Add page right or below, Rotate page, Remove page, Cover content, how to number the pages, whether empty pages print,
// a live page count and Print. Everything it does goes through the callbacks; it holds no drawing state of its own.
// Keys stay inside it, Escape closes it and gives the canvas its focus back.
import { uiIconSvg } from "../model/ui-icons.js";

const ISOLATED = ["keydown", "keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
let current = null;

const NUMBERING_OPTIONS = [["none", "No page numbers"], ["number", "Number 1, 2, 3"], ["name", "By frame name"]];

// openPrintStrip({ doc, papers, state, onAdd, onRotate, onRemove, onCover, onNumbering, onEmpty, onPaper, onPrint, onClose, focusCanvas, zIndex })
// state: { count, hasPages, selected, numbering, printEmpty, paper, busy }. papers: [{ value, label }].
// Returns { el, close, isOpen, refresh(state), focus() } or null when the document cannot hold it.
export function openPrintStrip({
  doc, papers = [], state = {}, onAdd, onRotate, onRemove, onCover, onNumbering, onEmpty, onPaper, onPrint, onClose = () => {}, focusCanvas = null, zIndex = 100003,
} = {}) {
  if (!doc?.createElement || !doc.body) return null;
  current?.close();
  const listeners = [];
  let done = false;
  let view = { count: "No pages yet", hasPages: false, selected: 0, numbering: "none", printEmpty: false, paper: papers[0]?.value ?? "a4", busy: false, ...state };

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push([node, type, fn, opts]); };
  const call = (fn, ...args) => {
    try { return fn?.(...args); } catch (error) { console.warn("[plexus] page builder failed", error); return undefined; }
  };

  const root = mk("div", "plexus-portal plexus-pstrip");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "toolbar");
  root.setAttribute?.("aria-label", "Page builder");
  const button = (cls, label, title, icon) => {
    const b = mk("button", `plexus-pstrip-btn ${cls}`);
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    const svg = icon ? uiIconSvg(icon, { size: 14, strokeWidth: 1.75 }) : "";
    if (svg) {
      const span = mk("span", "plexus-pstrip-icon");
      span.innerHTML = svg;
      span.setAttribute?.("aria-hidden", "true");
      b.append(span);
    }
    b.append(mk("span", "plexus-pstrip-text", label));
    return b;
  };
  const group = (...nodes) => { const g = mk("div", "plexus-pstrip-group"); g.append(...nodes); return g; };
  const right = button("plexus-pstrip-right", "Add page right", "Add a page to the right of the last or selected page", "panel-right");
  const below = button("plexus-pstrip-below", "Add page below", "Add a page below the last or selected page", "panel-bottom");
  const rotate = button("plexus-pstrip-rotate", "Rotate page", "Turn the selected pages between portrait and landscape", "rotate-cw");
  const remove = button("plexus-pstrip-remove", "Remove page", "Remove the selected pages. What is on them stays in the drawing", "trash");
  const cover = button("plexus-pstrip-cover", "Cover content…", "Add pages over the selection or the whole drawing", "scan");
  const paper = mk("select", "plexus-pstrip-paper");
  paper.setAttribute("aria-label", "Paper for new pages");
  paper.title = "Paper for new pages";
  for (const p of papers) { const o = mk("option", null, p.label); o.value = p.value; paper.append(o); }
  const numbering = mk("select", "plexus-pstrip-numbering");
  numbering.setAttribute("aria-label", "Number pages");
  numbering.title = "Number pages, by position or by frame name";
  for (const [value, label] of NUMBERING_OPTIONS) { const o = mk("option", null, label); o.value = value; numbering.append(o); }
  const emptyLabel = mk("label", "plexus-pstrip-empty");
  const emptyBox = mk("input", "plexus-pstrip-empty-box");
  emptyBox.type = "checkbox";
  emptyBox.setAttribute("aria-label", "Print empty pages");
  emptyLabel.title = "Print pages that hold nothing";
  emptyLabel.append(emptyBox, mk("span", null, "Print empty pages"));
  const count = mk("div", "plexus-pstrip-count");
  count.setAttribute("role", "status");
  const print = button("plexus-pstrip-print", "Print", "Print the pages as one PDF, each at its own size", "printer");
  const finish = button("plexus-pstrip-done", "Done", "Close the page builder (Esc)");
  root.append(group(right, below), group(rotate, remove, cover), group(paper, numbering, emptyLabel), count, group(print, finish));

  const paint = () => {
    count.textContent = view.count;
    paper.value = view.paper;
    numbering.value = view.numbering;
    emptyBox.checked = !!view.printEmpty;
    rotate.disabled = !view.selected;
    remove.disabled = !view.selected;
    print.disabled = !view.hasPages || !!view.busy;
    print.setAttribute?.("aria-busy", view.busy ? "true" : "false");
  };

  const close = () => {
    if (done) return;
    done = true;
    for (const [node, type, fn, opts] of listeners.splice(0)) node.removeEventListener?.(type, fn, opts);
    try { root.remove?.(); } catch (error) { console.warn("[plexus] page builder remove failed", error); }
    if (current === handle) current = null;
    call(onClose);
    if (typeof focusCanvas === "function") call(focusCanvas);
  };

  on(right, "click", (e) => { e.stopPropagation?.(); call(onAdd, "right"); });
  on(below, "click", (e) => { e.stopPropagation?.(); call(onAdd, "below"); });
  on(rotate, "click", (e) => { e.stopPropagation?.(); call(onRotate); });
  on(remove, "click", (e) => { e.stopPropagation?.(); call(onRemove); });
  on(cover, "click", (e) => { e.stopPropagation?.(); call(onCover); });
  on(paper, "change", () => { view = { ...view, paper: paper.value }; call(onPaper, paper.value); });
  on(numbering, "change", () => { view = { ...view, numbering: numbering.value }; call(onNumbering, numbering.value); });
  on(emptyBox, "change", () => { view = { ...view, printEmpty: !!emptyBox.checked }; call(onEmpty, !!emptyBox.checked); });
  on(print, "click", (e) => { e.stopPropagation?.(); if (!print.disabled) call(onPrint); });
  on(finish, "click", (e) => { e.stopPropagation?.(); close(); });
  // Nothing typed here reaches Roam or Excalidraw. Escape closes; Tab moves between the controls.
  on(root, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault?.(); close(); }
  });
  for (const type of ISOLATED.slice(1)) on(root, type, (e) => e.stopPropagation?.());

  const handle = {
    el: root,
    close,
    isOpen: () => !done,
    refresh(next) { if (done) return; view = { ...view, ...(next ?? {}) }; paint(); },
    focus() { if (!done) right.focus?.(); },
  };
  try {
    doc.body.append(root);
    paint();
  } catch (error) {
    console.warn("[plexus] page builder failed", error);
    close();
    return null;
  }
  current = handle;
  return handle;
}
