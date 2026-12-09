// Images pack: copy, size, colour and frame fitting for image elements. Pure logic lives in model/image-tools.js.
import { bump, isFrameLike, replaceById } from "../model/elements.js";
import {
  MAX_REPLACE_BYTES, duplicateImage, fitIntoFramePatch, imageMimeOf, invertPixels, isEditableImage, isSvgDataURL,
  liveTargets, naturalSizeOf, originalSizePatch, replacePatch, restoreRatioPatch, svgDataURLFromText, svgTextFromDataURL,
  toggleSvgInvert,
} from "../model/image-tools.js";

export const id = "images";
export const group = "Images";

const HINT = "Select an image first";
const UNREADABLE = "Could not read that image";
const NO_FILE = "Could not add the image file";

const filesOf = (ed) => ed?.app?.files ?? ed?.app?.getFiles?.() ?? {};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Real-browser wrappers. Tests inject their own through the second argument of commands().
export function loadSizeIn(win) {
  return (dataURL) => new Promise((resolve, reject) => {
    const Img = win?.Image;
    if (!Img) { reject(new Error("No image loader")); return; }
    const img = new Img();
    img.onload = () => {
      const size = { width: img.naturalWidth, height: img.naturalHeight };
      if (size.width > 0 && size.height > 0) resolve(size);
      else reject(new Error("Empty image"));
    };
    img.onerror = () => reject(new Error("Image failed to load"));
    img.src = dataURL;
  });
}

export function invertRasterIn(doc, win) {
  return async (dataURL) => {
    const size = await loadSizeIn(win)(dataURL);
    const img = new win.Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error("Image failed to load")); img.src = dataURL; });
    const canvas = doc.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, size.width, size.height);
    pixels.data.set(invertPixels(pixels.data));
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png");
  };
}

const IMAGE_ACCEPT = ".png,.jpg,.jpeg,.gif,.webp,.svg,image/png,image/jpeg,image/gif,image/webp,image/svg+xml";

// accept "" shows every file; the default is the image types.
export function pickImageFileIn(doc, accept = IMAGE_ACCEPT) {
  const win = doc?.defaultView;
  return new Promise((resolve) => {
    if (!doc?.createElement || !doc.body) { resolve(null); return; }
    const input = doc.createElement("input");
    input.type = "file";
    if (accept) input.accept = accept;
    input.style.display = "none";
    let done = false;
    let timer = null;
    const onFocus = () => { timer = setTimeout(() => finish(input.files?.[0] ?? null), 1000); };
    const finish = (file) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { win?.removeEventListener?.("focus", onFocus); } catch { /* window gone */ }
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => finish(null));
    try { win?.addEventListener?.("focus", onFocus, { once: true }); } catch { /* no window */ }
    doc.body.append(input);
    input.click();
  });
}

