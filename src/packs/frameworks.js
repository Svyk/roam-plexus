// Thinking frameworks pack: drop a ready-made framework (SWOT, fishbone, canvases, ...) into the open drawing as one named frame.
// setup() also offers them once, as a quiet chip, when a drawing opens with nothing in it.
// All geometry lives in src/model/framework-layouts.js and the data in src/model/framework-catalog.js.
import { CATALOG_VERSION, diffLibraryShapes, findFramework, frameworksByGroup } from "../model/framework-catalog.js";
import { buildFramework, placeFramework, referenceCard, translateElements } from "../model/framework-layouts.js";
import { libraryPages } from "../host/library-pages.js";
import { decodeLibraryUrl, parseImportedLibrary, parseSourceLine, prepareImportedShapes } from "../model/library-import.js";

export const id = "frameworks";
export const group = "Frameworks";

function insertFramework(env, editor, fw) {
  const ctx = { measure: env.measure, newId: env.newId };
  let built;
  try {
    built = buildFramework(fw, { ...ctx, origin: { x: 0, y: 0 } });
  } catch (error) {
    console.warn("[plexus] framework build failed", error);
    return env.toast("Could not build that framework");
  }
  const frame = built[built.length - 1];
  const spot = placeFramework(env.live(editor.app), env.center(editor.app), { width: frame.width, height: frame.height });
  translateElements(built, spot.x, spot.y);
  const done = env.apply(editor, `Framework: ${fw.name}`, (current) => [...current, ...built], { select: [frame.id] });
  if (done) {
    try { editor.app?.scrollToContent?.(frame, { fitToContent: true, animate: false }); } catch (error) { console.warn("[plexus] framework fit failed", error); }
  }
  return done;
}

// One list, the eight groups as sections. A picker that ignores `group` and `detail` still shows every name; the group
// name is also a keyword so searching for it still works.
function pickFramework(env, title) {
  const items = frameworksByGroup().flatMap((g) => g.items.map((f) => ({ id: f.id, label: f.name, group: g.name, detail: f.use, keywords: [g.name, f.summary] })));
  return env.pick({ title, items }).then((chosen) => (chosen ? findFramework(chosen.id) : null));
}

async function chooseAndInsert(env, title) {
  const editor = env.need();
  if (!editor) return false;
  const fw = await pickFramework(env, title);
  if (!fw) return false;
  const current = env.editor?.() ?? editor;
  insertFramework(env, current?.drawingUid === editor.drawingUid ? current : editor, fw);
  return true;
}

// ---- NEW-03: Check library updates… (only when a person or script runs it; nothing is fetched on load) ----
const LIB_FETCH_CAP = 5 * 1024 * 1024;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The synced libraries whose page has a Source:: http(s) link: [{ name, source, url }].
export function sourcedLibraries(env, pages) {
  const out = [];
  for (const lib of pages.list()) {
    const uid = pages.pageUid(lib.name);
    let kids = [];
    try { kids = env.host?.pullBlock?.(uid)?.children ?? []; } catch { kids = []; }
    const line = kids.map((c) => parseSourceLine(c?.string)).find(Boolean);
    if (!line) continue;
    const decoded = decodeLibraryUrl(line);
    if (decoded.url) out.push({ name: lib.name, source: line, url: decoded.url });
  }
  return out;
}

async function fetchLibrary(fetchFn, url) {
  const res = await fetchFn(url, { cache: "no-store" });
  if (!res?.ok) throw new Error(`HTTP ${res?.status ?? "error"}`);
  const text = await res.text();
  if (text.length > LIB_FETCH_CAP) throw new Error("over 5 MB");
  const parsed = parseImportedLibrary(text);
  if (parsed.error) throw new Error(parsed.error);
  return parsed.items;
}

