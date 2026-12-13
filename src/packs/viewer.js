// Viewer pack: quick look at a drawing embed, embed display options, "embed latest drawing" and "open drawing from image".
// The picture and its tools live in view/regionref.js and view/lightbox.js; this pack finds the embed the user means
// (focused, else under the pointer) and sends it a plexus:quicklook or plexus:embedoptions event.
// Graph writes: only "Embed latest drawing", which appends one block reference to the block the user is editing.
// setup(env) adds one capture click listener on the document; it returns at once unless Cmd or Ctrl is down on an image.
import { exportSourceUid, latestDrawings } from "../model/embeds.js";
import { pngSize } from "../model/viewer-tools.js";
import { pickRenderScale } from "../model/refdisplay.js";
import { createLightbox } from "../view/lightbox.js";

export const id = "viewer";
export const group = "Embeds";

const REGION = ".plexus-regionref";
const LATEST_QUERY = '[:find ?u ?t :where [?b :block/string ?s] [?b :block/uid ?u] [?b :edit/time ?t] (or [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [(clojure.string/starts-with? ?s "{{excalidraw}}")])]';
const CHAIN_PATTERN = "[:block/string {:block/_children [:block/uid :block/string {:block/_children [:block/uid :block/string]}]}]";
const LAST = 5;

const lastAnswers = new Map();

const one = (v) => (Array.isArray(v) ? v[0] : v);

// The embed on the page the user means: the focused one, else the one under the pointer.
export function targetEmbed(doc) {
  try {
    const active = doc?.activeElement?.closest?.(REGION);
    if (active) return active;
    return doc?.querySelector?.(`${REGION}:hover`) ?? null;
  } catch { return null; }
}

function sendTo(env, node, type, detail) {
  const Ctor = env.win?.CustomEvent ?? globalThis.CustomEvent;
  node.dispatchEvent(new Ctor(type, { detail }));
}

function focusedBlockUid(env) {
  try { return one(env.api?.ui?.getFocusedBlock?.())?.["block-uid"] ?? null; } catch { return null; }
}

// The drawing an exported image block belongs to, or null when the block is not Plexus's export image.
export function sourceOfImageBlock(env, uid) {
  if (!uid) return null;
  let raw = null;
  try { raw = env.api?.data?.pull?.(CHAIN_PATTERN, [":block/uid", uid]); } catch { raw = null; }
  if (!raw) return null;
  const parent = one(raw[":block/_children"]);
  const grand = one(parent?.[":block/_children"]);
  return exportSourceUid({
    imageString: raw[":block/string"], parentString: parent?.[":block/string"],
    grandparentString: grand?.[":block/string"], grandparentUid: grand?.[":block/uid"],
  });
}

async function openDrawing(env, uid) {
  const plexus = env.plexus?.();
  if (plexus?.open) return plexus.open(uid);
  if (env.host?.openBlock) return env.host.openBlock(uid);
  return env.api?.ui?.mainWindow?.openBlock?.({ block: { uid } });
}

const stamp = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

let editorLook = null;

// VIEWB-7: the scale of the sharper export a quick look loads after zooming in: sharp at 150% of the screen width on
// this screen's pixel ratio. 2x (what it always loaded) on ordinary screens; 3x only on high-density ones that need it.
export function sharpScale({ naturalWidth, viewWidth, dpr } = {}) {
  const ratio = Number(dpr) > 0 ? Number(dpr) : 1;
  if (ratio < 2) return 2;
  const shown = Number(viewWidth) > 0 ? Number(viewWidth) * 1.5 : Number(naturalWidth) * 2;
  return Math.max(2, pickRenderScale({ displayWidth: shown, dpr: ratio, naturalWidth }));
}

// Quick look at the drawing open full-screen. The picture is an in-memory export (nothing is written to the graph);
// a 2x export replaces it after 150% zoom. Resolves false when there is nothing to show.
async function lookAtEditor(env, ed) {
  const scene = env.plexus?.()?.scene?.(ed.drawingUid);
  if (!scene?.exportPng) return false;
  const urls = [];
  const grab = async (scale) => {
    const blob = await scene.exportPng(null, { scale });
    if (!blob) return null;
    const size = pngSize(new Uint8Array(await blob.slice(0, 24).arrayBuffer()), scale);
    if (!size) return null;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return { url, w: size.w, h: size.h };
  };
  const first = await grab(1);
  if (!first) return false;
  if (!editorLook) editorLook = createLightbox({ doc: env.doc });
  let title = "";
  try { title = env.host?.labelSource?.(ed.drawingUid)?.pageTitle ?? ""; } catch { title = ""; }
  editorLook.open({
    ...first, title: title || "Drawing",
    loadSharp: () => grab(sharpScale({ naturalWidth: first.w, viewWidth: env.win?.innerWidth, dpr: env.win?.devicePixelRatio })).catch((error) => { console.warn("[plexus] sharper export failed", error); return null; }),
    onClose: () => { for (const u of urls.splice(0)) { try { URL.revokeObjectURL(u); } catch { /* already released */ } } },
  });
  return true;
}

