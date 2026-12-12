// Shape library: save the selection as an .excalidrawlib file, add it to the editor's Library panel or to a named library
// (a page under Plexus/Libraries), manage those libraries, and bring shapes in from a library file.
import { asOwn, watchNativeAdds } from "../host/library-watch.js";
import { libraryPages, panelHooks } from "../host/library-pages.js";
import { libraryNameFromSource, parseImportedLibrary } from "../model/library-import.js";
import { fileName, instantiateItem, itemLabel, libraryFile, libraryItems, parseLibraryFile } from "../model/library-tools.js";
import {
  DEVICE, DEVICE_LABEL, DEVICE_NOTE, NATIVE_ADD_NOTE, SYNCED_NOTE, deviceChoices, moveActionLabel, pickedChoices, resolveLibraryTarget, transferMessage,
} from "../model/library-store.js";
import { libraryRows } from "../model/resource-tools.js";
import { stampedShapeUids } from "../model/library-usage.js";
import { updateShapeUses } from "../host/shape-update.js";
import { SHAPE_CATEGORIES } from "../model/shape-taxonomy.js";
import { closeLibraryImportDialog, openLibraryImportDialog } from "../view/library-import.js";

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
    await asOwn(() => fn.call(holder, { libraryItems: items, merge: true }));
    return { ok: true };
  }
  return { missing: true };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const NO_LIBRARY = "The library is not available here";
const MAX_DEVICE_ROWS = 200;

// Opens the shared-library Import dialog (file picker, drag-drop, or URL / addLibrary link) and writes through
// the 0.43 bulk writer (`installShapes`), storing `Source::` and skipping existing shape names on re-import.
export function openLibraryImportFlow(env, { initial = null, onDone = null } = {}) {
  if (env.scripted?.()) {
    env.toast("Choose the library file or URL in the dialog; not available in a scripted run");
    return null;
  }
  const pages = env.host && env.api ? libraryPages(env) : null;
  if (!pages) {
    env.toast("Libraries are not available here");
    return null;
  }
  const existingLibraries = pages.list().map((l) => l.name);
  const dark = env.editor?.()?.app?.state?.theme === "dark";
  return openLibraryImportDialog({
    doc: env.doc,
    existingLibraries,
    initial,
    dark,
    pickFile: env.pickFile ?? pickFile,
    fetchFn: env.fetch ?? env.win?.fetch ?? globalThis.fetch,
    onImport: async ({ targetName, shapes, source, onProgress }) => {
      const res = await pages.installShapes(targetName, shapes, { source, onProgress });
      if (res.added > 0) {
        const skipNote = res.skipped ? ` (${plural(res.skipped, "existing shape")} skipped)` : "";
        const warnNote = res.warning ? `. ${res.warning}` : "";
        const errNote = res.error ? `. ${res.error}` : "";
        env.toast(`Imported ${plural(res.added, "shape")} to ${targetName}${skipNote}${errNote}${warnNote}`);
        try { onDone?.(targetName, res); } catch { /* ignore */ }
      } else if (res.skipped > 0 && !res.error) {
        env.toast(`All ${plural(res.skipped, "shape")} already exist in ${targetName}`);
        try { onDone?.(targetName, res); } catch { /* ignore */ }
      } else if (res.error) {
        env.toast(res.error, { kind: "error" });
      }
      return res;
    },
  });
}

// Reads a dropped .excalidrawlib File and opens the Import dialog pre-loaded with its items.
export async function importDroppedLibraryFile(env, file, { onDone = null } = {}) {
  if (!file) return null;
  if (file.size > MAX_FILE_BYTES) {
    env.toast("The library file is too large (5 MB limit)", { kind: "error" });
    return null;
  }
  let text;
  try { text = await readFileText(file); } catch { env.toast("Could not read the file", { kind: "error" }); return null; }
  const parsed = parseImportedLibrary(text, { newId: env.newId });
  if (parsed.error) {
    env.toast(parsed.error, { kind: "error" });
    return null;
  }
  const name = file.name || "imported.excalidrawlib";
  return openLibraryImportFlow(env, {
    initial: { items: parsed.items, source: name, suggestedName: libraryNameFromSource(name) },
    onDone,
  });
}

