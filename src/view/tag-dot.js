// The small dot that marks a tagged shape while the pointer is over it, with its tags beside it. One node, never takes
// pointer events or focus, gone on dispose. show({ x, y }, text) puts the dot at a viewport point (the shape's top-right
// corner); hide() takes it away.
export function createTagDot(doc, { zIndex = 100002 } = {}) {
  let root = null;
  let label = null;
  const ensure = () => {
    if (root) return root;
    root = doc.createElement("div");
    root.className = "plexus-portal plexus-tagdot";
    root.style.zIndex = String(zIndex);
    root.setAttribute?.("aria-hidden", "true");
    const dot = doc.createElement("span");
    dot.className = "plexus-tagdot-dot";
    label = doc.createElement("span");
    label.className = "plexus-tagdot-label";
    root.append(dot, label);
    doc.body.append(root);
    return root;
  };
  return {
    show(at, text) {
      if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) { this.hide(); return; }
      const node = ensure();
      node.style.left = `${Math.round(at.x)}px`;
      node.style.top = `${Math.round(at.y)}px`;
      if (label.textContent !== text) label.textContent = text;
      node.removeAttribute?.("hidden");
    },
    hide() { root?.setAttribute?.("hidden", ""); },
    isShown: () => !!root && !root.hidden,
    node: () => root,
    dispose() { root?.remove(); root = null; label = null; },
  };
}

// "a, b, c" for up to `max` tags and "+n" for the rest.
export function dotText(tags, max = 4) {
  const list = (tags ?? []).slice(0, max);
  const extra = (tags?.length ?? 0) - list.length;
  return extra > 0 ? `${list.join(", ")} +${extra}` : list.join(", ");
}
