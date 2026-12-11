// Find on canvas for a drawing whose shapes carry hidden tags or notes: one small box that searches the text, the tags
// and the notes together. A tag or note match shows a "tag" or "note" badge. Arrow keys move through the results, Enter
// or a click selects the shape and brings it into view, Escape closes and gives the canvas its keys back. Typing never
// reaches Roam or Excalidraw. One box at a time; nothing survives close.
import { findMatches } from "../model/tag-tools.js";
import { boundsOf, fitView } from "../model/select-tools.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
export const RESULT_CAP = 60;

let current = null;

// Where to put the view so `el` sits in the middle of the canvas, at the current zoom unless the shape is bigger.
export function revealPatch(state, el) {
  const bounds = boundsOf([el]);
  const zoom = Number(typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;
  const fit = fitView(bounds, { width: state?.width, height: state?.height }, 80, zoom);
  return fit ? { zoom: { value: fit.zoom }, scrollX: fit.scrollX, scrollY: fit.scrollY } : null;
}

// openTagFind({ doc, elements() -> scene, select(id), reveal(id), zIndex, onClose })
// -> { close, isOpen, setQuery }.
export function openTagFind({ doc, elements, select, reveal, zIndex = 100003, onClose = () => {}, query = "" } = {}) {
  if (!doc?.createElement || !doc.body) return null;
  current?.close();
  const listeners = [];
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push([node, type, fn, opts]); };

  const root = mk("div", "plexus-portal plexus-tagfind");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", "Find on canvas");
  const input = mk("input", "plexus-tagfind-input");
  input.type = "search";
  input.placeholder = "Find text, tags and notes";
  input.setAttribute?.("aria-label", "Find on canvas");
  input.setAttribute?.("autocomplete", "off");
  const status = mk("div", "plexus-tagfind-status", "");
  status.setAttribute?.("aria-live", "polite");
  const list = mk("div", "plexus-tagfind-list");
  list.setAttribute?.("role", "listbox");
  root.append(input, status, list);
  doc.body.append(root);

  let rows = [];
  let active = -1;
  let done = false;
  let tagged = false;

  const label = (kind) => (kind === "tag" ? "tag" : kind === "note" ? "note" : "");
  const draw = () => {
    const q = String(input.value ?? "").trim();
    const all = q ? findMatches(elements(), q, { limit: RESULT_CAP + 1 }) : [];
    const more = all.length > RESULT_CAP;
    rows = all.slice(0, RESULT_CAP);
    if (active >= rows.length) active = rows.length - 1;
    if (active < 0 && rows.length) active = 0;
    const nodes = rows.map((r, i) => {
      const row = mk("div", `plexus-tagfind-row${i === active ? " is-active" : ""}`);
      row.setAttribute?.("role", "option");
      row.setAttribute?.("aria-selected", i === active ? "true" : "false");
      row.setAttribute?.("data-id", r.id);
      row.append(mk("span", "plexus-tagfind-snippet", r.snippet || "(shape)"));
      for (const kind of r.kinds) {
        const word = label(kind);
        if (word) row.append(mk("span", `plexus-tagfind-badge is-${kind}`, word));
      }
      return row;
    });
    list.replaceChildren(...nodes);
    status.textContent = !q ? "" : rows.length ? `${more ? `${RESULT_CAP}+` : rows.length} found` : "No match";
    tagged = rows.some((r) => r.kinds.some((k) => k !== "text"));
  };

  const go = (i, { keep = true } = {}) => {
    const r = rows[i];
    if (!r) return;
    active = i;
    try { select?.(r.id); reveal?.(r.id); } catch (error) { console.warn("[plexus] find select failed", error); }
    if (keep) draw();
  };

  const close = () => {
    if (done) return;
    done = true;
    for (const [node, type, fn, opts] of listeners.splice(0)) node.removeEventListener?.(type, fn, opts);
    root.remove();
    if (current === handle) current = null;
    try { onClose(); } catch (error) { console.warn("[plexus] find close failed", error); }
  };

  on(root, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.key === "Escape") { e.preventDefault?.(); close(); return; }
    if (e.key === "Enter") {
      e.preventDefault?.();
      if (!rows.length) return;
      const at = e.shiftKey ? (Math.max(active, 0) - 1 + rows.length) % rows.length : Math.max(active, 0);
      go(at, { keep: false });
      active = e.shiftKey ? at : (at + 1) % rows.length;
      draw();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault?.();
      if (!rows.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : rows.length - 1) + (active < 0 ? 1 : 0)) % rows.length;
      go(active);
    }
  });
  for (const type of ISOLATED) on(root, type, (e) => { e.stopPropagation?.(); });
  on(input, "input", () => { active = -1; draw(); });
  on(list, "click", (e) => {
    for (let n = e.target; n && n !== list; n = n.parentNode) {
      const id = n.getAttribute?.("data-id");
      if (id) { go(rows.findIndex((r) => r.id === id)); try { input.focus(); } catch { /* detached */ } return; }
    }
  });
  on(root, "pointerdown", (e) => { e.stopPropagation?.(); });

  const handle = {
    close,
    isOpen: () => !done,
    setQuery: (q) => { input.value = String(q ?? ""); active = -1; draw(); },
    input,
    root,
    hasTagResults: () => tagged,
  };
  current = handle;
  if (query) { input.value = query; draw(); }
  try { input.focus(); input.select?.(); } catch { /* detached */ }
  return handle;
}
