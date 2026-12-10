// Shape library: save the selection as an .excalidrawlib file, add it to the editor's Library panel or to a named library
// (a page under Plexus/Libraries), manage those libraries, and bring shapes in from a library file.
import { libraryPages } from "../host/library-pages.js";
import { fileName, instantiateItem, itemLabel, libraryFile, libraryItems, parseLibraryFile } from "../model/library-tools.js";
import { DEVICE, DEVICE_LABEL } from "../model/library-store.js";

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

  // ---- named libraries (pages under Plexus/Libraries)
  const store = () => (env.host && env.api ? libraryPages(env) : null);
  const libraryNames = () => store()?.list().map((l) => l.name) ?? [];

  const createNamed = async () => {
    const values = await env.form({ title: "New shape library", submitLabel: "Create", fields: [{ key: "name", type: "text", label: "Name", value: "" }] });
    if (!values) return null;
    const made = await store().create(values.name);
    if (made.error) { env.toast(made.error, { kind: "error" }); return null; }
    return made.name;
  };

  // DEVICE, a library name, or null when the user cancelled. Without any named library the editor library is the only
  // target and nothing is asked (unless `always`).
  const chooseTarget = async (title, { withNew: wantNew = false, always = false } = {}) => {
    const withNew = wantNew && !!store();
    const names = libraryNames();
    if (!names.length && !withNew && !always) return DEVICE;
    const picked = await env.pick({
      title,
      items: [{ id: "dev", label: DEVICE_LABEL }, ...names.map((n) => ({ id: `lib:${n}`, label: n })), ...(withNew ? [{ id: "new", label: "New library…" }] : [])],
    });
    if (!picked) return null;
    if (picked.id === "new") return createNamed();
    return picked.id === "dev" ? DEVICE : picked.id.slice(4);
  };

  const chooseNamed = async (title) => {
    const names = libraryNames();
    if (!names.length) { env.toast("No libraries yet. Use New shape library…"); return null; }
    const picked = await env.pick({ title, items: names.map((n) => ({ id: n, label: n })) });
    return picked ? picked.id : null;
  };

  // shapes: [{ name, elements }]. Writes them to a library page and says how it went. Returns true when any went in.
  const writeToPage = async (target, shapes) => {
    if (env.scripted?.()) { env.toast("Writing to a library page opens the editor; not available in a scripted run"); return false; }
    env.toast("Writing to the library…");
    const res = await store().add(target, shapes);
    if (res.added) {
      env.toast(`Added ${plural(res.added, "shape")} to ${target}${res.skipped ? `; ${plural(res.skipped, "shape")} left out` : ""}${res.error ? `. ${res.error}` : ""}`);
      return true;
    }
    env.toast(res.error ?? "Nothing was added", { kind: "error" });
    return false;
  };

  const itemsOf = (target) => {
    const pages = store();
    return pages.shapes(target).map((s, i) => ({ id: `s${i}`, status: "unpublished", created: s.editTime || 0, name: s.name, elements: pages.elementsOf(s) })).filter((it) => it.elements.length);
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
      hint: "Adds every shape in a library file to a library",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const items = await readLibraryFile();
        if (!items) return;
        const target = await chooseTarget("Import into library");
        if (target == null) return;
        if (target !== DEVICE) { await writeToPage(target, items); return; }
        if (!(await addAll(ed, items))) return;
        env.toast(`Added ${plural(items.length, "shape")} to the library`);
      },
    },
    {
      id: "saveTo",
      label: "Save selection to library…",
      keywords: ["stencil", "shapes", "named", "collection", "add"],
      when: { min: 1 },
      hint: "Saves the selection to a library you pick",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const got = selectedItems(ed);
        if (!got) return;
        const target = await chooseTarget("Save selection to library", { withNew: true, always: true });
        if (target == null) return;
        if (target === DEVICE) {
          if (!(await addAll(ed, got.items))) return;
          env.toast(`Added ${plural(got.items.length, "shape")} to the library${imageNote(got.images)}`);
          return;
        }
        await writeToPage(target, got.items);
      },
    },
    {
      id: "export",
      label: "Export library to file…",
      keywords: ["excalidrawlib", "download", "save", "stencil", "shapes"],
      when: "any",
      hint: "Downloads a whole library as a shape library file",
      run: async () => {
        const target = await chooseTarget("Export library", { always: true });
        if (target == null) return;
        let items;
        if (target === DEVICE) {
          const dev = store()?.device();
          if (!dev) { env.toast(NO_LIBRARY); return; }
          try { items = await dev.read(); } catch { env.toast("Could not read the library"); return; }
        } else items = itemsOf(target);
        if (!items.length) { env.toast("That library has no shapes"); return; }
        const name = fileName(target === DEVICE ? "plexus-library" : target);
        if (env.scripted()) { env.toast(`Would save ${plural(items.length, "shape")} as ${name}.excalidrawlib`); return; }
        const ok = (env.download ?? download)(env.doc, `${name}.excalidrawlib`, libraryFile(items, { source: "plexus" }));
        if (ok === false) { env.toast("Could not download the file"); return; }
        env.toast(`Saved ${plural(items.length, "shape")} to ${name}.excalidrawlib`);
      },
    },
    {
      id: "newLibrary",
      label: "New shape library…",
      keywords: ["stencil", "shapes", "create", "named", "page"],
      when: "any",
      hint: "Creates a library on the page Plexus/Libraries/<name>",
      run: async () => {
        if (!store()) { env.toast("Libraries are not available here"); return; }
        const name = await createNamed();
        if (name) env.toast(`Created library ${name}`);
      },
    },
    {
      id: "renameLibrary",
      label: "Rename shape library…",
      keywords: ["stencil", "shapes", "named", "title"],
      when: "any",
      hint: "Renames a library and its page",
      run: async () => {
        if (!store()) { env.toast("Libraries are not available here"); return; }
        const from = await chooseNamed("Rename library");
        if (!from) return;
        const values = await env.form({ title: "Rename shape library", submitLabel: "Rename", fields: [{ key: "name", type: "text", label: "Name", value: from }] });
        if (!values) return;
        const res = await store().rename(from, values.name);
        if (res.error) { env.toast(res.error, { kind: "error" }); return; }
        env.toast(`Renamed to ${res.name}`);
      },
    },
    {
      id: "deleteLibrary",
      label: "Delete shape library…",
      keywords: ["stencil", "shapes", "named", "remove"],
      when: "any",
      hint: "Deletes a library page; drawings keep their copies",
      run: async () => {
        if (!store()) { env.toast("Libraries are not available here"); return; }
        const name = await chooseNamed("Delete library");
        if (!name) return;
        const sure = await env.pick({ title: `Delete “${name}”?`, items: [{ id: "yes", label: "Delete library and its shapes" }, { id: "no", label: "Keep it" }] });
        if (sure?.id !== "yes") return;
        const res = await store().remove(name);
        if (res.error) { env.toast(res.error, { kind: "error" }); return; }
        env.toast(`Deleted library ${name}`);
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