// Watches the open drawing for Excalidraw's own "Add to library":
// - When "Library button opens" is "Plexus library" (default), routes new shapes to the graph library from
//   resolveLibraryTarget, or opens the Plexus Library tab with the inline name field focused when that resolves to ask.
//   The device library stays untouched.
// - When "Library button opens" is "Excalidraw library", leaves the native save alone and offers to move to the graph.
export function setup(env) {
  if (typeof env.onEditorOpen !== "function") return () => {};
  let stop = () => {};
  const isPlexusLibrary = () => env.settings?.().libraryButton !== "Excalidraw library";
  const names = () => { try { return libraryPages(env).list().map((l) => l.name); } catch { return []; } };
  const moveTo = async (ids) => {
    const pages = libraryPages(env);
    const dev = pages.device();
    if (!dev) { env.toast(NO_LIBRARY); return; }
    let rows;
    try { const have = new Set(ids); rows = libraryRows((await dev.read()).filter((it) => have.has(it?.id))); } catch { env.toast("Could not read the library"); return; }
    if (!rows.length) { env.toast("Those shapes are gone"); return; }
    const list = names();
    let to = resolveLibraryTarget(env.settings?.().libraryTarget, list).target;
    if (!to || to === DEVICE) {
      const picked = await env.pick({ title: "Move to library", items: [...list.map((n) => ({ id: `lib:${n}`, label: n, detail: SYNCED_NOTE })), { id: "new", label: "New library…", detail: SYNCED_NOTE }] });
      if (!picked) return;
      if (picked.id === "new") {
        const values = await env.form({ title: "New shape library", submitLabel: "Create", fields: [{ key: "name", type: "text", label: "Name", value: "" }] });
        if (!values) return;
        const made = await pages.create(values.name);
        if (made.error) { env.toast(made.error, { kind: "error" }); return; }
        to = made.name;
      } else to = picked.id.slice(4);
    }
    env.toast("Writing to the library…");
    const res = await pages.transfer({ from: DEVICE, to, items: rows, move: true, onProgress: ({ message }) => env.toast(message) });
    if (!res.count) env.toast(res.error ?? "Nothing was moved", { kind: "error" });
    else env.toast(`${transferMessage({ move: true, count: res.count, to, skipped: res.skipped, failed: res.failed, kept: res.kept })}${res.error ? `. ${res.error}` : ""}`);
  };
  const writeAddedToGraph = async (target, added) => {
    const pages = libraryPages(env);
    const shapes = added.map((it) => ({ name: it.name ?? "", elements: it.elements ?? [] }));
    env.toast("Writing to the library…");
    const res = await pages.add(target, shapes, { onProgress: ({ message }) => env.toast(message) });
    if (res.added) {
      env.toast(`Added ${plural(res.added, "shape")} to ${target}${res.skipped ? `; ${plural(res.skipped, "shape")} left out` : ""}${res.error ? `. ${res.error}` : ""}`);
    } else {
      env.toast(res.error ?? "Nothing was added", { kind: "error" });
    }
  };
  const clearNativeToast = (app) => {
    setTimeout(() => {
      try { if (app?.state?.toast) app.updateScene?.({ appState: { toast: null }, captureUpdate: "NEVER" }); } catch { /* editor closed */ }
    }, 0);
  };
  const beforeAdd = (app) => (added) => {
    if (env.scripted?.() || !env.host || !env.api) return "pass";
    const resolved = resolveLibraryTarget(env.settings?.().libraryTarget, names());
    if (resolved.target === DEVICE) return "pass";
    clearNativeToast(app);
    if (resolved.target) {
      writeAddedToGraph(resolved.target, added).catch((error) => console.warn("[plexus] route native add failed", error));
      return "handled";
    }
    const hook = panelHooks.get(env)?.openLibraryAdd;
    if (typeof hook !== "function") return "pass";
    hook(added);
    return "handled";
  };
  const onAdded = (ids) => {
    if (env.scripted?.() || isPlexusLibrary()) return;
    env.toast(NATIVE_ADD_NOTE, { action: { label: moveActionLabel(names()), run: () => { moveTo(ids).catch((error) => console.warn("[plexus] move native shapes failed", error)); } } });
  };
  const offOpen = env.onEditorOpen((ed) => {
    stop();
    stop = watchNativeAdds(ed?.app, onAdded, {
      shouldIntercept: () => !env.scripted?.() && isPlexusLibrary(),
      beforeAdd: beforeAdd(ed?.app),
    });
  });
  const offClose = env.onEditorClose?.(() => { stop(); stop = () => {}; });
  return () => {
    stop();
    closeLibraryImportDialog();
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
  };
}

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
      items: [
        { id: "dev", label: DEVICE_LABEL, detail: DEVICE_NOTE },
        ...names.map((n) => ({ id: `lib:${n}`, label: n, detail: SYNCED_NOTE })),
        ...(withNew ? [{ id: "new", label: "New library…", detail: SYNCED_NOTE }] : []),
      ],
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

  // The library the setting names, else the user is asked. DEVICE, a library name, or null when cancelled.
  const targetFor = async (title, ask = { withNew: true, always: true }) => {
    const names = libraryNames();
    const set = resolveLibraryTarget(env.settings?.().libraryTarget, names);
    if (set.target && (set.target === DEVICE || store())) return set.target;
    if (!store()) return DEVICE;
    return chooseTarget(title, ask);
  };

  // shapes: [{ name, elements }]. Writes them to a library page and says how it went. Returns true when any went in.
  const writeToPage = async (target, shapes) => {
    if (env.scripted?.()) { env.toast("Writing to a library page is not available in a scripted run"); return false; }
    env.toast("Writing to the library…");
    const res = await store().add(target, shapes, { onProgress: ({ message }) => env.toast(message) });
    if (res.added) {
      const warnNote = res.warning ? `. ${res.warning}` : "";
      env.toast(`Added ${plural(res.added, "shape")} to ${target}${res.skipped ? `; ${plural(res.skipped, "shape")} left out` : ""}${res.error ? `. ${res.error}` : ""}${warnNote}`);
      return true;
    }
    env.toast(res.error ?? "Nothing was added", { kind: "error" });
    return false;
  };

  const itemsOf = async (target) => {
    const pages = store();
    const list = await pages.loadShapes(target);
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      const elements = await pages.loadElements(s);
      if (elements.length) {
        out.push({ id: `s${i}`, status: "unpublished", created: s.editTime || 0, name: s.name, elements });
      }
    }
    return out;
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
      hint: "Puts the selection into your default library",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const got = selectedItems(ed);
        if (!got) return;
        const target = await targetFor("Add selection to library");
        if (target == null) return;
        if (target !== DEVICE) { await writeToPage(target, got.items); return; }
        if (!(await addAll(ed, got.items))) return;
        env.toast(`Added ${plural(got.items.length, "shape")} to the library${store() ? ` (${DEVICE_NOTE.toLowerCase()})` : ""}${imageNote(got.images)}`);
      },
    },
    {
      id: "import",
      label: "Import library file…",
      keywords: ["excalidrawlib", "open", "stencil", "shapes", "load", "url", "shared"],
      when: "any",
      hint: "Imports shapes from a library file or URL",
      run: async () => {
        if (env.doc?.createElement && env.doc?.body && store()) {
          openLibraryImportFlow(env);
          return;
        }
        const ed = env.need();
        if (!ed) return;
        const items = await readLibraryFile();
        if (!items) return;
        const target = await targetFor("Import into library", {});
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
        } else items = await itemsOf(target);
        if (!items.length) { env.toast("That library has no shapes"); return; }
        const name = fileName(target === DEVICE ? "plexus-library" : target);
        if (env.scripted()) { env.toast(`Would save ${plural(items.length, "shape")} as ${name}.excalidrawlib`); return; }
        const ok = (env.download ?? download)(env.doc, `${name}.excalidrawlib`, libraryFile(items, { source: "plexus" }));
        if (ok === false) { env.toast("Could not download the file"); return; }
        env.toast(`Saved ${plural(items.length, "shape")} to ${name}.excalidrawlib`);
      },
    },
    {
      id: "moveDevice",
      label: "Move device shapes…",
      keywords: ["stencil", "shapes", "computer", "sync", "graph", "copy"],
      when: "any",
      interactive: true,
      hint: "Moves shapes from this computer into a graph library",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        if (env.scripted?.()) { env.toast("Choose the shapes in the form; not available in a scripted run"); return; }
        const pages = store();
        if (!pages) { env.toast("Libraries are not available here"); return; }
        const dev = pages.device();
        if (!dev) { env.toast(NO_LIBRARY); return; }
        let rows;
        try { rows = libraryRows(await dev.read()); } catch { env.toast("Could not read the library"); return; }
        if (!rows.length) { env.toast("No shapes are saved on this computer"); return; }
        const choices = deviceChoices(rows.slice(0, MAX_DEVICE_ROWS));
        const names = libraryNames();
        const prev = last.get("moveDevice") ?? {};
        const hold = names.includes(prev.target) ? prev.target : names[0] ?? "new";
        const values = await env.form({
          title: "Move device shapes",
          submitLabel: "Go",
          fields: [
            ...choices.map((c) => ({ key: c.key, type: "checkbox", label: c.label, value: true })),
            { key: "target", type: "select", label: "Library", value: hold, options: [...names.map((n) => ({ value: n, label: n })), { value: "new", label: "New library…" }] },
            { key: "mode", type: "radio", label: "Then", value: prev.mode ?? "move", options: [{ value: "move", label: "Move (remove from this computer)" }, { value: "copy", label: "Copy (keep here too)" }] },
          ],
        });
        if (!values) return;
        const picked = pickedChoices(choices, values);
        if (!picked.length) { env.toast("Tick at least one shape"); return; }
        let to = values.target;
        if (to === "new") { to = await createNamed(); if (!to) return; }
        const move = values.mode !== "copy";
        last.set("moveDevice", { target: to, mode: move ? "move" : "copy" });
        env.toast("Writing to the library…");
        const res = await pages.transfer({ from: DEVICE, to, items: picked, move, onProgress: ({ message }) => env.toast(message) });
        if (!res.count) { env.toast(res.error ?? "Nothing was copied", { kind: "error" }); return; }
        env.toast(`${transferMessage({ move, count: res.count, to, skipped: res.skipped, failed: res.failed, kept: res.kept })}${res.error ? `. ${res.error}` : ""}`);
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
      id: "upgradeLibrary",
      label: "Upgrade library storage…",
      keywords: ["stencil", "shapes", "upgrade", "migrate", "storage", "compact"],
      when: "any",
      hint: "Converts a library from drawings to compact shape blocks",
      run: async () => {
        if (!store()) { env.toast("Libraries are not available here"); return; }
        if (env.scripted?.()) { env.toast("Upgrading library storage is not available in a scripted run"); return; }
        const name = await chooseNamed("Upgrade library storage");
        if (!name) return;
        env.toast(`Upgrading ${name}…`);
        const res = await store().upgradeLibrary(name, { onProgress: ({ message }) => env.toast(message) });
        if (res.alreadyUpgraded) {
          env.toast(`${name} is already using the new storage format`);
          return;
        }
        if (res.upgraded > 0) {
          const failNote = res.failed ? ` (${res.failed} kept in old format)` : "";
          env.toast(`Upgraded ${plural(res.upgraded, "shape")} in ${name}${failNote}`);
          return;
        }
        env.toast(res.error ?? `Could not upgrade shapes in ${name}`, { kind: "error" });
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
    {
      id: "update-uses",
      label: "Update all uses of this shape",
      keywords: ["library", "shape", "replace", "refresh", "copies", "sync"],
      when: { min: 1 },
      interactive: true,
      hint: "Swaps every copy for the current library version",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const pages = store();
        if (!pages) { env.toast("Libraries are not available here"); return; }
        const uid = stampedShapeUids(env.selected(ed.app))[0];
        if (!uid) { env.toast("Select a shape from a graph library"); return; }
        let shape = null;
        for (const lib of pages.list()) {
          const rows = await pages.loadShapes(lib.name, { force: true });
          shape = rows.find((s) => (s.blockUid ?? s.uid) === uid) ?? null;
          if (shape) break;
        }
        if (!shape) { env.toast("That shape is not in a library any more"); return; }
        const elements = await pages.loadElements(shape);
        const drawings = pages.usageFor([uid]).get(uid)?.drawings ?? [];
        await updateShapeUses(env, { uid, name: shape.name, elements, drawings });
      },
    },
    {
      id: "askShape",
      label: "Ask for a new shape…",
      keywords: ["request", "agent", "create", "draw", "shape", "ai", "claude", "words"],
      when: "any",
      hint: "Writes a shape request block for an agent to draw",
      run: async () => {
        const pages = store();
        if (!pages) { env.toast("Libraries are not available here"); return; }
        const names = libraryNames();
        const libField = names.length
          ? {
            key: "library",
            type: "select",
            label: "Target library",
            value: names[0],
            options: [...names.map((n) => ({ value: n, label: n })), { value: "__new__", label: "New library…" }],
          }
          : { key: "library", type: "text", label: "Target library", value: "My shapes" };
        const values = await env.form({
          title: "Ask for a new shape",
          submitLabel: "Save request",
          fields: [
            { key: "description", type: "text", label: "Description", value: "", placeholder: "e.g. Lab flask with bubbles" },
            {
              key: "category",
              type: "select",
              label: "Category",
              value: SHAPE_CATEGORIES[0].id,
              options: SHAPE_CATEGORIES.map((c) => ({ value: c.id, label: c.name })),
            },
            libField,
          ],
        });
        if (!values) return;
        let targetLib = values.library;
        if (targetLib === "__new__") {
          targetLib = await createNamed();
          if (!targetLib) return;
        }
        const res = await pages.createShapeRequest({
          description: values.description,
          category: values.category,
          library: targetLib,
        });
        if (!res.ok) { env.toast(res.error ?? "Could not save shape request", { kind: "error" }); return; }
        env.toast(`Saved shape request to ${res.page}`);
      },
    },
  ];
}
