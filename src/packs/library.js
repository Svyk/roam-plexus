// Shape library: save the selection as an .excalidrawlib file, add it to the editor's Library panel, and bring
// shapes in from a library file.
import { fileName, instantiateItem, itemLabel, libraryFile, libraryItems, parseLibraryFile } from "../model/library-tools.js";

export const id = "library";
export const group = "Shape library";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
const last = new Map();

// Opens the system file picker for one file. Resolves the File, or null when the picker closes without one.
export function pickFile(doc, accept, win = doc?.defaultView) {
  return new Promise((resolve) => {
    if (!doc?.createElement || !doc.body) { resolve(null); return; }
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = accept;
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

function readFileText(file) {
  if (typeof file?.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

// Downloads `text` as a file through a Blob and a temporary anchor on `doc`.
export function download(doc, name, text) {
  const win = doc?.defaultView;
  const BlobCtor = win?.Blob ?? globalThis.Blob;
  const urls = win?.URL?.createObjectURL ? win.URL : globalThis.URL;
  if (!doc?.createElement || !doc.body || !BlobCtor || !urls?.createObjectURL) return false;
  const url = urls.createObjectURL(new BlobCtor([text], { type: "application/json" }));
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { try { urls.revokeObjectURL(url); } catch { /* already gone */ } }, 10000);
  return true;
}

// The editor's own library call, found at run time. Resolves { ok } or { missing: true }.
export async function addToLibrary(app, items) {
  for (const holder of [app, app?.library, app?.api]) {
    const fn = holder?.updateLibrary;
    if (typeof fn !== "function") continue;
    await fn.call(holder, { libraryItems: items, merge: true });
    return { ok: true };
  }
  return { missing: true };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const NO_LIBRARY = "The library is not available here";

export function commands(env) {
  const selectedItems = (ed) => {
    const els = env.selected(ed.app);
    if (!els.length) { env.toast("Select something first"); return null; }
    const { items, images } = libraryItems(els, els.map((el) => el.id), { newId: env.newId });
    if (!items.length) {
      env.toast(images ? "Images cannot go into a library file" : "Select something first");
      return null;
    }
    return { items, images };
  };
  const imageNote = (images) => (images ? `; ${plural(images, "image")} left out` : "");

  const readLibraryFile = async () => {
    if (env.scripted?.()) { env.toast("Choose the file in the picker; not available in a scripted run"); return null; }
    const file = await (env.pickFile ?? pickFile)(env.doc, ".excalidrawlib,.json,application/json");
    if (!file) return null;
    if (file.size > MAX_FILE_BYTES) { env.toast("The library file is too large (5 MB limit)"); return null; }
    let text;
    try { text = await readFileText(file); } catch { env.toast("Could not read the file"); return null; }
    const parsed = parseLibraryFile(text, { newId: env.newId });
    if (parsed.error) { env.toast(parsed.error); return null; }
    return parsed.items;
  };

  const addAll = async (ed, items) => {
    try {
      const res = await addToLibrary(ed.app, items);
      if (res.missing) { env.toast(NO_LIBRARY); return false; }
    } catch (error) {
      console.warn("[plexus] library add failed", error);
      env.toast("Could not add to the library", { kind: "error" });
      return false;
    }
    return true;
  };

  return [
    {
      id: "save",
      label: "Save selection as library…",
      keywords: ["excalidrawlib", "download", "export", "stencil", "shapes"],
      when: { min: 1 },
      hint: "Downloads the selection as a shape library file",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const got = selectedItems(ed);
        if (!got) return;
        const values = await env.form({
          title: "Save as library file",
          submitLabel: "Download",
          fields: [{ key: "name", type: "text", label: "File name", value: last.get("save") ?? "plexus-library", hint: "Saved as <name>.excalidrawlib" }],
        });
        if (!values) return;
        const name = fileName(values.name);
        if (env.scripted()) { env.toast(`Would save ${plural(got.items.length, "shape")} as ${name}.excalidrawlib`); return; }
        last.set("save", name);
        const ok = (env.download ?? download)(env.doc, `${name}.excalidrawlib`, libraryFile(got.items, { source: "plexus" }));
        if (ok === false) { env.toast("Could not download the file"); return; }
        env.toast(`Saved ${plural(got.items.length, "shape")} to ${name}.excalidrawlib${imageNote(got.images)}`);
      },
    },
    {
      id: "add",
      label: "Add selection to library",
      keywords: ["stencil", "shapes", "panel", "save"],
      when: { min: 1 },
      hint: "Puts the selection into the editor's library panel",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const got = selectedItems(ed);
        if (!got) return;
        if (!(await addAll(ed, got.items))) return;
        env.toast(`Added ${plural(got.items.length, "shape")} to the library${imageNote(got.images)}`);
      },
    },
    {
      id: "import",
      label: "Import library file…",
      keywords: ["excalidrawlib", "open", "stencil", "shapes", "load"],
      when: "any",
      hint: "Adds every shape in a library file to the panel",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const items = await readLibraryFile();
        if (!items) return;
        if (!(await addAll(ed, items))) return;
        env.toast(`Added ${plural(items.length, "shape")} to the library`);
      },
    },
    {
      id: "insert",
      label: "Insert from library file…",
      keywords: ["excalidrawlib", "stencil", "shape", "place"],
      when: "any",
      hint: "Places one shape from a library file",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const items = await readLibraryFile();
        if (!items) return;
        const chosen = await env.pick({ title: "Insert shape", items: items.map((item, i) => ({ id: item.id, label: itemLabel(item, i) })) });
        if (!chosen) return;
        const item = items.find((it) => it.id === chosen.id);
        if (!item) return;
        const elements = instantiateItem(item, env.center(ed.app), { newId: env.newId });
        if (!elements.length) { env.toast("That shape is empty"); return; }
        env.insert(ed, "Insert library shape", elements);
      },
    },
  ];
}
