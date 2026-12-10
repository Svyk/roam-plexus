// Formula pictures in an open drawing: staging a rendered SVG as an editor file (uploaded to Roam when it can be), a
// session cache of drawn pictures per editor, and the theme follow: when the drawing's theme differs from the theme a
// formula was drawn for, its picture is swapped for the one drawn in that theme's ink, in place and without an undo step.
import { bump, replaceById } from "../model/elements.js";
import { formulasOffTheme, svgSize, texOf, texPictureKey, themeTexPatch } from "../model/extras-tex.js";
import { dataURLToBytes, parseUploadResult } from "../model/file-tools.js";
import { svgDataURLFromText } from "../model/image-tools.js";
import { inkFor } from "../model/tex-ink.js";

const caches = new WeakMap();
const filesOf = (app) => app?.files ?? app?.getFiles?.() ?? {};

// app -> Map(key -> { fileId, url, size, renderer }). Lives as long as the editor.
export function pictureCache(app) {
  let map = caches.get(app);
  if (!map) { map = new Map(); caches.set(app, map); }
  return map;
}

// A cached picture whose file the editor still holds, or null.
export function cachedPicture(app, key) {
  if (!app || typeof app !== "object") return null;
  const hit = caches.get(app)?.get(key);
  return hit && filesOf(app)[hit.fileId] ? hit : null;
}

export function rememberPicture(app, key, picture) {
  if (!app || typeof app !== "object" || !picture?.fileId) return;
  const map = pictureCache(app);
  if (map.size > 500) map.delete(map.keys().next().value);
  map.set(key, picture);
}

// Roam's address for an uploaded copy of the SVG, or null when the upload is not possible or failed.
export async function uploadSvg(env, svg, win = env.win) {
  const send = env.api?.file?.upload;
  if (typeof send !== "function") return null;
  const decoded = dataURLToBytes(svgDataURLFromText(svg));
  const FileCtor = win?.File ?? globalThis.File;
  if (!decoded || typeof FileCtor !== "function") return null;
  try {
    return parseUploadResult(await send.call(env.api.file, { file: new FileCtor([decoded.bytes], "formula.svg", { type: "image/svg+xml" }), toast: { hide: true } }))?.url ?? null;
  } catch (error) {
    console.warn("[plexus] formula upload failed", error);
    return null;
  }
}

// The SVG as a new editor file: { fileId, size, url }. Throws an Error with a short message.
export async function stageSvg(env, ed, svg, { win = env.win, upload = true } = {}) {
  const size = svgSize(svg);
  if (!size) throw new Error("Could not draw that formula");
  const url = upload ? await uploadSvg(env, svg, win) : null;
  const fileId = env.newId();
  if (!env.addFiles(ed, [{ id: fileId, dataURL: svgDataURLFromText(svg), mimeType: "image/svg+xml", created: Date.now() }])) throw new Error("Could not add the formula image");
  return { fileId, size, url };
}

// Theme follow for formula images. engineFor(prefer) returns a tex-engine that never asks; fetchFile(url) resolves
// { dataURL, mimeType } for a stored upload.
export function createTexThemeSync(env, { engineFor, fetchFile, win = env.win } = {}) {
  const runs = new WeakMap();

  // The picture of one formula for `theme`: from this session, from its stored upload, or drawn now. Null when none.
  const pictureFor = async (ed, el, theme) => {
    const t = texOf(el);
    const ink = inkFor(t.color, theme);
    const stored = t.renderer ?? "extras";
    const engine = engineFor(stored);
    for (const r of [stored, engine.id]) {
      const hit = r ? cachedPicture(ed.app, texPictureKey(t, ink, r)) : null;
      if (hit) return hit;
    }
    const url = t.urls[theme];
    if (url && t.width && t.height && typeof fetchFile === "function") {
      try {
        const got = await fetchFile(url);
        if (got?.dataURL) {
          const fileId = env.newId();
          if (env.addFiles(ed, [{ id: fileId, dataURL: got.dataURL, mimeType: got.mimeType || "image/svg+xml", created: Date.now() }])) {
            const pic = { fileId, url, size: { width: t.width, height: t.height }, renderer: stored };
            rememberPicture(ed.app, texPictureKey(t, ink, stored), pic);
            return pic;
          }
        }
      } catch (error) { console.warn("[plexus] stored formula picture failed", error); }
    }
    if (!engine.available()) return null;
    try {
      const got = await engine.render(t.tex, { display: t.display, color: t.color, fontSize: t.fontSize, theme });
      const staged = await stageSvg(env, ed, got.svg, { win });
      const pic = { ...staged, renderer: got.renderer };
      rememberPicture(ed.app, texPictureKey(t, ink, got.renderer), pic);
      return pic;
    } catch (error) {
      console.warn("[plexus] formula theme redraw failed", error);
      return null;
    }
  };

  // Swaps every formula drawn for another theme. One quiet write; nothing when nothing changed. Resolves the count.
  const sync = async (ed, theme) => {
    if (!ed?.app) return 0;
    const targets = formulasOffTheme(env.all(ed.app), theme);
    if (!targets.length) return 0;
    const mine = (runs.get(ed.app) ?? 0) + 1;
    runs.set(ed.app, mine);
    // The picture on screen now stays reachable for the flip back.
    for (const el of targets) {
      const t = texOf(el);
      if (filesOf(ed.app)[el.fileId]) {
        rememberPicture(ed.app, texPictureKey(t, inkFor(t.color, t.theme), t.renderer ?? "extras"), {
          fileId: el.fileId, url: typeof el.customData?.firebaseUrl === "string" ? el.customData.firebaseUrl : null,
          size: { width: t.width ?? el.width, height: t.height ?? el.height }, renderer: t.renderer ?? "extras",
        });
      }
    }
    const pics = await Promise.all(targets.map((el) => pictureFor(ed, el, theme)));
    if (runs.get(ed.app) !== mine) return 0;
    if (env.editor?.()?.app !== ed.app) return 0;
    if ((ed.app.state?.theme === "dark" ? "dark" : "light") !== theme) return 0;
    const patches = new Map();
    targets.forEach((el, i) => { if (pics[i]) patches.set(el.id, { pic: pics[i], fileId: el.fileId }); });
    if (!patches.size) return 0;
    const changes = (current) => {
      const out = new Map();
      for (const el of current) {
        const p = patches.get(el.id);
        if (!p || el.isDeleted || el.fileId !== p.fileId) continue;
        const patch = themeTexPatch(el, { fileId: p.pic.fileId, size: p.pic.size, theme, url: p.pic.url, renderer: p.pic.renderer });
        if (patch) out.set(el.id, bump(el, patch));
      }
      return out;
    };
    // Nothing left to swap (deleted or edited meanwhile): no write at all.
    if (!changes(env.all(ed.app)).size) return 0;
    let changed = 0;
    const ok = env.apply(ed, "Formulas follow the theme", (current) => {
      const out = changes(current);
      changed = out.size;
      return replaceById(current, out);
    }, { undo: false });
    return ok ? changed : 0;
  };

  return { sync, pictureFor };
}
