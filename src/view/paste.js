import { parseEmbedRef } from "../model/embeds.js";
import { viewportToScene } from "../model/scene.js";
import { vetoed, windowApi } from "../host/script-hooks.js";

const PLAIN_WINDOW_MS = 100;

function within(node, root) {
  for (let n = node; n; n = n.parentNode ?? n.parentElement) if (n === root) return true;
  return false;
}

function isEditable(t) {
  if (!t) return false;
  const tag = String(t.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || t.isContentEditable === true;
}

// Only "((uid))" and "[[Title]]" on one line. Bare uids and the today token are refused: a pasted
// nine-letter word such as "Something" would otherwise match the uid pattern.
export function pastedRef(text) {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t || t.includes("\n") || !(t.startsWith("((") || t.startsWith("[["))) return null;
  const parsed = parseEmbedRef(t);
  return parsed && (parsed.kind === "block" || parsed.kind === "page") ? parsed : null;
}

// Capture-phase paste on the mounted editor: a single ref on the canvas becomes an embed or a link node
// (the caller decides from the setting). Everything else passes through untouched.
export function installRefPaste({ doc, containerEl, app, getSettings, exists, onRef, uid = null, now = () => Date.now() }) {
  let last = null;
  let plainAt = -Infinity;

  const onMove = (e) => { last = { x: e.clientX, y: e.clientY }; };
  // A ClipboardEvent has no shiftKey; Excalidraw's own plain-paste flag is a Ctrl/Cmd+V keydown with Shift.
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === "KeyV" || String(e.key).toLowerCase() === "v")) plainAt = now();
  };

  const onPaste = (e) => {
    try {
      let mode = "text";
      try { mode = getSettings?.()?.pasteRefs ?? "text"; } catch { mode = "text"; }
      if (mode === "text" || (mode !== "embed" && mode !== "link")) return;
      if (isEditable(e.target) || app?.state?.editingTextElement) return;
      if (now() - plainAt <= PLAIN_WINDOW_MS) return;
      if (!last) return;
      const under = doc.elementFromPoint?.(last.x, last.y);
      if (!under || String(under.tagName ?? "").toUpperCase() !== "CANVAS" || !within(under, containerEl)) return;
      const cd = e.clipboardData;
      if (!cd || cd.files?.length || [...(cd.types ?? [])].includes("Files")) return;
      const parsed = pastedRef(cd.getData?.("text/plain"));
      if (!parsed || !exists?.(parsed.ref)) return;
      if (vetoed(windowApi(doc.defaultView), "paste", { uid, text: String(cd.getData?.("text/plain") ?? ""), types: [...(cd.types ?? [])] })) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      const st = app?.state ?? {};
      const scenePoint = viewportToScene({ x: last.x, y: last.y, appState: st });
      Promise.resolve(onRef({ kind: parsed.kind, ref: parsed.ref, scenePoint })).catch((error) => console.warn("[plexus] ref paste failed", error));
    } catch (error) {
      console.warn("[plexus] ref paste failed", error);
    }
  };

  containerEl.addEventListener("pointermove", onMove, { passive: true });
  containerEl.addEventListener("keydown", onKey, true);
  containerEl.addEventListener("paste", onPaste, true);
  return () => {
    containerEl.removeEventListener("pointermove", onMove, { passive: true });
    containerEl.removeEventListener("keydown", onKey, true);
    containerEl.removeEventListener("paste", onPaste, true);
  };
}

// ---- VIEWB-29: shapes copied on the canvas, pasted into a Roam block as a link instead of text.
const CLIPBOARD_PREFIX = '{"type":"excalidraw/clipboard"';
const ID_OK = /^[A-Za-z0-9_-]{1,80}$/;

export const PASTE_CANVAS_MODES = ["text", "link"];

// "text" (default) or "link", from the paste-canvas-as setting (read defensively under either name).
export function pasteCanvasMode(settings) {
  const raw = settings?.pasteCanvasAs ?? settings?.["paste-canvas-as"];
  return raw === "link" ? "link" : "text";
}

