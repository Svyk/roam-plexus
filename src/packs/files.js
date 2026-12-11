// Files pack: insert any file, keep a copy of a web image, annotate an image, crop an image to a shape, invert in dark
// mode. Uploads go through Roam's file API, only from these commands. Pure logic lives in model/file-tools.js.
import { bump, removeElement, replaceById } from "../model/elements.js";
import { detachRemoved } from "../model/line-tools.js";
import { placedImage } from "../model/image-insert.js";
import {
  imageMimeOf, invertDarkOf, invertDarkPlan, isEditableImage, isSvgDataURL, liveTargets, naturalSizeOf, svgDataURLFromText,
  svgTextFromDataURL, toggleSvgInvert, withInvertDark,
} from "../model/image-tools.js";
import {
  ANNOTATE_PEN, MAX_ASK_BYTES, annotatePlan, buildFileCard, dataURLToBytes, fileKindOf, finishAnnotatePlan, formatSize, imagePlacement,
  isAnnotateFrame, isHttpUrl, maskPatch, maskPlan, nameFromSource, parseUploadResult, repointPatch, shapeOutline, shapeUnit,
  shortName, webSourceOf,
} from "../model/file-tools.js";
import { subscribeThemeChange } from "../host/theme-watch.js";
import { createBlockAnnotator } from "../host/annotate-block.js";
import { installAnnotateBadges } from "../view/annotate-badge.js";
import { installAnnotateMenu } from "../view/context-menus.js";
import { invertRasterIn,loadSizeIn, pickImageFileIn, readDataURLIn, withMime } from "./images.js";

export const id = "files";
export const group = "Images";

const last = new Map();
const filesOf = (ed) => ed?.app?.files ?? ed?.app?.getFiles?.() ?? {};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const EXT_OF_MIME = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "application/pdf": "pdf" };

// Puts the light or dark file of every image marked "invert in dark mode" on the canvas theme. Writes (one undo step)
// only when an image has to change. Returns the plan so a command can say what it found.
export function matchImagesToTheme(env, editor) {
  const files = filesOf(editor);
  const dark = editor.app?.state?.theme === "dark";
  const plan = invertDarkPlan(env.live(editor.app), dark, (fileId) => !!files[fileId]);
  if (!plan.patches.size) return plan;
  env.apply(editor, "Match images to theme", (current) => {
    const again = invertDarkPlan(current, dark, (fileId) => !!files[fileId]);
    return replaceById(current, new Map(current.filter((el) => again.patches.has(el.id)).map((el) => [el.id, bump(el, again.patches.get(el.id))])));
  }, { select: [...plan.patches.keys()] });
  return plan;
}

const THEME_SETTLE_MS = 150;
const BADGE_SETTLE_MS = 400;

// One annotator per env, so the menu, the badge and the command share one "busy" flag.
const annotators = new WeakMap();
function annotatorFor(env) {
  let made = annotators.get(env);
  if (!made) { made = createBlockAnnotator(env); annotators.set(env, made); }
  return made;
}

