// Roam saves the whole Excalidraw app state with the drawing, editingTextElement included. A drawing closed while a text
// was open for editing reopens "editing" that text with no text box: the text is not drawn, and everything that waits
// for an edit to end (block-ref words, link brackets, snip, fill, paste) waits forever. On open, once Excalidraw has had
// time to make its own text box, a restored edit that has no box is ended. Outside undo history.
export const STALE_EDIT_CHECKS = Object.freeze([300, 1000, 2500]);
export const WYSIWYG_SELECTOR = "textarea.excalidraw-wysiwyg";

export function hasStaleTextEdit(app, root) {
  const editing = app?.state?.editingTextElement;
  if (!editing) return false;
  try { return !root?.querySelector?.(WYSIWYG_SELECTOR); } catch { return false; }
}

// True when it ended a stale edit.
export function clearStaleTextEdit(app, root) {
  if (!hasStaleTextEdit(app, root) || typeof app.updateScene !== "function") return false;
  try {
    app.updateScene({ appState: { editingTextElement: null }, captureUpdate: "NEVER" });
    return true;
  } catch (error) {
    console.warn("[plexus] stale text edit clear failed", error);
    return false;
  }
}

// Roam loads the saved state after the editor mounts, so the check runs at each of STALE_EDIT_CHECKS (ms after open).
// Returns a cancel function.
export function healStaleTextEdit(app, root, { setTimer = setTimeout, clearTimer = clearTimeout, checks = STALE_EDIT_CHECKS } = {}) {
  if (!app) return () => {};
  const timers = new Set();
  for (const ms of checks) {
    const id = setTimer(() => { timers.delete(id); clearStaleTextEdit(app, root); }, ms);
    timers.add(id);
  }
  return () => { for (const id of timers) clearTimer(id); timers.clear(); };
}
