// Flip drawing: turns the open drawing over to its notes (the blocks under its `Notes` child). The panel and the
// toggle live in src/view/flip-draw.js. The Alt+Shift+F key is handled with the other canvas keys (src/view/hotkeys.js)
// and goes through actions.flip, which flips a selection when there is one and the drawing when there is not.
import { openOnDrawing } from "../model/back-uses.js";
import { findChildDrawing, flipBackOf, isInternalChild, notesOwner } from "../model/flip-draw.js";
import { isDrawingString } from "../model/nesting.js";
import { motionOk } from "../host/theme.js";
import { activeDrawingFlip, createDrawingFlip } from "../view/flip-draw.js";

export const id = "flip";
export const group = "Select and view";

export const FLIP_HOTKEY = "Shift+Alt+F";

const FRONT_WIDTH = 480;
const LINEAGE_CAP = 12;
const RENDER_WAIT_MS = 1500;
const FLIP_WAIT_MS = 3000;
const POLL_MS = 50;

const delay = (ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); t?.unref?.(); });

// The block the command works on: the focused block, else the page or block open in the main window.
async function targetUid(env, ctx) {
  let uid = ctx?.focusedUid || null;
  if (!uid) { try { uid = env.api?.ui?.getFocusedBlock?.()?.["block-uid"] ?? null; } catch { uid = null; } }
  if (!uid) { try { uid = (await env.api?.ui?.mainWindow?.getOpenPageOrBlockUid?.()) ?? null; } catch { uid = null; } }
  return typeof uid === "string" && uid ? uid : null;
}

// The nearest drawing above uid, so a command run inside a drawing's Notes, Name::, roam/meta:: or plexus-* container
// opens that drawing instead of nesting a new one there. flipTo is the block to turn the drawing over to, or null.
export function drawingAbove(uid, host, { mode = "notes" } = {}) {
  const pull = (u) => { try { return host?.pullBlock?.(u) ?? null; } catch { return null; } };
  const parentOf = (u) => {
    try {
      if (typeof host?.parentOf === "function") return host.parentOf(u) ?? null;
      const info = host?.blockInfo?.(u);
      return info?.parentUid ? { uid: info.parentUid, isPage: !!info.parentIsPage } : null;
    } catch { return null; }
  };
  let child = uid;
  for (let up = parentOf(uid), i = 0; up && i < LINEAGE_CAP; up = parentOf(up.uid), i++) {
    if (up.isPage) return null;
    if (isDrawingString(pull(up.uid)?.string)) {
      const drawingUid = up.uid;
      if (notesOwner(uid, { parentOf, pullBlock: pull })) return { drawingUid, flipTo: uid };
      // "All children" shows every non-internal child on the back, so the block can be found there too.
      const top = pull(child);
      const flipTo = mode === "all" && top && !isInternalChild(top.string) ? uid : null;
      return { drawingUid, flipTo };
    }
    child = up.uid;
  }
  return null;
}

// Best effort: wait until Roam has drawn the new drawing block, so opening it uses its own full-screen icon instead of
// navigating the main window away from the user's page.
async function waitRendered(doc, uid, ms = RENDER_WAIT_MS) {
  if (typeof doc?.querySelectorAll !== "function") return false;
  const end = Date.now() + ms;
  for (;;) {
    try {
      for (const el of doc.querySelectorAll('[id^="block-input-"]')) {
        if (String(el.id ?? "").endsWith(uid) && el.querySelector?.(".excalidraw-container, .excalidraw-outer-container")) return true;
      }
    } catch { return false; }
    if (Date.now() >= end) return false;
    await delay(POLL_MS);
  }
}

