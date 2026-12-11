// Full-screen drawing and Roam's right sidebar (where the AI chat lives): how far to inset the drawing, and which key targets belong to the sidebar.
export const SIDEBAR_SELECTOR = "#right-sidebar";
const MIN_DRAWING_PX = 240;

// Pixels to leave free on the right. 0 when the setting is off, the sidebar is missing, hidden or has no width.
export function sidebarInset({ enabled, rect, viewportWidth } = {}) {
  if (!enabled || !rect) return 0;
  const width = Number(rect.width);
  if (!Number.isFinite(width) || width <= 0) return 0;
  const vw = Number(viewportWidth);
  const cap = Number.isFinite(vw) && vw > 0 ? Math.max(0, vw - MIN_DRAWING_PX) : Infinity;
  return Math.round(Math.min(width, cap));
}

// True when a keyboard event target sits inside the right sidebar; Plexus key handlers must leave those keys alone.
export function inRightSidebar(target) {
  try { return !!target?.closest?.(SIDEBAR_SELECTOR); } catch { return false; }
}
