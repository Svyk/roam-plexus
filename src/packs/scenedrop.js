// Scene drop pack: a .excalidraw file dropped on the open drawing is added to it (Shift: without asking) or replaces it.
// setup(env) adds one capture listener on the document. It tests the event first (a drop with one .excalidraw file) and
// asks for the editor last, so it costs nothing for any other drop. The drop hook of the script API runs before anything else.
import { MAX_SCENE_BYTES, planSceneDrop, sceneFileOf } from "../model/scene-drop.js";
import { viewportToScene } from "../model/scene.js";
import { transferFiles, transferTypes, vetoed } from "../host/script-hooks.js";

export const id = "scenedrop";
export const group = "Drawing";

const CHOICES = [
  { id: "add", label: "Add to this drawing" },
  { id: "replace", label: "Replace this drawing" },
  { id: "cancel", label: "Cancel" },
];

export const commands = () => [];

export function setup(env) {
  const doc = env.doc;
  let alive = true;

  const sceneAt = (ed, x, y) => {
    const rect = ed.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    const p = viewportToScene({ x, y, appState: { ...(ed.app?.state ?? {}), offsetLeft: rect.left, offsetTop: rect.top } });
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? p : null;
  };

  const readText = async (file) => {
    try {
      if (typeof file.text === "function") return await file.text();
      const Reader = doc.defaultView?.FileReader;
      if (!Reader) return null;
      return await new Promise((resolve, reject) => {
        const reader = new Reader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(file);
      });
    } catch (error) {
      console.warn("[plexus] scene file read failed", error);
      return null;
    }
  };

  async function handle(ed, file, shift, point) {
    if (file.size > MAX_SCENE_BYTES) return env.toast("That file is over 20 MB");
    let mode = "add";
    if (!shift) {
      const choice = await env.pick({ title: "Dropped drawing file", items: CHOICES });
      if (!choice || choice.id === "cancel") return;
      mode = choice.id;
    }
    if (!alive) return;
    const text = await readText(file);
    if (!alive) return;
    const now = env.editor();
    if (!now || now.app !== ed.app) return;
    const center = mode === "add" && point ? point : env.center(ed.app);
    const plan = text == null ? null : planSceneDrop(text, { mode, center, newId: env.newId });
    if (!plan) return env.toast("That file is not a drawing");
    if (plan.files.length) env.addFiles(ed, plan.files);
    if (!env.apply(ed, mode === "replace" ? "Replace drawing" : "Add dropped drawing", plan.next, { select: plan.select })) return;
    if (plan.skipped) env.toast(`${plan.skipped} image${plan.skipped === 1 ? "" : "s"} could not be restored`);
  }

  const onDrop = (e) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    const types = transferTypes(dt);
    if (!types.includes("Files")) return;
    let list;
    try { list = Array.from(dt.files ?? []); } catch { return; }
    const file = sceneFileOf(list);
    if (!file) return;
    const ed = env.editor();
    if (!ed || typeof ed.el?.contains !== "function" || !ed.el.contains(e.target)) return;
    if (vetoed(env.plexus, "drop", { uid: ed.drawingUid, types, files: transferFiles(dt), text: "" })) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    const point = sceneAt(ed, e.clientX, e.clientY);
    Promise.resolve(handle(ed, file, !!e.shiftKey, point)).catch((error) => {
      console.warn("[plexus] scene drop failed", error);
      env.toast("Could not add that file");
    });
  };

  const off = env.listen(doc, "drop", onDrop, { capture: true });
  return () => { alive = false; off(); };
}