// While a drawing is open, Roam switching between light and dark re-draws the images that are marked to match the theme.
// The canvas theme follows Roam a moment later (canvas settings), so this waits for it before it looks.
export function setup(env) {
  const win = env.win ?? env.doc?.defaultView ?? globalThis;
  let stop = null;
  let timer = null;
  const clear = () => { if (timer != null) { win.clearTimeout?.(timer); timer = null; } };
  const settle = () => {
    timer = null;
    const cur = env.editor?.();
    if (!cur) return;
    try { matchImagesToTheme(env, cur); } catch (error) { console.warn("[plexus] theme image match failed", error); }
  };
  const onFlip = () => {
    clear();
    timer = win.setTimeout?.(settle, THEME_SETTLE_MS) ?? null;
  };
  const open = () => { if (!stop) stop = subscribeThemeChange(env.doc, onFlip); };
  const close = () => { clear(); stop?.(); stop = null; };
  const offOpen = env.onEditorOpen?.(open);
  const offClose = env.onEditorClose?.(close);

  // Annotated pictures in blocks: a badge on the picture, a block-menu command, and a fresh look when a drawing closes.
  let badges = null;
  if (typeof env.doc?.addEventListener === "function" && env.host) {
    try {
      badges = installAnnotateBadges({ doc: env.doc, host: env.host, thumbnail: (uid, opts) => env.plexus?.()?.thumbnail?.(uid, opts), toast: env.toast });
    } catch (error) { console.warn("[plexus] annotate badges failed", error); }
  }
  const offMenu = installAnnotateMenu({ api: env.api, run: (args) => annotatorFor(env).run(args), contextImage: () => badges?.contextImage?.() ?? null });
  let badgeTimer = null;
  const offBadges = env.onEditorClose?.(() => {
    if (!badges) return;
    if (badgeTimer != null) win.clearTimeout?.(badgeTimer);
    badgeTimer = win.setTimeout?.(() => { badgeTimer = null; try { badges?.scan(); } catch (error) { console.warn("[plexus] badge scan failed", error); } }, BADGE_SETTLE_MS) ?? null;
  });
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    try { offBadges?.(); } catch { /* already gone */ }
    if (badgeTimer != null) win.clearTimeout?.(badgeTimer);
    badgeTimer = null;
    try { offMenu(); } catch { /* already gone */ }
    try { badges?.dispose(); } catch { /* already gone */ }
    badges = null;
    close();
  };
}

// Real-browser wrappers. Tests inject their own through the second argument of commands().
export function renderMaskIn(doc, win) {
  return async (dataURL, plan) => {
    const img = new win.Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error("Image failed to load")); img.src = dataURL; });
    const canvas = doc.createElement("canvas");
    canvas.width = plan.canvas.width;
    canvas.height = plan.canvas.height;
    const ctx = canvas.getContext("2d");
    ctx.beginPath();
    plan.clip.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip();
    const { matrix, source, width, height } = plan.draw;
    ctx.setTransform(...matrix);
    ctx.drawImage(img, source.x, source.y, source.width, source.height, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  };
}

export function fetchBlobIn(win) {
  return async (url) => {
    const res = await win.fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  };
}

