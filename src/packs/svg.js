// SVG import as editable shapes, SVG image conversion, and an icon picker (Lucide icons bundled in model/icon-set.js).
import { bump } from "../model/elements.js";
import { detachRemoved } from "../model/line-tools.js";
import { baseElement } from "../model/embeds.js";
import { DEFAULT_COLOR, svgFromDataURL, svgToDataURL, svgToElements } from "../model/svg-to-elements.js";
import { iconLabel, iconSvg, searchIcons } from "../model/icon-set.js";

export const id = "svg";
export const group = "Import";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const SIZES = [{ value: "24", label: "Small (24 px)" }, { value: "48", label: "Medium (48 px)" }, { value: "96", label: "Large (96 px)" }];
const last = new Map();

const strokeColor = (ed) => {
  const c = ed?.app?.state?.currentItemStrokeColor;
  return typeof c === "string" && c && c !== "transparent" ? c : DEFAULT_COLOR;
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const centerOf = (env, ed) => {
  const c = env.center(ed.app);
  return Number.isFinite(c?.x) && Number.isFinite(c?.y) ? [c.x, c.y] : [0, 0];
};

export function importSummary(result) {
  const parts = [`Imported ${plural(result.elements.length, "shape")}`];
  if (result.skipped) parts.push(`${result.skipped} unsupported ${result.skipped === 1 ? "part" : "parts"} skipped`);
  if (result.compoundFills) parts.push("holes are drawn filled");
  return parts.join("; ");
}

function insertSvg(env, ed, source, size) {
  const result = svgToElements(source, { size, center: centerOf(env, ed), newId: env.newId, groupId: env.newId(), currentColor: strokeColor(ed) });
  if (result.error) { env.toast(result.error); return false; }
  if (!env.insert(ed, "Import SVG", result.elements)) return false;
  env.toast(importSummary(result));
  return true;
}

// Opens the system file picker for one SVG file. Resolves the File, or null when the picker closes without one.
export function pickSvgFile(doc, win = doc?.defaultView) {
  return new Promise((resolve) => {
    if (!doc?.createElement || !doc.body) { resolve(null); return; }
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ".svg,image/svg+xml";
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

export function readFileText(file) {
  if (typeof file?.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

// Converted elements for one SVG image, laid exactly over it. { elements, skipped, compoundFills } or { error }.
export function imageToShapes(image, svg, { newId, currentColor } = {}) {
  return svgToElements(svg, {
    box: { x: image.x, y: image.y, width: image.width, height: image.height, angle: image.angle || 0 },
    newId, groupId: newId(), groupIds: image.groupIds ?? [], frameId: image.frameId ?? null, currentColor,
  });
}

async function chooseIcon(env, title) {
  const prev = last.get("icon") ?? { query: "", size: "48" };
  const values = await env.form({
    title,
    submitLabel: "Find",
    fields: [
      { key: "query", type: "text", label: "Search", value: prev.query, placeholder: "arrow, user, chart… (empty lists common icons)" },
      { key: "size", type: "select", label: "Size", options: SIZES, value: prev.size },
    ],
  });
  if (!values) return null;
  const size = Number(values.size);
  if (![24, 48, 96].includes(size)) { env.toast("Pick a size from the list"); return null; }
  const query = String(values.query ?? "").trim();
  last.set("icon", { query, size: String(size) });
  const matches = searchIcons(query, { limit: 60 });
  if (!matches.length) { env.toast(`No icon matches "${query}"`); return null; }
  const picked = await env.pick({ title: "Choose an icon", items: matches.map((icon) => ({ id: icon.n, label: iconLabel(icon), icon })) });
  if (!picked) return null;
  const icon = picked.icon ?? matches.find((i) => i.n === picked.id);
  return icon ? { icon, size } : null;
}

export function commands(env) {
  return [
    {
      id: "importSvg",
      label: "Import SVG…",
      keywords: ["svg", "paste", "vector", "shapes", "convert"],
      when: "any",
      hint: "Turns pasted SVG source into editable shapes",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const prev = last.get("import") ?? { size: 400 };
        const values = await env.form({
          title: "Import SVG",
          submitLabel: "Import",
          fields: [
            { key: "svg", type: "textarea", label: "SVG source", value: "", placeholder: "<svg …>…</svg>" },
            { key: "size", type: "number", label: "Longer side (px)", value: prev.size, min: 8, max: 4000, step: 1 },
          ],
        });
        if (!values) return;
        const size = Number(values.size);
        if (!Number.isFinite(size) || size < 8 || size > 4000) { env.toast("Size must be between 8 and 4000 px"); return; }
        last.set("import", { size });
        const source = String(values.svg ?? "");
        if (!source.trim()) { env.toast("Paste SVG source first"); return; }
        insertSvg(env, ed, source, size);
      },
    },
    {
      id: "importSvgFile",
      label: "Import SVG file…",
      keywords: ["svg", "file", "upload", "vector", "shapes"],
      when: "any",
      hint: "Turns an SVG file into editable shapes",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        if (env.scripted?.()) { env.toast("Import SVG file needs a file picker"); return; }
        const file = await (env.pickFile ?? pickSvgFile)(env.doc, env.win);
        if (!file) return;
        if (file.size > MAX_FILE_BYTES) { env.toast("SVG files over 2 MB are not imported"); return; }
        let text;
        try { text = await readFileText(file); } catch { env.toast("Could not read that file"); return; }
        insertSvg(env, ed, text, 400);
      },
    },
    {
      id: "imageToShapes",
      label: "Image to shapes",
      keywords: ["svg", "convert", "editable", "vector", "explode"],
      when: { min: 1, types: ["image"] },
      hint: "Replaces an SVG image with editable shapes",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const images = env.selected(ed.app, { groups: false, boundText: false }).filter((el) => el.type === "image" && !el.locked);
        if (!images.length) { env.toast("Select an SVG image first"); return; }
        let files = {};
        try { files = ed.app.files ?? ed.app.getFiles?.() ?? {}; } catch { files = {}; }
        const color = strokeColor(ed);
        const out = new Map();
        let other = 0, failed = 0, skipped = 0, holes = 0;
        for (const img of images) {
          const file = files[img.fileId];
          const svg = file?.mimeType === "image/svg+xml" ? svgFromDataURL(file.dataURL) : null;
          if (!svg) { other++; continue; }
          const result = imageToShapes(img, svg, { newId: env.newId, currentColor: color });
          if (result.error) { failed++; continue; }
          skipped += result.skipped;
          holes += result.compoundFills;
          out.set(img.id, result.elements);
        }
        const notes = [];
        if (other) notes.push(`${plural(other, "image")} ${other === 1 ? "is" : "are"} not SVG and stayed`);
        if (failed) notes.push(`${plural(failed, "SVG")} could not be converted`);
        if (!out.size) { env.toast(notes.join("; ") || "Select an SVG image first"); return; }
        const added = [...out.values()].flat();
        const ok = env.apply(ed, "Image to shapes", (current) => detachRemoved(current.flatMap((el) =>
          out.has(el.id) && !el.isDeleted ? [bump(el, { isDeleted: true }), ...out.get(el.id)] : [el]), new Set(out.keys())), { select: added.map((el) => el.id) });
        if (!ok) return;
        if (skipped) notes.push(`${skipped} unsupported ${skipped === 1 ? "part" : "parts"} skipped`);
        if (holes) notes.push("holes are drawn filled");
        if (notes.length) env.toast(notes.join("; "));
      },
    },
    {
      id: "insertIcon",
      label: "Insert icon…",
      keywords: ["icon", "lucide", "symbol", "pictogram", "library"],
      when: "any",
      hint: "Searches icons and draws one as shapes",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const chosen = await chooseIcon(env, "Insert icon");
        if (!chosen) return;
        const color = strokeColor(ed);
        const result = svgToElements(iconSvg(chosen.icon, { color }), {
          size: chosen.size, center: centerOf(env, ed), newId: env.newId, groupId: env.newId(), currentColor: color,
        });
        if (result.error) { env.toast(result.error); return; }
        env.insert(ed, "Insert icon", result.elements);
      },
    },
    {
      id: "insertIconImage",
      label: "Insert icon as image…",
      keywords: ["icon", "lucide", "svg", "image", "picture"],
      when: "any",
      hint: "Searches icons and adds one as an SVG image",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const chosen = await chooseIcon(env, "Insert icon as image");
        if (!chosen) return;
        const { size } = chosen;
        const dataURL = svgToDataURL(iconSvg(chosen.icon, { color: strokeColor(ed), size }));
        const fileId = env.newId();
        if (!env.addFiles(ed, [{ id: fileId, dataURL, mimeType: "image/svg+xml", created: Date.now() }])) {
          env.toast("Could not add the icon image");
          return;
        }
        const [cx, cy] = centerOf(env, ed);
        const image = {
          ...baseElement(env.newId(), "image", cx - size / 2, cy - size / 2, size, size),
          strokeColor: "transparent", fileId, status: "saved", scale: [1, 1], crop: null,
        };
        env.insert(ed, "Insert icon as image", [image]);
      },
    },
  ];
}