// Checks every sourced library and returns { checked, failed, plans: [{ name, source, added, changed, shapes, rows }] }.
export async function checkLibraryUpdates(env, pages, { fetchFn } = {}) {
  const libs = sourcedLibraries(env, pages);
  const plans = [];
  const failed = [];
  for (const lib of libs) {
    let items;
    try { items = await fetchLibrary(fetchFn, lib.url); } catch (error) { failed.push({ name: lib.name, error: String(error?.message || error) }); continue; }
    const incoming = prepareImportedShapes(items, { libraryName: lib.name });
    const rows = await pages.loadShapes(lib.name, { force: true });
    const installed = [];
    for (const row of rows) installed.push({ name: row.name, elements: await pages.loadElements(row) });
    const diff = diffLibraryShapes(installed, incoming);
    if (!diff.added.length && !diff.changed.length) continue;
    plans.push({ name: lib.name, source: lib.source, added: diff.added, changed: diff.changed, shapes: incoming, rows });
  }
  return { checked: libs.length, failed, plans };
}

// Adds the new shapes and, unless newOnly, replaces the changed ones (the old block goes, the new one is added at the end).
export async function applyLibraryUpdates(pages, plans, { newOnly = false, onProgress = null } = {}) {
  let added = 0;
  let replaced = 0;
  const errors = [];
  for (const plan of plans) {
    const lower = (list) => new Set(list.map((n) => n.toLowerCase()));
    const want = lower(newOnly ? plan.added : [...plan.added, ...plan.changed]);
    const changed = newOnly ? new Set() : lower(plan.changed);
    if (changed.size) {
      const old = plan.rows.filter((r) => changed.has(String(r.name).toLowerCase())).map((r) => r.blockUid ?? r.uid).filter(Boolean);
      if (old.length) await pages.removeShapes(old);
    }
    const shapes = plan.shapes.filter((sh) => want.has(String(sh.name).toLowerCase()));
    if (!shapes.length) continue;
    const res = await pages.installShapes(plan.name, shapes, { source: plan.source, onProgress });
    const changedWritten = Math.min(changed.size, res.added);
    replaced += changedWritten;
    added += res.added - changedWritten;
    if (res.error) errors.push(`${plan.name}: ${res.error}`);
  }
  return { added, replaced, errors };
}

async function runLibraryUpdateCheck(env) {
  const pages = env.host && env.api ? libraryPages(env) : null;
  if (!pages) return env.toast("Libraries are not available here");
  const fetchFn = env.fetch ?? env.win?.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== "function") return env.toast("Fetching is not available here");
  env.toast("Checking libraries…");
  const { checked, failed, plans } = await checkLibraryUpdates(env, pages, { fetchFn });
  const failNote = failed.length ? `; ${plural(failed.length, "source")} could not be read (${failed.map((f) => f.name).join(", ")})` : "";
  if (!checked) return env.toast("No synced library has a Source:: link to check");
  if (!plans.length) return env.toast(`${checked === 1 ? "1 library" : `${checked} libraries`} checked: all up to date${failNote}`);
  const newCount = plans.reduce((n, p) => n + p.added.length, 0);
  const changedCount = plans.reduce((n, p) => n + p.changed.length, 0);
  const summary = `${plural(newCount, "new shape")}, ${plural(changedCount, "changed shape")} in ${plans.map((p) => p.name).join(", ")}`;
  const items = [{ id: "update", label: "Update", detail: `Add the new shapes and replace the changed ones (${summary})` }];
  if (newCount && changedCount) items.push({ id: "new", label: "Add new shapes only", detail: "Changed shapes stay as they are" });
  items.push({ id: "skip", label: "Not now", detail: "Nothing is written" });
  const chosen = await env.pick({ title: `Library updates: ${summary}${failNote}`, items });
  if (!chosen || chosen.id === "skip") return env.toast("No library was changed");
  const res = await applyLibraryUpdates(pages, plans, { newOnly: chosen.id === "new", onProgress: ({ message }) => env.toast(message) });
  const done = `Added ${plural(res.added, "shape")}${res.replaced ? `, replaced ${plural(res.replaced, "shape")}` : ""}`;
  return env.toast(res.errors.length ? `${done}. ${res.errors.join("; ")}` : done, res.errors.length ? { kind: "error" } : undefined);
}

