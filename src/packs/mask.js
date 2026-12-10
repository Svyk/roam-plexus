// Image mask: use shapes as a cut-out for a picture. "Mask image with shapes…" draws the picture at its own pixel size,
// keeps only what lies under the shapes, saves that as a new PNG on the same image element (same id) and trims the
// element to the shapes' box. The old picture, box and crop are kept in customData.plexusMask, so "Remove mask" puts them
// back, also in a later session. The graph is never written. Pure math is in src/model/mask-tools.js.
import { boundTextOf, replaceById, removeElement } from "../model/elements.js";
import { FEATHER_MAX, MAX_SIDE, clampFeather, hasMask, isMaskImage, isMaskShape, maskedImage, planMask, unmaskedImage } from "../model/mask-tools.js";

export const id = "mask";
export const group = "Images";

const MASK_SHAPE_TYPES = ["rectangle", "ellipse", "diamond", "line", "freedraw"];
const HINT = "Select one image and the shapes that cut it out";
const UNREADABLE = "Could not read that image";
const NO_FILE = "Could not add the image file";

const last = new Map();
const filesOf = (ed) => ed?.app?.files ?? ed?.app?.getFiles?.() ?? {};
const isEditable = (el) => !!el && !el.locked && !el.isDeleted;

// Real-browser wrappers. Tests inject their own through the second argument of commands().
export function loadImageIn(win) {
  return (dataURL) => new Promise((resolve, reject) => {
    const Img = win?.Image;
    if (!Img) { reject(new Error("No image loader")); return; }
    const img = new Img();
    img.onload = () => {
      const size = { width: img.naturalWidth, height: img.naturalHeight, source: img };
      if (size.width > 0 && size.height > 0) resolve(size);
      else reject(new Error("Empty image"));
    };
    img.onerror = () => reject(new Error("Image failed to load"));
    img.src = dataURL;
  });
}

// Reads an uploaded picture back (file.get decrypts on encrypted graphs) as { dataURL, mimeType }.
export function fetchFileIn(env) {
  return async (url) => {
    const blob = await env.api?.file?.get?.({ url });
    if (!blob) throw new Error("no file");
    const dataURL = await new Promise((resolve, reject) => {
      const Reader = env.win?.FileReader ?? globalThis.FileReader;
      const reader = new Reader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { dataURL, mimeType: blob.type || "image/png" };
  };
}

// Adds every outline of the plan to the context's current path, in scene units (the caller set the matrix).
function tracePath(ctx, outlines) {
  ctx.beginPath();
  for (const o of outlines) {
    if (o.kind === "ellipse") {
      ctx.moveTo(o.cx + o.rx * Math.cos(o.angle), o.cy + o.rx * Math.sin(o.angle));
      ctx.ellipse(o.cx, o.cy, o.rx, o.ry, o.angle, 0, Math.PI * 2);
    } else {
      o.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    }
    ctx.closePath();
  }
}

// Draws the part of `source` the plan names, clipped to the shapes, and returns a PNG data URL.
export function renderMaskIn(doc) {
  return ({ source, plan }) => {
    const { width, height } = plan.out;
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas");
    const [a, b, c, d, e, f] = plan.matrix;
    const r = plan.region;
    if (plan.feather > 0) {
      const edge = doc.createElement("canvas");
      edge.width = width;
      edge.height = height;
      const ectx = edge.getContext("2d");
      if (!ectx) throw new Error("No canvas");
      ectx.filter = `blur(${plan.feather}px)`;
      ectx.fillStyle = "#000";
      ectx.setTransform(a, b, c, d, e, f);
      tracePath(ectx, plan.outlines);
      ectx.fill();
      ectx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, width, height);
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(edge, 0, 0);
      ctx.globalCompositeOperation = "source-over";
    } else {
      ctx.setTransform(a, b, c, d, e, f);
      tracePath(ctx, plan.outlines);
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, width, height);
    }
    return canvas.toDataURL("image/png");
  };
}