export function commands(env, deps = {}) {
  const loadSize = deps.loadSize ?? ((dataURL) => loadSizeIn(env.win)(dataURL));
  const invertRaster = deps.invertRaster ?? ((dataURL) => invertRasterIn(env.doc, env.win)(dataURL));
  const pickFile = deps.pickFile ?? (() => pickImageFileIn(env.doc, ""));
  const readDataURL = deps.readDataURL ?? ((file) => readDataURLIn(env.win)(file));
  const renderMask = deps.renderMask ?? ((dataURL, plan) => renderMaskIn(env.doc, env.win)(dataURL, plan));
  const fetchBlob = deps.fetchBlob ?? ((url) => fetchBlobIn(env.win)(url));
  const makeFile = deps.makeFile ?? ((bytes, name, type) => new (env.win?.File ?? globalThis.File)([bytes], name, { type }));

  const targets = (editor) => env.selected(editor.app, { groups: true, boundText: false }).filter(isEditableImage);

  // The upload, with the one toast that names the file and its size. null (after a toast) when it did not work.
  async function upload(file, name) {
    const send = env.api?.file?.upload;
    if (typeof send !== "function") { env.toast("Roam file upload is not available"); return null; }
    let parsed = null;
    try { parsed = parseUploadResult(await send.call(env.api.file, { file, toast: { hide: true } })); } catch { parsed = null; }
    if (!parsed) { env.toast(`Could not upload ${shortName(name)}`); return null; }
    env.toast(`Uploaded ${shortName(name)} (${formatSize(file.size)})`);
    return parsed;
  }

  async function confirmLarge(name, bytes) {
    const got = await env.form({
      title: "Large file",
      submitLabel: "Upload",
      fields: [{ key: "ok", type: "checkbox", label: `Upload ${shortName(name)} (${formatSize(bytes)})`, value: false }],
    });
    return !!got?.ok;
  }

  const dataURLOf = async (file, mime) => withMime(await readDataURL(file), mime);

  // ---- insert file ------------------------------------------------------------------------------------------------

  async function insertFile() {
    const editor = env.need();
    if (!editor) return;
    const scripted = !!env.scripted?.();
    const prev = last.get("insert") ?? {};
    let file = null;
    if (!scripted) {
      file = await pickFile();
      if (!file) return;
    }
    const isPickedImage = !!file && fileKindOf(file) === "image" && !!imageMimeOf(file);
    const fields = [];
    if (scripted) {
      fields.push({ key: "source", type: "text", label: "Data URL or link", value: "" });
      fields.push({ key: "name", type: "text", label: "File name", value: "" });
    }
    if (scripted || isPickedImage) {
      fields.push({ key: "size", type: "select", label: "Image size", value: prev.size ?? "fit", options: [{ value: "fit", label: "Fit to the screen" }, { value: "full", label: "Full size" }] });
    }
    if (scripted || !isPickedImage) {
      fields.push({ key: "place", type: "select", label: "Place file as", value: prev.place ?? "card", options: [{ value: "card", label: "Link card" }, { value: "frame", label: "Link card in a frame" }] });
    }
    if (file && file.size > MAX_ASK_BYTES) {
      fields.push({ key: "confirm", type: "checkbox", label: `Upload ${formatSize(file.size)}`, value: false, hint: "Files over 25 MB can be slow to open" });
    }
    const values = await env.form({ title: file ? `Insert ${shortName(file.name)} (${formatSize(file.size)})` : "Insert file", submitLabel: "Insert", fields });
    if (!values) return;
    last.set("insert", { size: values.size === "full" ? "full" : "fit", place: values.place === "frame" ? "frame" : "card" });
    if (file && file.size > MAX_ASK_BYTES && !values.confirm) return env.toast("Large file not uploaded");

    let name = file?.name ?? "";
    let dataURL = null;
    let mime = file?.type ?? "";
    if (scripted) {
      const source = String(values.source ?? "").trim();
      name = String(values.name ?? "").trim();
      if (isHttpUrl(source)) {
        // A link needs no upload: it becomes a card that opens it.
        name = name || nameFromSource(source);
        const built = buildFileCard({ name, kind: fileKindOf(name), url: source, center: centerOf(editor), frame: values.place === "frame", newId: env.newId, measure: env.measure });
        env.insert(editor, "Insert file", built.elements, { select: false });
        env.select(editor, built.select);
        return;
      }
      const decoded = dataURLToBytes(source);
      if (!decoded) return env.toast("Give a data URL or a link");
      if (decoded.bytes.length > MAX_ASK_BYTES && !values.confirm) return env.toast("Large file not uploaded");
      mime = decoded.mime;
      name = name || `file.${EXT_OF_MIME[mime] ?? "bin"}`;
      dataURL = source;
      file = makeFile(decoded.bytes, name, mime);
    }

    const image = fileKindOf({ name, type: mime }) === "image" && imageMimeOf({ name, type: mime });
    if (image) {
      let size = null;
      try {
        dataURL = dataURL ?? await dataURLOf(file, image);
        size = dataURL ? await loadSize(dataURL) : null;
      } catch { size = null; }
      if (!size) return env.toast("Could not read that image");
      const parsed = await upload(file, name);
      if (!parsed) return;
      const fileId = env.newId();
      if (!env.addFiles(editor, [{ id: fileId, dataURL, mimeType: image, created: Date.now() }])) return env.toast("Could not add the image file");
      const fit = imagePlacement(size, editor.app?.state, values.size === "full");
      const [cx, cy] = centerOf(editor);
      const el = placedImage({ elementId: env.newId(), fileId, url: parsed.url, x: cx - fit.width / 2, y: cy - fit.height / 2, width: fit.width, height: fit.height });
      env.insert(editor, "Insert file", [el]);
      return;
    }
    const parsed = await upload(file, name);
    if (!parsed) return;
    const built = buildFileCard({
      name, kind: parsed.kind === "file" ? fileKindOf({ name, type: mime }) : parsed.kind, size: file.size, url: parsed.url,
      center: centerOf(editor), frame: values.place === "frame", newId: env.newId, measure: env.measure,
    });
    env.insert(editor, "Insert file", built.elements, { select: false });
    env.select(editor, built.select);
  }

  const centerOf = (editor) => {
    const c = env.center(editor.app);
    return [Number.isFinite(c?.x) ? c.x : 0, Number.isFinite(c?.y) ? c.y : 0];
  };

  // ---- keep a copy of a web image -------------------------------------------------------------------------------------

  async function keepCopy() {
    const editor = env.need();
    if (!editor) return;
    const images = targets(editor);
    if (!images.length) return env.toast("Select a web image first");
    const webs = images.map((el) => ({ el, source: webSourceOf(el) })).filter((w) => w.source);
    if (!webs.length) return env.toast(images.length === 1 ? "That image is already stored in Roam" : "None of these images come from the web");
    const files = filesOf(editor);
    // Fetch first, so a blocked site changes nothing.
    const got = new Map();
    for (const { el, source } of webs) {
      const key = `${el.fileId}|${source}`;
      if (got.has(key)) continue;
      const held = files[el.fileId]?.dataURL;
      const decoded = typeof held === "string" && held.startsWith("data:") ? dataURLToBytes(held) : null;
      let name = nameFromSource(source, "image");
      let bytes = decoded?.bytes ?? null;
      let mime = decoded?.mime ?? "";
      let dataURL = decoded ? held : null;
      if (!bytes) {
        let blob = null;
        try { blob = await fetchBlob(source); } catch { return env.toast("That site does not allow copying"); }
        if (!blob || !String(blob.type || "").startsWith("image/")) return env.toast("That link is not an image");
        bytes = blob;
        mime = blob.type;
      }
      if (!imageMimeOf({ name, type: mime })) return env.toast("Pick a png, jpeg, gif, webp or svg image");
      const size = bytes.size ?? bytes.length;
      if (size > MAX_ASK_BYTES && !(await confirmLarge(name, size))) return;
      if (!dataURL) {
        try { dataURL = withMime(await readDataURL(bytes), mime); } catch { dataURL = null; }
        if (!dataURL) return env.toast("Could not read that image");
      }
      if (!/\.[a-z0-9]+$/i.test(name)) name = `${name}.${EXT_OF_MIME[mime] ?? "png"}`;
      got.set(key, { bytes, mime, name, dataURL });
    }
    const made = new Map();
    let failed = 0;
    for (const [key, item] of got) {
      const parsed = await upload(makeFile(item.bytes, item.name, item.mime), item.name);
      if (!parsed) { failed += 1; continue; }
      made.set(key, { url: parsed.url, fileId: env.newId(), dataURL: item.dataURL, mime: item.mime });
    }
    if (!made.size) return;
    const adds = [...made.values()].map((m) => ({ id: m.fileId, dataURL: m.dataURL, mimeType: m.mime, created: Date.now() }));
    if (!env.addFiles(editor, adds)) return env.toast("Could not add the image file");
    const ids = webs.map((w) => w.el.id);
    env.apply(editor, "Keep a copy of web image", (current) => {
      const changed = new Map();
      for (const el of liveTargets(current, ids)) {
        const source = webSourceOf(el);
        const m = source ? made.get(`${el.fileId}|${source}`) : null;
        if (m) changed.set(el.id, bump(el, repointPatch(el, { url: m.url, fileId: m.fileId, source })));
      }
      return replaceById(current, changed);
    }, { select: ids });
    if (failed) env.toast(`${plural(failed, "image")} could not be copied`);
  }

  // ---- annotate -------------------------------------------------------------------------------------------------------

  function annotate(ctx) {
    const open = typeof env.editor === "function" ? env.editor() : env.need();
    if (!open && typeof env.editor === "function") return annotateBlock(ctx);
    const editor = env.need();
    if (!editor) return;
    const images = targets(editor);
    if (!images.length) return env.toast("Select an image first");
    if (images.length > 1) return env.toast("Select one image to annotate");
    const [image] = images;
    const plan = annotatePlan(image, { newId: env.newId });
    if (!plan) return env.toast("Could not read that image");
    const ok = env.apply(editor, "Annotate image", (current) => {
      const el = liveTargets(current, [image.id])[0];
      return el ? replaceById(current, new Map([[el.id, bump(el, plan.imagePatch)]]), [plan.frame]) : current;
    }, { select: [] });
    if (!ok) return;
    env.setAppState(editor, {
      activeTool: { type: "freedraw", customType: null, locked: false, lastActiveTool: null },
      currentItemStrokeColor: ANNOTATE_PEN.color, currentItemStrokeWidth: ANNOTATE_PEN.strokeWidth, currentItemOpacity: ANNOTATE_PEN.opacity,
    });
    env.toast("Draw on the image, then run Finish annotating");
  }

  // No drawing is open: annotate the picture in the focused block (or the block the menu was opened on).
  function annotateBlock(ctx) {
    let uid = ctx?.focusedUid ?? null;
    if (!uid) {
      try { uid = env.api?.ui?.getFocusedBlock?.()?.["block-uid"] ?? null; } catch { uid = null; }
    }
    if (!uid) return env.toast("Focus a block with an image, or select an image in a drawing");
    return (deps.annotator ?? annotatorFor(env)).run({ blockUid: uid, index: ctx?.imageIndex });
  }

  function finishAnnotating() {
    const editor = env.need();
    if (!editor) return;
    const all = env.live(editor.app);
    if (!all.some(isAnnotateFrame)) return env.toast("No image is being annotated");
    const picked = env.selected(editor.app, { groups: false, boundText: false });
    const onlyIds = new Set(picked.flatMap((el) => [el.id, el.frameId].filter(Boolean)));
    const scope = picked.length && all.filter(isAnnotateFrame).some((f) => onlyIds.has(f.id)) ? onlyIds : null;
    const seed = env.newId();
    const ids = () => { let k = 0; return () => `${seed}${k++}`; };
    const plan = finishAnnotatePlan(all, { newId: ids(), onlyIds: scope });
    if (!plan.groups) return env.toast("Nothing to group yet");
    env.apply(editor, "Finish annotating", (current) => replaceById(current, finishAnnotatePlan(current, { newId: ids(), onlyIds: scope }).changed), { select: plan.select });
  }

  // ---- crop to a shape --------------------------------------------------------------------------------------------------

  async function cropToShape() {
    const editor = env.need();
    if (!editor) return;
    const picked = env.selected(editor.app, { groups: true, boundText: false }).filter((el) => !el.locked);
    const images = picked.filter(isEditableImage);
    const shapes = picked.filter((el) => el.type !== "image" && shapeOutline(el));
    if (images.length !== 1 || shapes.length !== 1) return env.toast("Select one image and one closed shape over it");
    const [image] = images;
    const [shape] = shapes;
    const prev = last.get("crop") ?? {};
    const values = await env.form({ title: "Crop image to shape", submitLabel: "Crop", fields: [{ key: "keep", type: "checkbox", label: "Keep the shape", value: !!prev.keep }] });
    if (!values) return;
    last.set("crop", { keep: !!values.keep });
    const held = filesOf(editor)[image.fileId];
    if (!held?.dataURL) return env.toast("Could not read that image");
    let natural = naturalSizeOf(image);
    if (!natural) {
      try { natural = await loadSize(held.dataURL); } catch { natural = null; }
    }
    const plan = maskPlan(image, shapeOutline(shape), natural);
    if (plan.error) return env.toast(plan.error);
    let dataURL = null;
    try { dataURL = await renderMask(held.dataURL, plan); } catch { dataURL = null; }
    if (!dataURL) return env.toast("Could not cut the image");
    const fileId = env.newId();
    if (!env.addFiles(editor, [{ id: fileId, dataURL, mimeType: "image/png", created: Date.now() }])) return env.toast("Could not add the image file");
    env.apply(editor, "Crop image to shape", (current) => {
      const target = liveTargets(current, [image.id])[0];
      if (!target) return current;
      const changed = new Map([[target.id, bump(target, maskPatch(plan, fileId))]]);
      const removed = new Set();
      if (!values.keep) {
        for (const el of shapeUnit(current, shape)) { changed.set(el.id, removeElement(el)); removed.add(el.id); }
      }
      return detachRemoved(replaceById(current, changed), removed);
    }, { select: [image.id] });
  }

  // ---- invert in dark mode ------------------------------------------------------------------------------------------------

  async function invertedCopy(held) {
    if (isSvgDataURL(held.dataURL) || held.mimeType === "image/svg+xml") {
      const flipped = toggleSvgInvert(svgTextFromDataURL(held.dataURL));
      return flipped ? { dataURL: svgDataURLFromText(flipped), mimeType: "image/svg+xml" } : null;
    }
    try { return { dataURL: await invertRaster(held.dataURL), mimeType: "image/png" }; } catch { return null; }
  }

  async function invertInDark() {
    const editor = env.need();
    if (!editor) return;
    const images = targets(editor);
    if (!images.length) return env.toast("Select an image first");
    const dark = editor.app?.state?.theme === "dark";
    const ids = images.map((el) => el.id);
    if (images.every((el) => invertDarkOf(el))) {
      env.apply(editor, "Invert in dark mode", (current) => {
        const changed = new Map();
        for (const el of liveTargets(current, ids)) {
          const flag = invertDarkOf(el);
          if (flag) changed.set(el.id, bump(el, { fileId: flag.base, customData: withInvertDark(el, null) }));
        }
        return replaceById(current, changed);
      }, { select: ids });
      return;
    }
    const files = filesOf(editor);
    const twins = new Map();
    for (const el of images) {
      if (invertDarkOf(el) || twins.has(el.fileId)) continue;
      const held = files[el.fileId];
      if (!held?.dataURL) return env.toast("Could not read that image");
      const copy = await invertedCopy(held);
      if (!copy) return env.toast("Could not read that image");
      twins.set(el.fileId, { id: env.newId(), ...copy, created: Date.now() });
    }
    if (twins.size && !env.addFiles(editor, [...twins.values()].map((t) => ({ id: t.id, dataURL: t.dataURL, mimeType: t.mimeType, created: t.created })))) {
      return env.toast("Could not add the image file");
    }
    env.apply(editor, "Invert in dark mode", (current) => {
      const changed = new Map();
      for (const el of liveTargets(current, ids)) {
        const twin = twins.get(el.fileId);
        if (invertDarkOf(el) || !twin) continue;
        changed.set(el.id, bump(el, { customData: withInvertDark(el, { base: el.fileId, inv: twin.id }), ...(dark ? { fileId: twin.id } : {}) }));
      }
      return replaceById(current, changed);
    }, { select: ids });
    if (!dark) env.toast("These images will invert in dark mode");
  }

  function matchTheme() {
    const editor = env.need();
    if (!editor) return;
    const plan = matchImagesToTheme(env, editor);
    if (plan.missing.length) env.toast(`${plural(plan.missing.length, "image")} had no file to show`);
    if (!plan.patches.size && !plan.missing.length) env.toast("Images already match the theme");
  }

  return [
    {
      id: "insert-file", label: "Insert file…", keywords: ["upload", "pdf", "audio", "video", "attachment", "image", "any file"],
      when: "any", hint: "Adds any file as an image or a link card", run: insertFile,
    },
    {
      id: "keep-copy", label: "Keep a copy of web image", keywords: ["download", "save", "upload", "remote", "url", "offline"],
      when: { min: 1, types: ["image"] }, hint: "Stores a web image in Roam so it stays", run: keepCopy,
    },
    {
      id: "annotate", label: "Annotate image", keywords: ["draw on", "markup", "pen", "freehand", "sketch over"],
      when: "any", hint: "Draws over a picture in a block or a drawing", run: annotate,
    },
    {
      id: "finish-annotating", label: "Finish annotating", keywords: ["done", "group", "unlock", "markup"],
      when: "any", hint: "Groups the drawing with its image", run: finishAnnotating,
    },
    {
      id: "crop-shape", label: "Crop image to shape…", keywords: ["mask", "cut out", "circle", "ellipse", "transparent", "clip"],
      when: { min: 2 }, hint: "Cuts the image to the shape on top of it", run: cropToShape,
    },
    {
      id: "invert-dark", label: "Invert in dark mode", keywords: ["dark theme", "negative", "black on white", "diagram"],
      when: { min: 1, types: ["image"] }, hint: "Flips the image only in the dark theme", run: invertInDark,
    },
    {
      id: "match-theme", label: "Match images to theme", keywords: ["dark mode", "light mode", "refresh", "invert"],
      when: "any", hint: "Shows the right image for light or dark", run: matchTheme,
    },
  ];
}
