// Flip drawing: turns the open drawing over to its notes (the blocks under its `Notes` child). The panel and the
// toggle live in src/view/flip-draw.js. The Alt+Shift+F key is handled with the other canvas keys (src/view/hotkeys.js)
// and goes through actions.flip, which flips a selection when there is one and the drawing when there is not.
import { flipBackOf } from "../model/flip-draw.js";
import { motionOk } from "../host/theme.js";
import { activeDrawingFlip, createDrawingFlip } from "../view/flip-draw.js";

export const id = "flip";
export const group = "Select and view";

export const FLIP_HOTKEY = "Shift+Alt+F";

export function setup(env) {
  if (typeof env.onEditorOpen !== "function" || !env.doc?.createElement) return () => {};
  let flip = null;
  const drop = () => {
    try { flip?.dispose(); } catch (error) { console.warn("[plexus] flip dispose failed", error); }
    flip = null;
  };
  const offOpen = env.onEditorOpen(() => {
    drop();
    flip = createDrawingFlip({
      doc: env.doc,
      host: env.host,
      components: env.api?.ui?.components,
      editor: () => env.editor(),
      toast: (message, opts) => env.toast(message, opts),
      mode: () => flipBackOf(env.settings?.()?.flipBack),
      motion: () => motionOk(env.doc, env.settings?.()?.animation),
    });
  });
  const offClose = env.onEditorClose(drop);
  return () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    drop();
  };
}

export function commands(env) {
  return [
    {
      id: "flip-drawing",
      label: "Flip drawing",
      keywords: ["notes", "back", "turn", "flip", "over"],
      when: "any",
      interactive: true,
      hotkey: FLIP_HOTKEY,
      hint: "Turns the drawing over to its notes",
      run: () => {
        const flip = activeDrawingFlip();
        if (!flip) return env.toast("Open a drawing full-screen first", { kind: "error" });
        return flip.toggle();
      },
    },
  ];
}
