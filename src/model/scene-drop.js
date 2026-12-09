// Dropping a .excalidraw file on the open drawing. Pure: the pack reads the file and writes the scene.
import { bump } from "./elements.js";
import { importElements } from "./import-scene.js";
import { liveElements } from "./scene.js";

export const MAX_SCENE_BYTES = 20 * 1024 * 1024;

const SCENE_NAME = /\.excalidraw$/i;

// True for a file the browser describes as an Excalidraw scene by its extension.
export const isSceneFile = (file) => !!file && SCENE_NAME.test(String(file.name ?? ""));

// The one file this drop is about: the drop must hold exactly one file and it must be a scene. Else null.
export function sceneFileOf(files) {
  const list = Array.isArray(files) ? files : Array.from(files ?? []);
  return list.length === 1 && isSceneFile(list[0]) ? list[0] : null;
}

// What the drop does with the scene text, as one write.
//   mode "add": the file's elements join the drawing with fresh ids, centred on `center` (the drop point); they end up selected.
//   mode "replace": the drawing's elements are marked deleted and the file's take their place, centred on `center`.
// Returns { next, select, files, skipped, count } or null when the text is not a scene or holds nothing.
export function planSceneDrop(text, { mode = "add", center, newId } = {}) {
  const made = importElements(text, { newId, center });
  if (!made || !made.elements.length) return null;
  const incoming = made.elements;
  const next = mode === "replace"
    ? (current) => [...current.map((el) => (!el || el.isDeleted ? el : bump(el, { isDeleted: true }))), ...incoming]
    : (current) => [...current, ...incoming];
  return {
    next,
    select: incoming.filter((el) => !el.containerId).map((el) => el.id),
    files: made.files,
    skipped: made.skipped,
    count: liveElements(incoming).length,
  };
}