export function readDataURLIn(win) {
  return (file) => new Promise((resolve, reject) => {
    const Reader = win?.FileReader ?? globalThis.FileReader;
    const reader = new Reader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function withMime(dataURL, mime) {
  const comma = dataURL.indexOf(",");
  if (comma < 0) return null;
  if (dataURL.slice(0, comma).toLowerCase().startsWith(`data:${mime}`)) return dataURL;
  return `data:${mime};base64,${dataURL.slice(comma + 1)}`;
}

export function commands(env, deps = {}) {
  const loadSize = deps.loadSize ?? ((dataURL) => loadSizeIn(env.win)(dataURL));
  const invertRaster = deps.invertRaster ?? ((dataURL) => invertRasterIn(env.doc, env.win)(dataURL));
  const pickFile = deps.pickFile ?? (() => pickImageFileIn(env.doc));
  const readDataURL = deps.readDataURL ?? ((file) => readDataURLIn(env.win)(file));

  const targets = (editor) => env.selected(editor.app, { groups: true, boundText: false }).filter(isEditableImage);

  // Loads the natural size of every selected image that has no crop. null (after a toast) when one cannot be read.
  async function naturalSizes(editor, images) {
    const files = filesOf(editor);
    const sizes = new Map();
    for (const el of images) {
      if (naturalSizeOf(el) || sizes.has(el.fileId)) continue;
      const dataURL = files[el.fileId]?.dataURL;
      if (!dataURL) { env.toast(UNREADABLE); return null; }
      try { sizes.set(el.fileId, await loadSize(dataURL)); } catch { env.toast(UNREADABLE); return null; }
    }
    return sizes;
  }

  const resizeRow = (rowId, label, keywords, patchOf, hint) => ({
    id: rowId,
    label,
    keywords,
    when: { min: 1, types: ["image"] },
    hint,
    run: async () => {
      const editor = env.need();
      if (!editor) return;
      const images = targets(editor);
      if (!images.length) return env.toast(HINT);
      const sizes = await naturalSizes(editor, images);
      if (!sizes) return;
      const ids = images.map((el) => el.id);
      // The scene is read again here: it may have changed while the sizes were loading.
      env.apply(editor, label, (current) => {
        const changed = new Map();
        for (const el of liveTargets(current, ids)) {
          const patch = patchOf(el, sizes.get(el.fileId));
          if (patch) changed.set(el.id, bump(el, patch));
        }
        return replaceById(current, changed);
      }, { select: ids });
    },
  });

  return [
    {
      id: "duplicate",
      label: "Duplicate image as copy",
      keywords: ["copy", "clone", "image file"],
      when: { min: 1, types: ["image"] }, hint: "Makes a separate copy of the image file",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const images = targets(editor);
        if (!images.length) return env.toast(HINT);
        const files = filesOf(editor);
        const newFiles = [];
        const copies = [];
        let missing = 0;
        for (const el of images) {
          const file = files[el.fileId];
          if (!file?.dataURL) { missing += 1; continue; }
          const fileId = env.newId();
          newFiles.push({ id: fileId, dataURL: file.dataURL, mimeType: file.mimeType, created: Date.now() });
          copies.push(duplicateImage(el, { id: env.newId(), fileId }));
        }
        if (!copies.length) return env.toast(UNREADABLE);
        if (!env.addFiles(editor, newFiles)) return env.toast(NO_FILE);
        env.insert(editor, "Duplicate image as copy", copies);
        if (missing) env.toast(`${plural(missing, "image")} had no file to copy`);
      },
    },
    resizeRow("original-size", "Image to original size", ["natural", "100%", "pixels", "reset size"], originalSizePatch, "Sets the image back to its own pixel size"),
    resizeRow("restore-ratio", "Restore image proportions", ["aspect", "ratio", "stretch", "unsquash"], (el, loaded) => restoreRatioPatch(el, loaded), "Undoes stretching and keeps the width"),
    {
      id: "invert",
      label: "Invert image colours",
      keywords: ["negative", "dark mode", "reverse colours", "svg"],
      when: { min: 1, types: ["image"] }, hint: "Flips the colours of the selected images",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const images = targets(editor);
        if (!images.length) return env.toast(HINT);
        const files = filesOf(editor);
        const made = new Map();
        for (const el of images) {
          if (made.has(el.fileId)) continue;
          const file = files[el.fileId];
          if (!file?.dataURL) { env.toast(UNREADABLE); return; }
          let dataURL = null;
          let mimeType = "image/png";
          if (isSvgDataURL(file.dataURL) || file.mimeType === "image/svg+xml") {
            const flipped = toggleSvgInvert(svgTextFromDataURL(file.dataURL));
            if (flipped) { dataURL = svgDataURLFromText(flipped); mimeType = "image/svg+xml"; }
          } else {
            try { dataURL = await invertRaster(file.dataURL); } catch { dataURL = null; }
          }
          if (!dataURL) { env.toast(UNREADABLE); return; }
          made.set(el.fileId, { id: env.newId(), dataURL, mimeType, created: Date.now() });
        }
        if (!env.addFiles(editor, [...made.values()])) return env.toast(NO_FILE);
        const ids = images.map((el) => el.id);
        env.apply(editor, "Invert image colours", (current) => {
          const changed = new Map();
          for (const el of liveTargets(current, ids)) {
            const next = made.get(el.fileId);
            if (next) changed.set(el.id, bump(el, { fileId: next.id }));
          }
          return replaceById(current, changed);
        }, { select: ids });
      },
    },
    {
      id: "replace",
      label: "Replace image…",
      keywords: ["swap", "new picture", "file", "upload"],
      when: { min: 1, types: ["image"] }, hint: "Swaps the picture and keeps the size and place",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        if (env.scripted?.()) return env.toast("Replace image needs a file picker");
        const images = targets(editor);
        if (!images.length) return env.toast(HINT);
        if (images.length > 1) return env.toast("Select one image to replace");
        const target = images[0];
        const file = await pickFile();
        if (!file) return;
        if (file.size > MAX_REPLACE_BYTES) return env.toast("That image is over 4 MB");
        const mime = imageMimeOf(file);
        if (!mime) return env.toast("Pick a png, jpeg, gif, webp or svg image");
        let dataURL;
        let size;
        try {
          dataURL = withMime(await readDataURL(file), mime);
          size = dataURL ? await loadSize(dataURL) : null;
        } catch { size = null; }
        if (!size) return env.toast(UNREADABLE);
        const fileId = env.newId();
        if (!env.addFiles(editor, [{ id: fileId, dataURL, mimeType: mime, created: Date.now() }])) return env.toast(NO_FILE);
        env.apply(editor, "Replace image", (current) => {
          const changed = new Map();
          for (const el of liveTargets(current, [target.id])) {
            const patch = replacePatch(el, { fileId, ...size });
            if (patch) changed.set(el.id, bump(el, patch));
          }
          return replaceById(current, changed);
        }, { select: [target.id] });
      },
    },
    {
      id: "fit-frame",
      label: "Fit image to frame",
      keywords: ["frame", "scale", "contain", "padding"],
      when: { min: 1, types: ["image"] }, hint: "Scales the image to sit inside its frame",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const images = targets(editor);
        if (!images.length) return env.toast(HINT);
        const ids = images.map((el) => el.id);
        const plan = (scene) => {
          const changed = new Map();
          let skipped = 0;
          for (const el of liveTargets(scene, ids)) {
            const frame = el.frameId ? scene.find((f) => f.id === el.frameId && !f.isDeleted && isFrameLike(f)) : null;
            const patch = frame ? fitIntoFramePatch(el, frame) : null;
            if (patch) changed.set(el.id, bump(el, patch));
            else skipped += 1;
          }
          return { changed, skipped };
        };
        const now = plan(env.live(editor.app));
        if (!now.changed.size) return env.toast(images.length === 1 ? "That image is not in a frame" : `${plural(now.skipped, "image")} not in a frame`);
        env.apply(editor, "Fit image to frame", (current) => replaceById(current, plan(current).changed), { select: [...now.changed.keys()] });
        if (now.skipped) env.toast(`Skipped ${plural(now.skipped, "image")} outside a frame`);
      },
    },
  ];
}
