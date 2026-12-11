// Annotate an image that sits in a Roam block: makes (or reopens) a child drawing of the block, puts the image into it
// at natural size, locked, and starts the pen. The block and its image are never changed. Graph writes happen only
// when this runs, and only the child drawing block and its roam/meta:: attribute are created.
import { META_STRING } from "../model/drawing-options.js";
import { ANNOTATE_PEN } from "../model/file-tools.js";
import {
  annotateAttrString, annotateFileId, annotateImageElement, annotationFor, annotationsOf, imagesIn, readMetaChildren,
} from "../model/annotate-tools.js";

const LOAD_STEP_MS = 50;
const LOAD_STEPS = 100;
const FREEDRAW = { type: "freedraw", customType: null, locked: false, lastActiveTool: null };

const imageLabel = (img) => `Image ${img.index + 1}${img.alt ? `: ${String(img.alt).slice(0, 40)}` : ""}`;

// deps (all optional, test seams): loadImage(url) -> { dataURL, mimeType, width, height } | null,
// sleep(ms), now().
export function createBlockAnnotator(env, deps = {}) {
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => (env.win?.setTimeout ?? setTimeout)(resolve, ms)));
  const now = deps.now ?? (() => Date.now());
  const host = env.host;
  let busy = false;

  const pull = (uid) => { try { return host.pullBlock(uid); } catch { return null; } };

  // The annotation drawings of one block: [{ uid, index }].
  const annotations = (blockUid) => annotationsOf(pull(blockUid)?.children ?? [], (uid) => readMetaChildren(pull, uid));

  async function loadImage(url) {
    if (deps.loadImage) return deps.loadImage(url);
    let blob = null;
    try { blob = await env.api?.file?.get?.({ url }); } catch { blob = null; }
    if (!blob && /^https?:/i.test(url)) {
      try {
        const res = await env.win.fetch(url, { credentials: "omit" });
        if (res.ok) blob = await res.blob();
      } catch { blob = null; }
    }
    if (!blob) return null;
    const dataURL = await new Promise((resolve, reject) => {
      const reader = new env.win.FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsDataURL(blob);
    });
    const size = await new Promise((resolve) => {
      const img = new env.win.Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = dataURL;
    });
    if (!size || !(size.width > 0) || !(size.height > 0)) return null;
    return { dataURL, mimeType: blob.type || "image/png", width: size.width, height: size.height };
  }

  async function waitEditor(uid) {
    for (let i = 0; i < LOAD_STEPS; i += 1) {
      const ed = env.editor();
      if (ed?.drawingUid === uid && ed.app && ed.app.state?.isLoading !== true) return ed;
      await sleep(LOAD_STEP_MS);
    }
    return null;
  }

  async function open(uid) {
    const pub = env.plexus?.();
    if (pub?.whenOpen) {
      try { await pub.whenOpen(uid); return true; } catch (error) { console.warn("[plexus] annotate open failed", error); }
    }
    try { await host.openBlock(uid, { sidebar: false }); return true; } catch (error) {
      console.warn("[plexus] annotate open failed", error);
      return false;
    }
  }

  async function chooseIndex(images, wanted) {
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < images.length) return wanted;
    if (images.length === 1) return 0;
    const chosen = await env.pick({ title: "Which image?", items: images.map((img) => ({ id: String(img.index), label: imageLabel(img) })) });
    return chosen ? Number(chosen.id) : null;
  }

  // run({ blockUid, index }): index is the 0-based image, asked when the block has several and none is given.
  async function run({ blockUid, index } = {}) {
    if (busy) return env.toast("Annotation is opening");
    if (!blockUid || !/^[A-Za-z0-9_-]{9}$/.test(blockUid)) return env.toast("Focus a block with an image first");
    if (env.editor()) return env.toast("Close the open drawing first");
    const block = pull(blockUid);
    if (!block) return env.toast("Could not find that block");
    const images = imagesIn(block.string);
    if (!images.length) return env.toast("That block has no image");
    busy = true;
    let created = null;
    try {
      const at = await chooseIndex(images, index);
      if (at == null) return undefined;
      const image = images[at];
      const found = annotationFor(annotations(blockUid), at);
      if (found) {
        if (!(await open(found.uid))) return env.toast("Could not open the annotation", { kind: "error" });
        return env.toast("Opened the annotation of this image");
      }
      const loaded = await loadImage(image.url);
      if (!loaded) return env.toast("Could not read that image", { kind: "error" });
      const made = await host.createDrawing({ parentUid: blockUid, order: "last" });
      if (!made?.uid) return env.toast("Could not create the drawing", { kind: "error" });
      created = made.uid;
      const metaUid = await host.createBlock({ parentUid: created, order: "last", string: META_STRING, open: false });
      await host.createBlock({ parentUid: metaUid, order: "last", string: annotateAttrString(at) });
      if (!(await open(created))) throw new Error("open failed");
      const ed = await waitEditor(created);
      if (!ed) throw new Error("editor did not load");
      const fileId = annotateFileId(blockUid, at);
      const element = annotateImageElement({
        url: image.url, fileId, width: loaded.width, height: loaded.height, id: env.newId(),
        source: { blockUid, index: at },
      });
      if (!element || !env.addFiles(ed, [{ id: fileId, dataURL: loaded.dataURL, mimeType: loaded.mimeType, created: now() }])) throw new Error("image not added");
      if (env.insert(ed, "Annotate image", [element], { select: false }) === false) throw new Error("image not written");
      created = null;
      try { ed.app.scrollToContent?.([element], { fitToViewport: true, animate: false }); } catch { /* the view stays where it is */ }
      env.setAppState(ed, {
        activeTool: { ...FREEDRAW },
        currentItemStrokeColor: ANNOTATE_PEN.color, currentItemStrokeWidth: ANNOTATE_PEN.strokeWidth, currentItemOpacity: ANNOTATE_PEN.opacity,
      });
      env.toast("Draw on the image, then close the drawing");
      return undefined;
    } catch (error) {
      console.warn("[plexus] annotate image failed", error);
      env.toast("Could not annotate that image", { kind: "error" });
      if (created) {
        try { await host.deleteBlock(created); } catch (cleanup) { console.warn("[plexus] annotate cleanup failed", cleanup); }
      }
      return undefined;
    } finally {
      busy = false;
    }
  }

  return { run, annotations };
}