export function commands(env) {
  return [
    {
      id: "framework",
      label: "Thinking framework…",
      keywords: ["swot", "canvas", "matrix", "template", "retrospective", "fishbone", "diagram", "dmaic", "five whys"],
      when: "any",
      hint: "Adds a ready-made framework as one frame",
      run: () => chooseAndInsert(env, "Thinking framework"),
    },
    {
      id: "find-framework",
      label: "Find framework…",
      keywords: ["search", "swot", "five whys", "dmaic", "canvas", "retro"],
      when: "any",
      hint: "Search every framework by name or group",
      run: () => chooseAndInsert(env, "Find framework"),
    },
    {
      id: "framework-list",
      label: "Framework list as text",
      keywords: ["reference", "cheat sheet", "frameworks", "overview"],
      when: "any",
      hint: "Adds a text card naming every framework",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const groups = frameworksByGroup().map((x) => ({ name: x.name, items: x.items }));
        const card = referenceCard(groups, { measure: env.measure, newId: env.newId, origin: env.center(editor.app) });
        env.insert(editor, "Framework list", [card]);
      },
    },
    {
      id: "check-library-updates",
      label: "Check library updates…",
      keywords: ["library", "update", "refresh", "source", "excalidrawlib", "sync", "frameworks", CATALOG_VERSION],
      when: "any",
      hint: "Checks each library's Source:: link for new shapes",
      run: () => runLibraryUpdateCheck(env).catch((error) => {
        console.warn("[plexus] library update check failed", error);
        env.toast("Could not check the libraries", { kind: "error" });
      }),
    },
  ];
}

const CHIP_TEXT = "Start from a framework\u2026";

// The offer: a small chip near the top centre of an empty drawing that opens the picker. It never writes to the drawing,
// goes away on the first element, on Escape, on its close button, or when the editor closes, and is not offered again
// this session once dismissed.
export function setup(env) {
  let dismissed = false;
  let chip = null;
  let undo = [];

  const remove = () => {
    for (const off of undo) { try { off(); } catch { /* already gone */ } }
    undo = [];
    try { chip?.remove(); } catch { /* already gone */ }
    chip = null;
  };
  const dismiss = () => { dismissed = true; remove(); };

  const offer = (ed) => {
    remove();
    if (dismissed || !ed?.app) return;
    if (env.settings?.().offerFrameworks === false) return;
    const state = ed.app.state ?? {};
    if (state.viewModeEnabled || state.isLoading) return;
    if (env.live(ed.app).length) return;
    const host = ed.outer ?? ed.el;
    const doc = env.doc;
    if (!host || !doc?.createElement) return;

    const node = doc.createElement("div");
    node.className = "plexus-portal plexus-framework-chip";
    const open = doc.createElement("button");
    open.type = "button";
    open.className = "plexus-framework-chip-open";
    open.textContent = CHIP_TEXT;
    const close = doc.createElement("button");
    close.type = "button";
    close.className = "plexus-framework-chip-close";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "\u00d7";
    node.append(open, close);
    host.append(node);
    chip = node;

    undo.push(env.listen(open, "click", () => { chooseAndInsert(env, "Thinking framework").then(() => recheck(ed)); }));
    undo.push(env.listen(close, "click", dismiss));
    undo.push(env.listen(host, "keydown", (event) => { if (event.key === "Escape") dismiss(); }, true));
    const recheck = (current) => { if (chip && env.live(current.app).length) remove(); };
    const onChange = () => recheck(ed);
    undo.push(env.listen(host, "pointerup", onChange, true));
    undo.push(env.listen(host, "keyup", onChange, true));
    const emitter = ed.app.onChangeEmitter;
    if (typeof emitter?.on === "function") {
      try { const off = emitter.on(onChange); if (typeof off === "function") undo.push(off); } catch { /* the listeners above are enough */ }
    }
  };

  const offOpen = env.onEditorOpen?.(offer);
  const offClose = env.onEditorClose?.(remove);
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    remove();
  };
}
