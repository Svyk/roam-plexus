import { REGION_BUTTON_CLASS } from "../model/region.js";
import { GALLERY_BUTTON_CLASS } from "../model/region-gallery.js";
import { SKETCH_LOG_BUTTON_CLASS } from "../model/sketch-log.js";

const SKIP_SELECTOR = ".plexus-offscreen, .plexus-root";
const ALIAS_CLASS = "rm-alias--block";
const DOCK_SELECTOR = ".plexus-dock";
const EDITOR_OUTER = ".excalidraw-outer-container.full-screen";

function skipped(node) {
  return !!node.closest?.(SKIP_SELECTOR);
}

// The dock never hosts an editor of its own; a drawing block rendered inside it is not the open editor.
function underFullScreen(el) {
  return !!el.closest?.(EDITOR_OUTER) && !el.closest?.(DOCK_SELECTOR);
}

// Cheap per-added-node classification: class checks only, no layout reads.
export function classifyAddedNode(node) {
  const out = { regionButtons: [], editors: [], aliases: [] };
  if (!node || node.nodeType !== 1 || skipped(node)) return out;

  if (node.classList?.contains(REGION_BUTTON_CLASS)) out.regionButtons.push(node);
  const buttons = node.getElementsByClassName?.(REGION_BUTTON_CLASS);
  if (buttons) for (let i = 0; i < buttons.length; i++) out.regionButtons.push(buttons[i]);

  if (node.classList?.contains(ALIAS_CLASS)) out.aliases.push(node);
  const aliases = node.getElementsByClassName?.(ALIAS_CLASS);
  if (aliases) for (let i = 0; i < aliases.length; i++) out.aliases.push(aliases[i]);

  if (node.classList?.contains("excalidraw")) {
    if (underFullScreen(node)) out.editors.push(node);
  } else {
    const editors = node.getElementsByClassName?.("excalidraw");
    if (editors) {
      for (let i = 0; i < editors.length; i++) {
        if (underFullScreen(editors[i])) out.editors.push(editors[i]);
      }
    }
  }
  return out;
}

// Gallery macro buttons an added node brings: the node itself and its descendants. Class checks only.
export function classifyGalleryButtons(node) {
  const out = [];
  if (!node || node.nodeType !== 1 || skipped(node)) return out;
  if (node.classList?.contains(GALLERY_BUTTON_CLASS)) out.push(node);
  const buttons = node.getElementsByClassName?.(GALLERY_BUTTON_CLASS);
  if (buttons) for (let i = 0; i < buttons.length; i++) out.push(buttons[i]);
  return out;
}

// Sketch-log macro buttons an added node brings: the node itself and its descendants. Class checks only.
export function classifySketchLogButtons(node) {
  const out = [];
  if (!node || node.nodeType !== 1 || skipped(node)) return out;
  if (node.classList?.contains(SKETCH_LOG_BUTTON_CLASS)) out.push(node);
  const buttons = node.getElementsByClassName?.(SKETCH_LOG_BUTTON_CLASS);
  if (buttons) for (let i = 0; i < buttons.length; i++) out.push(buttons[i]);
  return out;
}

const OUTER_CLASS = "excalidraw-outer-container";
const PREVIEW_IMG_CLASS = "rm-inline-img--excalidraw";

// Drawing blocks shown inline (not full-screen, not in the dock) that an added node brings or repaints: the outer
// containers themselves, and the outer container of a preview picture Roam swapped in. Class checks only.
export function classifyPreviews(node) {
  const out = [];
  if (!node || node.nodeType !== 1 || skipped(node)) return out;
  const add = (el) => {
    const outer = el?.classList?.contains(OUTER_CLASS) ? el : el?.closest?.(`.${OUTER_CLASS}`);
    if (!outer || outer.classList?.contains("full-screen") || outer.closest?.(DOCK_SELECTOR) || out.includes(outer)) return;
    out.push(outer);
  };
  if (node.classList?.contains(OUTER_CLASS) || node.classList?.contains(PREVIEW_IMG_CLASS)) add(node);
  for (const cls of [OUTER_CLASS, PREVIEW_IMG_CLASS]) {
    const list = node.getElementsByClassName?.(cls);
    if (list) for (let i = 0; i < list.length; i++) add(list[i]);
  }
  return out;
}

// onPreview(outer), when given, runs for each inline drawing block classifyPreviews finds.
export function createDiscovery({ root, onRegionButton, onAlias, onEditorMount, onEditorUnmount, onScan, onPreview, onGalleryButton, onSketchLogButton, MutationObserverImpl = globalThis.MutationObserver }) {
  let trackedEditor = null;
  let disposed = false;

  const safe = (fn, arg) => {
    try {
      fn?.(arg);
    } catch (error) {
      console.warn("[plexus] discovery handler failed", error);
    }
  };

  const mountEditor = (el) => {
    if (trackedEditor === el) return;
    trackedEditor = el;
    safe(onEditorMount, el);
  };

  const handle = ({ regionButtons, editors, aliases = [] }) => {
    for (const btn of regionButtons) safe(onRegionButton, btn);
    for (const a of aliases) safe(onAlias, a);
    for (const el of editors) mountEditor(el);
  };

  const observer = new MutationObserverImpl((records) => {
    if (disposed) return;
    try {
      for (const record of records) {
        for (const node of record.addedNodes) {
          handle(classifyAddedNode(node));
          if (onPreview) for (const outer of classifyPreviews(node)) safe(onPreview, outer);
          if (onGalleryButton) for (const btn of classifyGalleryButtons(node)) safe(onGalleryButton, btn);
          if (onSketchLogButton) for (const btn of classifySketchLogButtons(node)) safe(onSketchLogButton, btn);
        }
        if (trackedEditor && record.removedNodes.length && !trackedEditor.isConnected) {
          const gone = trackedEditor;
          trackedEditor = null;
          safe(onEditorUnmount, gone);
        }
      }
    } catch (error) {
      console.warn("[plexus] discovery failed", error);
    }
    safe(onScan);
  });
  observer.observe(root, { childList: true, subtree: true });

  return {
    scanExisting() {
      try {
        const regionButtons = Array.from(root.querySelectorAll(`.${REGION_BUTTON_CLASS}`)).filter((el) => !skipped(el));
        const editors = Array.from(root.querySelectorAll(`${EDITOR_OUTER} .excalidraw`)).filter((el) => !skipped(el) && !el.closest?.(DOCK_SELECTOR));
        const aliases = Array.from(root.querySelectorAll(`a.${ALIAS_CLASS}`)).filter((el) => !skipped(el));
        handle({ regionButtons, editors, aliases });
        if (onPreview) {
          for (const outer of Array.from(root.querySelectorAll(`.${OUTER_CLASS}:not(.full-screen)`))) {
            if (!skipped(outer) && !outer.closest?.(DOCK_SELECTOR)) safe(onPreview, outer);
          }
        }
        if (onGalleryButton) {
          for (const btn of Array.from(root.querySelectorAll(`.${GALLERY_BUTTON_CLASS}`))) if (!skipped(btn)) safe(onGalleryButton, btn);
        }
        if (onSketchLogButton) {
          for (const btn of Array.from(root.querySelectorAll(`.${SKETCH_LOG_BUTTON_CLASS}`))) if (!skipped(btn)) safe(onSketchLogButton, btn);
        }
        safe(onScan);
      } catch (error) {
        console.warn("[plexus] scanExisting failed", error);
      }
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      trackedEditor = null;
    },
  };
}
