// The mind map input box: one text field that adds nodes without leaving the keyboard. Docked at the bottom of the
// canvas or floating under the selected node. Enter adds a child and selects it, Tab adds a child and stays on the
// parent, Shift+Enter adds a sibling, Escape closes. Typing never reaches Roam or Excalidraw.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];

// onSubmit(text, mode) with mode "child", "child-stay" or "sibling"; onToggle() flips docked and floating.
export function openMmDock({ doc, zIndex = 1000, floating = false, onSubmit = () => {}, onToggle = () => {}, onClose = () => {} } = {}) {
  if (!doc || typeof doc.createElement !== "function" || !doc.body) return null;
  const listeners = [];
  let done = false;
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener?.(type, fn); listeners.push([node, type, fn]); };

  const root = mk("div", `plexus-portal plexus-mm-dock${floating ? " plexus-mm-dock--floating" : ""}`);
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "group");
  root.setAttribute?.("aria-label", "Mind map input");
  const input = mk("input", "plexus-mm-dock-input");
  input.type = "text";
  input.placeholder = "Type a node. Enter: child. Tab: child, stay. Shift+Enter: sibling.";
  input.setAttribute?.("aria-label", "New node text");
  const toggle = mk("button", "plexus-mm-dock-toggle", floating ? "Dock" : "Float");
  toggle.type = "button";
  toggle.title = floating ? "Dock at the bottom of the canvas" : "Float under the selected node";
  const close = mk("button", "plexus-mm-dock-close", "×");
  close.type = "button";
  close.title = "Close (Escape)";
  root.append(input, toggle, close);

  const finish = () => {
    if (done) return;
    done = true;
    for (const [node, type, fn] of listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch { /* detached */ }
    try { onClose(); } catch (error) { console.warn("[plexus] mind map input close failed", error); }
  };

  on(input, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault?.();
      const text = input.value;
      if (!String(text).trim()) return;
      input.value = "";
      onSubmit(text, e.shiftKey ? "sibling" : "child");
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault?.();
      const text = input.value;
      if (!String(text).trim()) return;
      input.value = "";
      onSubmit(text, "child-stay");
    } else if (e.key === "Escape") {
      e.preventDefault?.();
      finish();
    }
  });
  for (const type of ISOLATED) on(input, type, (e) => e.stopPropagation?.());
  on(root, "keydown", (e) => e.stopPropagation?.());
  on(toggle, "click", (e) => { e.stopPropagation?.(); onToggle(); });
  on(close, "click", (e) => { e.stopPropagation?.(); finish(); });
  on(root, "pointerdown", (e) => e.stopPropagation?.());

  try {
    doc.body.append(root);
    input.focus?.();
  } catch (error) {
    console.warn("[plexus] mind map input failed", error);
    finish();
    return null;
  }

  return {
    el: root,
    input,
    place({ left, top, width }) {
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.width = `${width}px`;
    },
    setFloating(flag) {
      root.className = `plexus-portal plexus-mm-dock${flag ? " plexus-mm-dock--floating" : ""}`;
      toggle.textContent = flag ? "Dock" : "Float";
      toggle.title = flag ? "Dock at the bottom of the canvas" : "Float under the selected node";
    },
    focus() { input.focus?.(); },
    close: finish,
    isOpen: () => !done,
  };
}
