// A small fixed chip in Roam's main window: "Back to <drawing>". One element, no observers, nothing per keystroke.

export function showBackChip({ doc, name = "Drawing", onOpen, onClose } = {}) {
  if (!doc?.createElement || !doc.body) return null;
  const root = doc.createElement("div");
  root.className = "plexus-portal plexus-back-chip";
  root.setAttribute?.("role", "status");
  const go = doc.createElement("button");
  go.type = "button";
  go.className = "plexus-back-chip-go";
  go.textContent = `← Back to ${name}`;
  go.title = "Reopen the drawing";
  const x = doc.createElement("button");
  x.type = "button";
  x.className = "plexus-back-chip-x";
  x.textContent = "×";
  x.title = "Dismiss";
  x.setAttribute?.("aria-label", "Dismiss");
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { root.remove?.(); } catch { /* already gone */ }
    try { onClose?.(); } catch (error) { console.warn("[plexus] back chip close failed", error); }
  };
  go.addEventListener?.("click", (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    close();
    try { Promise.resolve(onOpen?.()).catch((error) => console.warn("[plexus] back chip open failed", error)); }
    catch (error) { console.warn("[plexus] back chip open failed", error); }
  });
  x.addEventListener?.("click", (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    close();
  });
  root.append(go, x);
  try { doc.body.append(root); }
  catch (error) { console.warn("[plexus] back chip failed", error); return null; }
  return { root, close };
}