export function commands(env, deps = {}) {
  const load = deps.load ?? ((dataURL) => loadImageIn(env.win)(dataURL));
  const render = deps.render ?? ((job) => renderMaskIn(env.doc)(job));
  const fetchFile = deps.fetchFile ?? ((url) => fetchFileIn(env)(url));

  const maskRow = {
    id: "mask-image",
    label: "Mask image with shapes…",
    keywords: ["crop", "cut out", "clip", "ellipse", "shape", "freehand", "feather"],
    when: {
      min: 1, types: ["image"], match: (el) => isMaskImage(el),
      requires: [{ types: ["image"], min: 1, max: 1, match: (el) => isMaskImage(el) }, { types: MASK_SHAPE_TYPES, min: 1, match: (el) => isMaskShape(el) }],
    },
    hint: "Keeps the part of the image under the shapes",
    interactive: true,
    run: async () => {
      const ed = env.need();
      if (!ed) return;
      const picked = env.selected(ed.app, { groups: true, boundText: false });
      const images = picked.filter((el) => isMaskImage(el) && isEditable(el));
      const shapes = picked.filter((el) => isMaskShape(el) && isEditable(el));
      if (images.length !== 1 || !shapes.length) return env.toast(HINT);
      const image = images[0];
      const dataURL = filesOf(ed)[image.fileId]?.dataURL;
      if (!dataURL) return env.toast(UNREADABLE);
      const mem = last.get("mask") ?? { keepShapes: false, feather: 0 };
      const values = await env.form({
        title: "Mask image with shapes",
        submitLabel: "Mask",
        fields: [
          { key: "keepShapes", label: "Keep the shapes", type: "checkbox", value: mem.keepShapes },
          { key: "feather", label: `Feather edge (0 to ${FEATHER_MAX} px)`, type: "number", min: 0, max: FEATHER_MAX, step: 0.5, value: mem.feather },
        ],
      });
      if (!values) return;
      const feather = Number(values.feather);
      if (!Number.isFinite(feather) || feather < 0 || feather > FEATHER_MAX) return env.toast(`Feather is 0 to ${FEATHER_MAX} px`);
      const keepShapes = !!values.keepShapes;
      last.set("mask", { keepShapes, feather: clampFeather(feather) });

      let loaded;
      try { loaded = await load(dataURL); } catch { return env.toast(UNREADABLE); }
      const plan = planMask(image, shapes, { width: loaded.width, height: loaded.height }, { feather, maxSide: MAX_SIDE });
      if (!plan) return env.toast("The shapes do not cover the image");
      let masked;
      try { masked = await render({ source: loaded.source ?? loaded, plan }); } catch { masked = null; }
      if (!masked) return env.toast("Could not make the masked image", { kind: "error" });
      const fileId = env.newId();
      if (!env.addFiles(ed, [{ id: fileId, dataURL: masked, mimeType: "image/png", created: Date.now() }])) return env.toast(NO_FILE);

      const dropIds = new Set(keepShapes ? [] : shapes.map((s) => s.id));
      env.apply(ed, "Mask image with shapes", (current) => {
        const now = current.find((el) => el.id === image.id && !el.isDeleted);
        if (!now) return current;
        const changed = new Map([[now.id, maskedImage(now, plan, fileId)]]);
        for (const el of current) {
          if (el.isDeleted || !dropIds.has(el.id)) continue;
          changed.set(el.id, removeElement(el));
          const text = boundTextOf(current, el);
          if (text) changed.set(text.id, removeElement(text));
        }
        return replaceById(current, changed);
      }, { select: [image.id] });
      if (plan.out.capped) env.toast(`Image reduced to ${MAX_SIDE} px on its long side`);
    },
  };

  const removeRow = {
    id: "remove-mask",
    label: "Remove image mask",
    keywords: ["unmask", "restore", "original", "undo mask", "uncrop"],
    when: { min: 1, types: ["image"], match: (el) => hasMask(el) },
    hint: "Puts back the picture as it was before the mask",
    run: async () => {
      const ed = env.need();
      if (!ed) return;
      const files = filesOf(ed);
      const masked = env.selected(ed.app, { groups: true, boundText: false }).filter((el) => hasMask(el) && isEditable(el));
      if (!masked.length) return env.toast("Select an image that has a mask");
      // After a reopen only the upload url is left: fetch the original and stage it under its old file id.
      const add = [];
      const staged = new Set();
      for (const el of masked) {
        const saved = el.customData.plexusMask;
        if (files[saved.fileId]?.dataURL || staged.has(saved.fileId) || !saved.firebaseUrl) continue;
        try {
          const got = await fetchFile(saved.firebaseUrl);
          if (got?.dataURL) { add.push({ id: saved.fileId, dataURL: got.dataURL, mimeType: got.mimeType || "image/png", created: Date.now() }); staged.add(saved.fileId); }
        } catch (error) { console.warn("[plexus] mask original fetch failed", error); }
      }
      if (add.length && typeof env.editor === "function" && env.editor()?.app !== ed.app) return;
      if (add.length && !env.addFiles(ed, add)) staged.clear();
      const ready = masked.filter((el) => !!files[el.customData.plexusMask.fileId]?.dataURL || staged.has(el.customData.plexusMask.fileId));
      if (!ready.length) return env.toast("The original image is no longer in this drawing");
      const ids = new Set(ready.map((el) => el.id));
      env.apply(ed, "Remove image mask", (current) => {
        const changed = new Map();
        for (const el of current) {
          if (el.isDeleted || !ids.has(el.id)) continue;
          const next = unmaskedImage(el);
          if (next) changed.set(el.id, next);
        }
        return replaceById(current, changed);
      }, { select: [...ids] });
      if (ready.length < masked.length) env.toast(`${masked.length - ready.length} image kept its mask: the original is gone`);
    },
  };

  return [maskRow, removeRow];
}