// What a set of copied element ids stands for in one drawing: { kind: "frame", frameId } for one frame (with or
// without its children), { kind: "group", groupId } when they are exactly one outermost group, else
// { kind: "area", ids } (bound text and frame children folded into their owner). Null when nothing usable is left.
export function selectionShape(sceneElements, ids) {
  const live = (Array.isArray(sceneElements) ? sceneElements : []).filter((el) => el && !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const picked = [...new Set(Array.isArray(ids) ? ids : [])].map((id) => byId.get(id)).filter(Boolean);
  if (!picked.length) return null;
  const frames = picked.filter((el) => el.type === "frame" || el.type === "magicframe");
  if (frames.length === 1 && picked.every((el) => el === frames[0] || el.frameId === frames[0].id || el.containerId)) {
    return { kind: "frame", frameId: frames[0].id };
  }
  const outer = (el) => (Array.isArray(el.groupIds) && el.groupIds.length ? el.groupIds[el.groupIds.length - 1] : null);
  const groups = new Set(picked.map(outer));
  if (groups.size === 1 && [...groups][0]) {
    const g = [...groups][0];
    const members = live.filter((el) => outer(el) === g);
    if (members.length === picked.length) return { kind: "group", groupId: g };
  }
  const own = picked.filter((el) => !(el.type === "text" && el.containerId && byId.has(el.containerId))).map((el) => el.id).filter((id) => ID_OK.test(id));
  return own.length ? { kind: "area", ids: own } : null;
}

const sameIds = (a, b) => a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");

// The uid of a region of the drawing that already covers exactly `shape`, or null. `regions` as host.regionsOf gives them.
export function matchingRegion(regions, shape) {
  if (!shape) return null;
  for (const row of Array.isArray(regions) ? regions : []) {
    const r = row?.region;
    if (!r?.supported || !row.uid) continue;
    if (shape.kind === "frame" && (r.kind === "frame" || r.kind === "cframe") && (r.frameId ?? r.fr) === shape.frameId) return row.uid;
    if (shape.kind === "group" && r.kind === "group" && (r.groupId ?? r.g) === shape.groupId) return row.uid;
    if (shape.kind === "area" && r.kind === "area" && Array.isArray(r.ids) && sameIds(r.ids, shape.ids)) return row.uid;
  }
  return null;
}

// The region spec to create for `shape` in `drawingUid` (serializeRegion input), or null.
export function regionSpecFor(drawingUid, shape, pad = 10) {
  if (!shape || !drawingUid) return null;
  if (shape.kind === "frame") return { kind: "frame", drawingUid, frameId: shape.frameId, pad };
  if (shape.kind === "group") return { kind: "group", drawingUid, groupId: shape.groupId, pad };
  if (shape.kind === "area") return { kind: "area", drawingUid, ids: [...shape.ids], pad };
  return null;
}

// Element ids in an Excalidraw clipboard payload (JSON text or object), or null when it is not one.
export function clipboardIds(json) {
  let data = json;
  if (typeof json === "string") {
    if (!json.trimStart().startsWith(CLIPBOARD_PREFIX)) return null;
    try { data = JSON.parse(json); } catch { return null; }
  }
  if (!data || typeof data !== "object" || data.type !== "excalidraw/clipboard" || !Array.isArray(data.elements)) return null;
  return data.elements.filter((el) => el && el.isDeleted !== true && typeof el.id === "string").map((el) => el.id);
}

function blockTextarea(t) {
  if (!t || String(t.tagName ?? "").toUpperCase() !== "TEXTAREA") return false;
  const cls = t.classList?.contains ? t.classList.contains("rm-block-input") : String(t.className ?? "").split(/\s+/).includes("rm-block-input");
  return cls || String(t.id ?? "").startsWith("block-input-");
}

// Window capture paste for VIEWB-29. When the paste-canvas-as setting says "link", or Ctrl/Cmd+Shift+V was pressed,
// an Excalidraw clipboard payload pasted into a Roam block becomes one link: linkFor(ids) resolves to "((uid))" or
// "[label](((uid)))" text (the caller reuses or makes the region), and insertText(textarea, text) puts it in.
// Everything else is left alone, so the plain-text paste stays the default. Install it before the text paste handler.
export function installCanvasLinkPaste({ win, getSettings, linkFor, insertText, toast, now = () => Date.now() } = {}) {
  if (!win?.addEventListener || typeof linkFor !== "function" || typeof insertText !== "function") return () => {};
  let shiftAt = -Infinity;
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === "KeyV" || String(e.key).toLowerCase() === "v")) shiftAt = now();
  };
  const onPaste = (e) => {
    try {
      if (e.defaultPrevented) return;
      const ta = e.target;
      if (!blockTextarea(ta)) return;
      const shifted = now() - shiftAt <= 400;
      let mode = "text";
      try { mode = pasteCanvasMode(getSettings?.()); } catch { mode = "text"; }
      if (mode !== "link" && !shifted) return;
      const cd = e.clipboardData;
      if (!cd || [...(cd.types ?? [])].includes("Files")) return;
      const ids = clipboardIds(String(cd.getData?.("text/plain") ?? ""));
      if (!ids?.length) return;
      e.preventDefault?.();
      e.stopImmediatePropagation?.();
      Promise.resolve(linkFor(ids)).then((text) => {
        if (typeof text === "string" && text) insertText(ta, text);
        else toast?.("Open the drawing those shapes came from to paste a link");
      }).catch((error) => {
        console.warn("[plexus] canvas link paste failed", error);
        toast?.("Could not make a link for those shapes");
      });
    } catch (error) {
      console.warn("[plexus] canvas link paste failed", error);
    }
  };
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("paste", onPaste, true);
  return () => {
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("paste", onPaste, true);
  };
}