export function setup(env) {
  const doc = env.doc;
  if (!doc?.addEventListener) return () => {};
  const onClick = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    const target = e.target;
    if (!target || String(target.tagName).toUpperCase() !== "IMG") return;
    try {
      if (target.closest?.(`${REGION}, .plexus-portal`)) return;
      const blockUid = env.host?.blockUidFromNode?.(target);
      const source = sourceOfImageBlock(env, blockUid);
      if (!source) return;
      e.preventDefault();
      e.stopPropagation();
      void openDrawing(env, source).catch((error) => console.warn("[plexus] open drawing from image failed", error));
    } catch (error) { console.warn("[plexus] image click failed", error); }
  };
  const off = env.listen(doc, "click", onClick, true);
  return () => {
    try { off?.(); } catch { /* already removed */ }
    try { editorLook?.dispose(); } catch { /* already closed */ }
    editorLook = null;
  };
}

export function commands(env) {
  return [
    {
      id: "quicklook",
      label: "Quick look at drawing…",
      keywords: ["viewer", "preview", "zoom", "lightbox", "space"],
      when: "any",
      hint: "Opens the embed under the pointer in a read-only viewer",
      interactive: true,
      run: async () => {
        if (env.scripted()) return env.toast("Quick look needs a person at the screen");
        const node = targetEmbed(env.doc);
        if (!node) {
          const ed = env.editor();
          if (ed?.drawingUid) {
            const shown = await lookAtEditor(env, ed).catch((error) => { console.warn("[plexus] quick look failed", error); return false; });
            if (!shown) env.toast("Could not show this drawing", { kind: "error" });
            return;
          }
          return env.toast("Hover or Tab to a drawing on the page first");
        }
        const answer = await env.form({
          title: "Quick look",
          fields: [{ key: "show", type: "select", label: "Show", value: lastAnswers.get("show") ?? "whole", options: [{ value: "whole", label: "Whole drawing" }, { value: "region", label: "This region" }] }],
          submitLabel: "Open",
        });
        if (!answer) return;
        lastAnswers.set("show", answer.show === "region" ? "region" : "whole");
        sendTo(env, node, "plexus:quicklook", { whole: answer.show !== "region" });
      },
    },
    {
      id: "embed-options",
      label: "Embed display options…",
      keywords: ["frame", "padding", "region", "whole", "show", "resize"],
      when: "any",
      hint: "Chooses what an embed on the page shows",
      interactive: true,
      run: () => {
        if (env.scripted()) return env.toast("Embed options need a person at the screen");
        const node = targetEmbed(env.doc);
        if (!node) return env.toast("Hover or Tab to a drawing on the page first");
        sendTo(env, node, "plexus:embedoptions", {});
      },
    },
    {
      id: "embed-latest",
      label: "Embed latest drawing…",
      keywords: ["recent", "last edited", "insert", "reference"],
      when: "any",
      hint: "Adds a reference to a recently edited drawing",
      run: async () => {
        const blockUid = focusedBlockUid(env);
        if (!blockUid) return env.toast("Click into a block first");
        let rows = [];
        try { rows = env.api?.data?.q?.(LATEST_QUERY) ?? []; } catch (error) { console.warn("[plexus] latest drawings failed", error); }
        const latest = latestDrawings(rows, LAST);
        if (!latest.length) return env.toast("No drawings found");
        const options = latest.map((d) => {
          let title = "";
          try { title = env.host?.labelSource?.(d.uid)?.pageTitle ?? ""; } catch { title = ""; }
          return { value: d.uid, label: `${title || "Drawing"} · ${d.time ? stamp(d.time) : "no date"}` };
        });
        const answer = await env.form({
          title: "Embed latest drawing",
          fields: [{ key: "uid", type: "select", label: "Drawing", value: options[0].value, options }],
          submitLabel: "Embed",
        });
        if (!answer) return;
        const uid = options.some((o) => o.value === answer.uid) ? answer.uid : options[0].value;
        let current = "";
        try { current = env.host?.pullBlock?.(blockUid)?.string ?? ""; } catch { current = ""; }
        const next = current.trim() ? `${current.replace(/\s+$/, "")} ((${uid}))` : `((${uid}))`;
        try {
          await env.api.data.block.update({ block: { uid: blockUid, string: next } });
        } catch (error) {
          console.warn("[plexus] embed latest failed", error);
          env.toast("Could not add the reference", { kind: "error" });
        }
      },
    },
    {
      id: "open-from-image",
      label: "Open drawing from image",
      keywords: ["export", "source", "image block", "png"],
      when: "any",
      hint: "Opens the drawing behind the exported image you are in",
      run: async () => {
        if (env.scripted()) return env.toast("Opening a drawing needs a person at the screen");
        const blockUid = focusedBlockUid(env);
        if (!blockUid) return env.toast("Click into the exported image block first");
        const source = sourceOfImageBlock(env, blockUid);
        if (!source) return env.toast("This image is not a Plexus export image");
        await openDrawing(env, source);
      },
    },
  ];
}
