import {
  IMPORT_PREVIEW_LIMIT, decodeLibraryUrl, guessCategoryForLibrary, libraryNameFromSource, parseImportedLibrary, prepareImportedShapes,
} from "../model/library-import.js";
import { checkLibraryName } from "../model/library-store.js";
import { MAX_BYTES } from "../model/library-tools.js";
import { renderShapeSvg } from "../model/shape-svg.js";
import { SHAPE_CATEGORIES } from "../model/shape-taxonomy.js";

// Modal dialog for importing a shared .excalidrawlib file (file picker, drag-drop, or URL / Add to Excalidraw link).
// One dialog open at a time, full keyboard isolation from Roam/Excalidraw, dark/light theme support.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];

let current = null;

export function closeLibraryImportDialog() {
  current?.close();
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

// Fetches a library URL without credentials (`credentials: "omit"`), checking byte limit and parsing v1/v2 formats.
export async function fetchLibraryFromUrl(rawUrl, { fetchFn = globalThis.fetch } = {}) {
  const decoded = decodeLibraryUrl(rawUrl);
  if (decoded.error) return { ok: false, error: decoded.error, networkError: false };
  if (typeof fetchFn !== "function") {
    return { ok: false, error: "Network download is not available here. Download the file in your browser and choose it below.", networkError: true };
  }
  let response;
  try {
    response = await fetchFn(decoded.url, { credentials: "omit" });
  } catch {
    return {
      ok: false,
      error: "Could not download that library (network or CORS blocked). Download the file in your browser and choose it below.",
      networkError: true,
    };
  }
  if (!response || !response.ok) {
    const status = response?.status ? ` (HTTP ${response.status})` : "";
    return {
      ok: false,
      error: `Could not download that library${status}. Download the file in your browser and choose it below.`,
      networkError: true,
    };
  }
  let text;
  try {
    text = await response.text();
  } catch {
    return {
      ok: false,
      error: "Could not read the downloaded library. Download the file in your browser and choose it below.",
      networkError: true,
    };
  }
  if (text.length > MAX_BYTES) {
    return { ok: false, error: "The library file is too large (5 MB limit).", networkError: false };
  }
  const parsed = parseImportedLibrary(text);
  if (parsed.error) return { ok: false, error: parsed.error, networkError: false };
  return {
    ok: true,
    items: parsed.items,
    source: decoded.url,
    suggestedName: decoded.suggestedName,
  };
}

// openLibraryImportDialog({ doc, existingLibraries, initial, pickFile, fetchFn, onImport, onClose, dark, zIndex })
// initial?: { items, source, suggestedName }
// onImport({ targetName, isNew, category, shapes, source, onProgress }) -> Promise<{ ok, error? }>
export function openLibraryImportDialog({
  doc,
  existingLibraries = [],
  initial = null,
  pickFile = null,
  fetchFn = globalThis.fetch,
  onImport = async () => ({ ok: true }),
  onClose = () => {},
  dark = false,
  zIndex = 100006,
} = {}) {
  if (!doc?.createElement || !doc.body) return null;
  if (current) current.close();

  const libs = Array.isArray(existingLibraries) ? existingLibraries.filter(Boolean) : [];
  const listeners = [];
  let done = false;
  let busy = false;
  let handle = null;
  let loaded = null; // { items, source, suggestedName }

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    listeners.push(() => node.removeEventListener?.(type, fn, opts));
  };

  const root = mk("div", `plexus-portal plexus-lib-import${dark ? " plexus-dark" : ""}`);
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", "Import library");
  root.setAttribute?.("tabindex", "-1");

  const title = mk("div", "plexus-lib-import-title", "Import shape library");

  // ---- source chooser (file picker + URL input)
  const sourceBox = mk("div", "plexus-lib-import-source");
  const fileRow = mk("div", "plexus-lib-import-row");
  const chooseBtn = mk("button", "plexus-toolbar-button plexus-lib-import-choose", "Choose file…");
  chooseBtn.type = "button";
  const sourceHint = mk("span", "plexus-lib-import-hint", "or drop a .excalidrawlib file here");
  fileRow.append(chooseBtn, sourceHint);

  const urlRow = mk("div", "plexus-lib-import-row");
  const urlInput = mk("input", "plexus-form-input plexus-lib-import-url");
  urlInput.type = "url";
  urlInput.placeholder = "Paste a .excalidrawlib URL or Add to Excalidraw link";
  urlInput.setAttribute?.("aria-label", "Library URL");
  const fetchBtn = mk("button", "plexus-toolbar-button plexus-lib-import-fetch", "Load URL");
  fetchBtn.type = "button";
  urlRow.append(urlInput, fetchBtn);
  sourceBox.append(fileRow, urlRow);

  // ---- options + preview (shown once items are loaded)
  const configBox = mk("div", "plexus-lib-import-config");
  configBox.hidden = true;

  const summary = mk("div", "plexus-lib-import-summary", "");

  const targetSection = mk("div", "plexus-form-row");
  targetSection.append(mk("label", "plexus-form-label", "Target library"));
  const modeRow = mk("div", "plexus-lib-import-modes");
  const newLabel = mk("label", "plexus-form-radio");
  const newRadio = mk("input", "plexus-form-input");
  newRadio.type = "radio";
  newRadio.name = "plexus-lib-import-mode";
  newRadio.value = "new";
  newRadio.checked = true;
  newLabel.append(newRadio, mk("span", "", "New library"));

  const existLabel = mk("label", "plexus-form-radio");
  const existRadio = mk("input", "plexus-form-input");
  existRadio.type = "radio";
  existRadio.name = "plexus-lib-import-mode";
  existRadio.value = "existing";
  existLabel.append(existRadio, mk("span", "", "Existing library"));
  existLabel.hidden = libs.length === 0;
  modeRow.append(newLabel, existLabel);

  const newNameInput = mk("input", "plexus-form-input plexus-lib-import-name");
  newNameInput.type = "text";
  newNameInput.placeholder = "Library name";
  newNameInput.setAttribute?.("aria-label", "New library name");

  const existSelect = mk("select", "plexus-form-input plexus-lib-import-existing");
  existSelect.setAttribute?.("aria-label", "Existing library");
  for (const name of libs) {
    const opt = mk("option", "", name);
    opt.value = name;
    existSelect.append(opt);
  }
  existSelect.hidden = true;
  targetSection.append(modeRow, newNameInput, existSelect);

  const catSection = mk("div", "plexus-form-row");
  catSection.append(mk("label", "plexus-form-label", "Category for all shapes"));
  const catSelect = mk("select", "plexus-form-input plexus-lib-import-category");
  catSelect.setAttribute?.("aria-label", "Category");
  const noneOpt = mk("option", "", "No category");
  noneOpt.value = "";
  catSelect.append(noneOpt);
  for (const cat of SHAPE_CATEGORIES) {
    const opt = mk("option", "", cat.name);
    opt.value = cat.id;
    catSelect.append(opt);
  }
  catSection.append(catSelect);

  const previewTitle = mk("div", "plexus-form-label", "Preview");
  const previewGrid = mk("div", "plexus-lib-import-grid");
  previewGrid.setAttribute?.("role", "list");

  configBox.append(summary, targetSection, catSection, previewTitle, previewGrid);

  const statusLine = mk("div", "plexus-lib-import-status", "");
  const errorLine = mk("div", "plexus-form-error plexus-lib-import-error", "");

  const actions = mk("div", "plexus-form-actions");
  const importBtn = mk("button", "plexus-toolbar-button plexus-lib-import-submit", "Import");
  importBtn.type = "button";
  importBtn.disabled = true;
  const cancelBtn = mk("button", "plexus-toolbar-button plexus-lib-import-cancel", "Cancel");
  cancelBtn.type = "button";
  actions.append(importBtn, cancelBtn);

  root.append(title, sourceBox, configBox, statusLine, errorLine, actions);

  const activeTargetName = () => (existRadio.checked && libs.length ? existSelect.value : newNameInput.value);

  const syncTargetMode = () => {
    const useExisting = existRadio.checked && libs.length > 0;
    newNameInput.hidden = useExisting;
    existSelect.hidden = !useExisting;
    renderPreview();
  };

  const renderPreview = () => {
    if (!loaded) return;
    const libName = activeTargetName() || loaded.suggestedName || "Imported library";
    const prepared = prepareImportedShapes(loaded.items, { libraryName: libName, category: catSelect.value || null });
    const total = prepared.length;
    const shown = prepared.slice(0, IMPORT_PREVIEW_LIMIT);
    summary.textContent = total > IMPORT_PREVIEW_LIMIT
      ? `${total} shapes (previewing first ${IMPORT_PREVIEW_LIMIT})`
      : `${total} ${total === 1 ? "shape" : "shapes"}`;
    previewGrid.replaceChildren();
    for (const shape of shown) {
      const tile = mk("div", "plexus-lib-import-tile");
      tile.setAttribute?.("role", "listitem");
      const thumb = mk("div", "plexus-lib-import-thumb");
      const svg = renderShapeSvg(shape.elements, { width: 84, height: 56 });
      if (svg) thumb.innerHTML = svg;
      const caption = mk("div", "plexus-lib-import-caption", shape.name);
      caption.title = shape.name;
      tile.append(thumb, caption);
      previewGrid.append(tile);
    }
  };

  const applyLoaded = ({ items, source, suggestedName }) => {
    loaded = {
      items,
      source: String(source ?? ""),
      suggestedName: suggestedName || libraryNameFromSource(source),
    };
    errorLine.textContent = "";
    statusLine.textContent = loaded.source ? `Source: ${loaded.source}` : "";
    const exactMatch = libs.find((n) => n.toLowerCase() === loaded.suggestedName.toLowerCase());
    if (exactMatch) {
      existRadio.checked = true;
      newRadio.checked = false;
      existSelect.value = exactMatch;
      newNameInput.value = loaded.suggestedName;
    } else {
      newRadio.checked = true;
      existRadio.checked = false;
      newNameInput.value = loaded.suggestedName;
    }
    const guess = guessCategoryForLibrary(loaded.suggestedName);
    catSelect.value = guess ?? "";
    configBox.hidden = false;
    importBtn.disabled = false;
    syncTargetMode();
  };

  const loadFile = async (file) => {
    if (!file || busy) return;
    errorLine.textContent = "";
    if (file.size > MAX_BYTES) {
      errorLine.textContent = "The library file is too large (5 MB limit).";
      return;
    }
    let text;
    try {
      text = await readFileText(file);
    } catch {
      errorLine.textContent = "Could not read that file.";
      return;
    }
    const parsed = parseImportedLibrary(text);
    if (parsed.error) {
      errorLine.textContent = parsed.error;
      return;
    }
    const name = file.name || "imported.excalidrawlib";
    applyLoaded({ items: parsed.items, source: name, suggestedName: libraryNameFromSource(name) });
  };

  const handleChooseFile = async () => {
    if (busy || typeof pickFile !== "function") return;
    const file = await pickFile(doc, ".excalidrawlib,.json,application/json");
    if (file) await loadFile(file);
  };

  const handleLoadUrl = async () => {
    if (busy) return;
    errorLine.textContent = "";
    statusLine.textContent = "Downloading library…";
    fetchBtn.disabled = true;
    chooseBtn.disabled = true;
    try {
      const res = await fetchLibraryFromUrl(urlInput.value, { fetchFn });
      if (done) return;
      if (!res.ok) {
        statusLine.textContent = "";
        errorLine.textContent = res.error;
        if (res.networkError) chooseBtn.focus?.();
        return;
      }
      applyLoaded(res);
    } finally {
      if (!done) {
        fetchBtn.disabled = false;
        chooseBtn.disabled = false;
      }
    }
  };

  const handleImport = async () => {
    if (!loaded || busy || done) return;
    errorLine.textContent = "";
    const isNew = !(existRadio.checked && libs.length > 0);
    let targetName;
    if (isNew) {
      const check = checkLibraryName(newNameInput.value, libs);
      if (check.error) {
        errorLine.textContent = check.error;
        newNameInput.focus?.();
        return;
      }
      targetName = check.name;
    } else {
      targetName = existSelect.value;
      if (!targetName) {
        errorLine.textContent = "Pick an existing library";
        return;
      }
    }
    const category = catSelect.value || null;
    const shapes = prepareImportedShapes(loaded.items, { libraryName: targetName, category });
    if (!shapes.length) {
      errorLine.textContent = "No usable shapes to import";
      return;
    }
    busy = true;
    importBtn.disabled = true;
    fetchBtn.disabled = true;
    chooseBtn.disabled = true;
    cancelBtn.disabled = true;
    statusLine.textContent = `Importing ${shapes.length} ${shapes.length === 1 ? "shape" : "shapes"}…`;
    try {
      const res = await onImport({
        targetName,
        isNew,
        category,
        shapes,
        source: loaded.source,
        onProgress: ({ message }) => {
          if (!done && message) statusLine.textContent = message;
        },
      });
      if (done) return;
      if (res && res.error && !res.added) {
        errorLine.textContent = res.error;
        statusLine.textContent = "";
        busy = false;
        importBtn.disabled = false;
        fetchBtn.disabled = false;
        chooseBtn.disabled = false;
        cancelBtn.disabled = false;
        return;
      }
      busy = false;
      close();
    } catch (err) {
      if (done) return;
      errorLine.textContent = String(err?.message || err || "Import failed");
      statusLine.textContent = "";
      busy = false;
      importBtn.disabled = false;
      fetchBtn.disabled = false;
      chooseBtn.disabled = false;
      cancelBtn.disabled = false;
    }
  };

  function close() {
    if (done) return;
    done = true;
    for (const off of listeners.splice(0)) { try { off(); } catch { /* gone */ } }
    try { root.remove?.(); } catch { /* detached */ }
    if (current === handle) current = null;
    try { onClose(); } catch (error) { console.warn("[plexus] import dialog close failed", error); }
  }

  on(chooseBtn, "click", (e) => { e.stopPropagation?.(); handleChooseFile().catch(() => {}); });
  on(fetchBtn, "click", (e) => { e.stopPropagation?.(); handleLoadUrl().catch(() => {}); });
  on(importBtn, "click", (e) => { e.stopPropagation?.(); handleImport().catch(() => {}); });
  on(cancelBtn, "click", (e) => { e.stopPropagation?.(); if (!busy) close(); });
  on(newRadio, "change", syncTargetMode);
  on(existRadio, "change", syncTargetMode);
  on(existSelect, "change", renderPreview);
  on(newNameInput, "input", renderPreview);
  on(catSelect, "change", renderPreview);

  on(urlInput, "keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault?.();
      e.stopPropagation?.();
      handleLoadUrl().catch(() => {});
    }
  });

  // File drop directly onto the dialog
  on(root, "dragover", (e) => {
    if (busy) return;
    e.preventDefault?.();
    root.classList?.add("is-drop-target");
  });
  on(root, "dragleave", () => { root.classList?.remove("is-drop-target"); });
  on(root, "drop", (e) => {
    root.classList?.remove("is-drop-target");
    if (busy) return;
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    loadFile(file).catch(() => {});
  });

  const onKey = (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape" && !busy) {
      e.preventDefault?.();
      close();
    }
  };
  for (const node of [root, urlInput, newNameInput, existSelect, catSelect]) {
    on(node, "keydown", onKey);
    for (const type of ISOLATED) on(node, type, (e) => e.stopPropagation?.());
  }

  if (initial?.items?.length) {
    applyLoaded(initial);
  }

  try {
    doc.body.append(root);
    (initial?.items?.length ? newNameInput : urlInput).focus?.();
  } catch (error) {
    console.warn("[plexus] import dialog mount failed", error);
    close();
    return null;
  }

  handle = {
    el: root,
    close,
    isOpen: () => !done,
    loadFile,
    loadUrl: handleLoadUrl,
    submit: handleImport,
  };
  current = handle;
  return handle;
}
