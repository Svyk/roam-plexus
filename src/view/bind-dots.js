// Overlay layer of small link dots on bound shapes. Clicking a dot opens the bound block in the main window;
// Shift+click opens it in the right sidebar. Uses the shared fast tooltip (src/view/fast-tip.js) and cleans up
// completely on clear/dispose.
import { BIND_DOT_SIZE } from "../model/bind-tools.js";
import { uiIconSvg } from "../model/ui-icons.js";
import { acquireFastTip } from "./fast-tip.js";

const ICON_PX = BIND_DOT_SIZE - 4;

export function createBindDotLayer({ doc, zIndex = 100001, onOpen } = {}) {
  const root = doc.createElement("div");
  root.className = "plexus-portal plexus-binddots";
  root.setAttribute?.("aria-hidden", "false");
  root.style.zIndex = String(zIndex);
  const tipHandle = acquireFastTip(doc);
  const nodes = new Map();
  let boxKey = "";
  let mounted = false;
  let dead = false;

  const make = (id) => {
    const node = doc.createElement("button");
    node.type = "button";
    node.className = "plexus-binddot";
    node.setAttribute?.("tabindex", "-1");
    node.setAttribute?.("aria-label", "Open bound block");
    node.innerHTML = uiIconSvg("link-2", { size: ICON_PX, strokeWidth: 2.2 });
    const entry = { node, uid: null, colour: null, spot: "", untip: null };
    const open = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (!entry.uid) return;
      try { onOpen?.(entry.uid, { sidebar: !!e?.shiftKey }); } catch (error) { console.warn("[plexus] bind dot open failed", error); }
    };
    node.addEventListener("mousedown", (e) => e?.preventDefault?.());
    node.addEventListener("pointerdown", (e) => e?.stopPropagation?.());
    node.addEventListener("click", open);
    entry.untip = tipHandle.tip.attach(node, () => ({
      name: "Bound block",
      hint: entry.colour ? `Click to open, Shift+click for sidebar (${entry.colour})` : "Click to open, Shift+click for sidebar",
    }));
    root.append(node);
    return entry;
  };

  const dropEntry = (entry) => {
    try { entry.untip?.(); } catch { /* gone */ }
    entry.untip = null;
    try { entry.node.remove(); } catch { /* gone */ }
  };

  return {
    root,
    // area: { left, top, width, height } in page pixels; spots: [{ id, uid, colour, left, top }] relative to the area.
    update(area, spots) {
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
      for (const spot of spots) {
        keep.add(spot.id);
        let entry = nodes.get(spot.id);
        if (!entry) { entry = make(spot.id); nodes.set(spot.id, entry); }
        entry.uid = spot.uid;
        entry.colour = spot.colour ?? null;
        const at = `${Math.round(spot.left)}|${Math.round(spot.top)}`;
        if (at !== entry.spot) {
          entry.spot = at;
          entry.node.style.transform = `translate(${Math.round(spot.left)}px, ${Math.round(spot.top)}px)`;
        }
      }
      for (const [id, entry] of [...nodes]) {
        if (keep.has(id)) continue;
        nodes.delete(id);
        dropEntry(entry);
      }
    },
    clear() {
      for (const entry of nodes.values()) dropEntry(entry);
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
      try { tipHandle.release(); } catch { /* gone */ }
      dead = true;
    },
  };
}
