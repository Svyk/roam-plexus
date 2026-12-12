import { plainCaption } from "../model/label.js";

const MIN_Z = 100003;
const TEXT_MAX = 140;
const CRUMB_MAX = 40;
const openPanels = new WeakMap();

const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
// Row text with block refs resolved one level (the region the row points at reads as its label) and Roam markup stripped.
const plain = (string, refs, target) => plainCaption(string, (uid) => {
  if (target && uid === target.uid && target.label) return String(target.label);
  return refs && typeof refs[uid] === "string" ? refs[uid] : "";
});

// The "Used in N blocks" panel. result is groupUses output; onOpen(uid, { sidebar }) opens a block (click: sidebar, Shift+click: main window).
export function openWhereUsed({ doc, result, onOpen, container, zIndex = 0, onClose } = {}) {
  if (!doc) return { close() {} };
  openPanels.get(doc)?.close();

  const groups = result?.groups ?? [];
  const total = result?.total ?? 0;
  let dead = false;
  const parent = container || doc.body;

  const root = doc.createElement("div");
  root.className = "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-picker plexus-whereused";
  root.style.zIndex = String(Math.max(zIndex || 0, MIN_Z));
  const main = doc.createElement("div");
  main.className = "rm-autocomplete__results-main";
  const head = doc.createElement("div");
  head.className = "plexus-picker-header plexus-whereused-title";
  head.textContent = total ? `Used in ${total} ${total === 1 ? "block" : "blocks"}${result?.capped ? " or more" : ""}` : "Used in 0 blocks";
  const scroll = doc.createElement("div");
  scroll.className = "rm-autocomplete__results-scroll";
  main.append(head, scroll);
  root.append(main);

  const stop = (e) => e.stopPropagation?.();
  root.addEventListener("pointerdown", stop);
  root.addEventListener("mousedown", (e) => { e.preventDefault?.(); stop(e); });
  root.addEventListener("click", stop);

  function close() {
    if (dead) return;
    dead = true;
    doc.removeEventListener?.("pointerdown", onDocPointer, true);
    doc.removeEventListener?.("keydown", onKey, true);
    try { root.remove(); } catch { /* already gone */ }
    if (openPanels.get(doc) === handle) openPanels.delete(doc);
    try { onClose?.(); } catch { /* best effort */ }
  }
  function onDocPointer(e) { if (!(e?.target && root.contains?.(e.target))) close(); }
  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault?.(); close(); }
  }

  if (!groups.length) {
    const empty = doc.createElement("div");
    empty.className = "plexus-whereused-empty";
    empty.textContent = "Not referenced anywhere yet";
    scroll.append(empty);
  }
  for (const group of groups) {
    const label = doc.createElement("div");
    label.className = "plexus-picker-header plexus-whereused-group";
    label.textContent = `${group.target?.label ?? "Region"} (${group.count})`;
    scroll.append(label);
    for (const page of group.pages) {
      const title = doc.createElement("div");
      title.className = "plexus-whereused-page";
      title.textContent = page.pageTitle;
      scroll.append(title);
      for (const row of page.rows) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "dont-unfocus-block plexus-whereused-row";
        btn.setAttribute("data-uid", row.uid);
        const body = doc.createElement("span");
        body.className = "plexus-whereused-text";
        body.textContent = cut(plain(row.string, row.refs, group.target), TEXT_MAX) || "Empty block";
        btn.append(body);
        const crumbs = (row.path ?? []).map((p) => cut(plain(p, row.refs, group.target), CRUMB_MAX)).filter(Boolean);
        if (crumbs.length) {
          const trail = doc.createElement("span");
          trail.className = "plexus-whereused-crumbs";
          trail.textContent = crumbs.join(" › ");
          btn.append(trail);
        }
        btn.addEventListener("click", (e) => {
          stop(e);
          try { onOpen?.(row.uid, { sidebar: !e.shiftKey }); } catch (error) { console.warn("[plexus] where used open failed", error); }
        });
        scroll.append(btn);
      }
    }
  }

  const handle = { close };
  openPanels.set(doc, handle);
  try {
    parent.append(root);
    doc.addEventListener?.("pointerdown", onDocPointer, true);
    doc.addEventListener?.("keydown", onKey, true);
  } catch (error) {
    console.warn("[plexus] where used open failed", error);
    close();
  }
  return handle;
}
