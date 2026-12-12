// The layer of link marks: one fixed box over the drawing area that holds a small button per linked shape. The layer
// never takes focus, and a click on a mark does not reach the canvas. The caller owns when to update; this file builds,
// moves and removes the nodes. The icons are trusted constants (src/model/ui-icons.js), never user text.
import { uiIconSvg } from "../model/ui-icons.js";
import { inHole } from "./ui-holes.js";
import { GLYPH_ICONS, GLYPH_SIZE, GLYPH_WORDS, LOCAL_ICON } from "../model/link-marks.js";

const ICON_PX = GLYPH_SIZE - 2;

export function createGlyphLayer({ doc, zIndex = 100001, onOpen } = {}) {
  const root = doc.createElement("div");
  root.className = "plexus-portal plexus-linkmarks";
  root.setAttribute?.("aria-hidden", "false");
  root.style.zIndex = String(zIndex);
  const nodes = new Map();
  let boxKey = "";
  let mounted = false;
  let dead = false;

  const make = (id) => {
    const node = doc.createElement("button");
    node.type = "button";
    node.setAttribute?.("tabindex", "-1");
    const open = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      try { onOpen?.(id, { sidebar: !!e?.shiftKey }); } catch (error) { console.warn("[plexus] link mark failed", error); }
    };
    node.addEventListener("mousedown", (e) => e?.preventDefault?.());
    node.addEventListener("pointerdown", (e) => e?.stopPropagation?.());
    node.addEventListener("click", open);
    root.append(node);
    return { node, kind: null, spot: "" };
  };

  const kindOf = (entry, kind, title) => {
    if (kind === "local") {
      if (entry.kind !== kind) {
        entry.kind = kind;
        entry.node.className = "plexus-linkmark plexus-linkmark--local";
        entry.node.innerHTML = uiIconSvg(LOCAL_ICON, { size: ICON_PX, strokeWidth: 2 });
        entry.node.setAttribute?.("aria-label", "Copy link");
      }
      if (entry.title !== title) { entry.title = title; entry.node.title = title ? `${title}\nClick to copy` : "Copy link"; }
      return;
    }
    if (entry.kind === kind) return;
    entry.kind = kind;
    entry.node.className = `plexus-linkmark plexus-linkmark--${kind}`;
    entry.node.innerHTML = uiIconSvg(GLYPH_ICONS[kind], { size: ICON_PX, strokeWidth: 2 });
    const word = GLYPH_WORDS[kind];
    entry.node.title = kind === "url" ? `Open ${word}` : `Open ${word} (Shift: sidebar)`;
    entry.node.setAttribute?.("aria-label", `Open ${word}`);
  };

  return {
    root,
    // area: { left, top, width, height } in page pixels; spots: [{ id, kind, left, top }] relative to the area.
    // readHoles() gives the screen rects of the controls a mark must not cover; it is called at most once per pass.
    update(area, spots, readHoles) {
      if (dead) return;
      if (!mounted) { doc.body.append(root); mounted = true; }
      const key = `${area.left}|${area.top}|${area.width}|${area.height}`;
      if (key !== boxKey) {
        boxKey = key;
        root.style.left = `${area.left}px`;
        root.style.top = `${area.top}px`;
        root.style.width = `${area.width}px`;
        root.style.height = `${area.height}px`;
      }
      const keep = new Set();
      let holes = null;
      for (const spot of spots) {
        keep.add(spot.id);
        let entry = nodes.get(spot.id);
        if (!entry) { entry = make(spot.id); nodes.set(spot.id, entry); }
        kindOf(entry, spot.kind, spot.title);
        const at = `${Math.round(spot.left)}|${Math.round(spot.top)}`;
        if (at !== entry.spot) {
          entry.spot = at;
          entry.node.style.transform = `translate(${Math.round(spot.left)}px, ${Math.round(spot.top)}px)`;
        }
        if (!holes) holes = readHoles?.() ?? [];
        const left = area.left + spot.left;
        const top = area.top + spot.top;
        const want = inHole({ left, top, right: left + GLYPH_SIZE, bottom: top + GLYPH_SIZE }, holes) ? "hidden" : "";
        if (entry.node.style.visibility !== want) entry.node.style.visibility = want;
      }
      for (const [id, entry] of [...nodes]) {
        if (keep.has(id)) continue;
        nodes.delete(id);
        entry.node.remove();
      }
    },
    // Takes the layer off the page and forgets the marks.
    clear() {
      for (const entry of nodes.values()) entry.node.remove();
      nodes.clear();
      boxKey = "";
      if (mounted) { root.remove(); mounted = false; }
    },
    setHidden(hidden) { root.style.display = hidden ? "none" : ""; },
    count: () => nodes.size,
    mounted: () => mounted,
    dispose() {
      if (dead) return;
      this.clear();
      dead = true;
    },
  };
}
