// The number each drop chute shows: how much it has taken since the drawing was opened. Plain DOM over the canvas, so
// nothing is stored in the scene. No listeners and no observers: the pack calls paint() when the drawing changes.
export function createChuteCounts({ doc, container }) {
  const nodes = new Map();
  const drop = (id) => {
    nodes.get(id)?.remove();
    nodes.delete(id);
  };
  return {
    // rows: [{ id, count, x, y, size }] with x, y the centre in viewport pixels and size the font size in pixels.
    paint(rows, { dark = false } = {}) {
      const box = container.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      const keep = new Set();
      for (const row of rows) {
        if (!row.count) continue;
        keep.add(row.id);
        let node = nodes.get(row.id);
        if (!node) {
          node = doc.createElement("span");
          node.setAttribute("aria-label", "Sent since this drawing was opened");
          container.append(node);
          nodes.set(row.id, node);
        }
        node.className = dark ? "plexus-chute-count plexus-chute-count--dark" : "plexus-chute-count";
        node.textContent = String(row.count);
        node.style.left = `${Math.round(row.x - (box.left || 0))}px`;
        node.style.top = `${Math.round(row.y - (box.top || 0))}px`;
        node.style.fontSize = `${Math.round(row.size * 10) / 10}px`;
      }
      for (const id of [...nodes.keys()]) if (!keep.has(id)) drop(id);
    },
    dispose() {
      for (const id of [...nodes.keys()]) drop(id);
    },
  };
}