// Opens the drawing full-screen. whenOpen waits for the editor; open() and openBlock only show the block, so they are
// fallbacks. With flipTo, the drawing is then turned over and scrolled to that block.
export async function openDrawingFull(env, uid, { flipTo = null } = {}) {
  const pub = env.plexus?.();
  let opened = false;
  if (typeof pub?.whenOpen === "function") {
    try { await pub.whenOpen(uid); opened = true; } catch (error) { console.warn("[plexus] flip open drawing failed", error); }
  }
  if (!opened) {
    try {
      if (typeof pub?.open === "function") { await pub.open(uid); opened = true; }
      else if (typeof env.host?.openBlock === "function") { await env.host.openBlock(uid); opened = true; }
    } catch (error) { console.warn("[plexus] flip open drawing failed", error); }
  }
  if (!opened) {
    env.toast("Could not open the drawing", { kind: "error" });
    return false;
  }
  if (!flipTo) return true;
  const end = Date.now() + FLIP_WAIT_MS;
  for (;;) {
    const flip = activeDrawingFlip();
    if (flip && flip.drawingUid === uid) {
      if (!flip.isFlipped()) await flip.open({ scrollTo: flipTo });
      else await flip.scrollTo?.(flipTo);
      return true;
    }
    if (Date.now() >= end) return true;
    await delay(POLL_MS);
  }
}

// One pull watch on a block's children for the drawing back. Returns the remover.
export function pullWatcher(api) {
  return (uid, pattern, onChange) => {
    const data = api?.data;
    if (typeof data?.addPullWatch !== "function") return () => {};
    const ident = `[:block/uid "${String(uid).replace(/["\\]/g, "")}"]`;
    const handler = () => { onChange(); };
    data.addPullWatch(pattern, ident, handler);
    return () => { try { data.removePullWatch(pattern, ident, handler); } catch (error) { console.warn("[plexus] flip unwatch failed", error); } };
  };
}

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
      watchChildren: pullWatcher(env.api),
      thumbnail: (uid) => env.plexus?.()?.thumbnail?.(uid, { maxWidth: FRONT_WIDTH, render: true }),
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
    {
      id: "open-on-drawing",
      label: "Open on its drawing",
      keywords: ["back", "front", "card", "drawing", "notes", "find"],
      when: "any",
      hint: "Opens this block on the drawing that shows it",
      run: (ctx) => {
        let uid = ctx?.focusedUid || null;
        if (!uid) { try { uid = env.api?.ui?.getFocusedBlock?.()?.["block-uid"] ?? null; } catch { uid = null; } }
        if (!uid || !openOnDrawing(uid)) return env.toast("This block is not on a drawing");
        return true;
      },
    },
    {
      id: "flip-to-drawing",
      label: "Flip note to drawing",
      keywords: ["back", "card", "visual", "sketch", "convert", "draw", "flip"],
      when: "any",
      hint: "Opens or creates a drawing on this block or page",
      run: async (ctx) => {
        // A drawing open full-screen turns over (or back) whatever block was focused before.
        const flip = activeDrawingFlip();
        if (flip) return flip.toggle();
        const uid = await targetUid(env, ctx);
        if (!uid) return env.toast("Focus a block or open a page first");
        let block = null;
        try { block = env.host?.pullBlock?.(uid) ?? null; } catch { block = null; }
        if (block && isDrawingString(block.string)) return openDrawingFull(env, uid);
        const above = drawingAbove(uid, env.host, { mode: flipBackOf(env.settings?.()?.flipBack) });
        if (above) return openDrawingFull(env, above.drawingUid, { flipTo: above.flipTo });
        const child = findChildDrawing(block?.children);
        if (child) return openDrawingFull(env, child.uid);
        // A card or back on some drawing: open it there.
        if (openOnDrawing(uid)) return true;
        let made = null;
        try {
          const pub = env.plexus?.();
          const args = { parentUid: uid, order: "last" };
          made = typeof pub?.create === "function" ? await pub.create(args) : await env.host?.createDrawing?.(args);
        } catch (error) {
          console.warn("[plexus] flip note to drawing failed", error);
          made = null;
        }
        if (!made?.uid) {
          env.toast("Could not create a drawing", { kind: "error" });
          return false;
        }
        env.toast("Created a drawing for this note");
        await waitRendered(env.doc, made.uid);
        await openDrawingFull(env, made.uid);
        return true;
      },
    },
  ];
}
