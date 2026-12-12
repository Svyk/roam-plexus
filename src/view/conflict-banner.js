// Banner inside the editor when another window saved over edits made here. Esc does not close it: a stray key
// would drop the choice. A button (Compare leaves it open) or the editor unmounting closes it.
const plural = (n) => `${n} of your changes`;

export function openConflictBanner({ doc, container, zIndex = 1000, count = 1, onMerge, onBringBack, onKeep, onCompare } = {}) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const root = el("div", "plexus-portal plexus-conflict");
  root.setAttribute?.("role", "alert");
  root.style.zIndex = String(Number(zIndex) + 2);
  const message = el("span", "plexus-conflict-text");
  const set = (n) => { message.textContent = `Another window saved over ${plural(n)}`; };
  set(count);
  root.append(message);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.remove?.();
  };
  const button = (label, run, keepOpen = false) => {
    const b = el("button", "plexus-conflict-btn", label);
    b.type = "button";
    b.addEventListener("mousedown", (event) => event.preventDefault?.());
    b.addEventListener("click", () => {
      if (!keepOpen) close();
      try { run?.(); } catch (error) { console.warn("[plexus] conflict action failed", error); }
    });
    root.append(b);
    return b;
  };
  if (typeof onMerge === "function") button("Merge both", onMerge);
  button("Bring mine back", onBringBack);
  button("Keep theirs", onKeep);
  if (typeof onCompare === "function") button("Compare", onCompare, true);
  (container ?? doc.body).append(root);
  return { update: (n) => { if (!closed) set(n); }, close, el: root };
}
