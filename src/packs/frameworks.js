// Thinking frameworks pack: drop a ready-made framework (SWOT, fishbone, canvases, ...) into the open drawing as one named frame.
// setup() also offers them once, as a quiet chip, when a drawing opens with nothing in it.
// All geometry lives in src/model/framework-layouts.js and the data in src/model/framework-catalog.js.
import { findFramework, frameworksByGroup } from "../model/framework-catalog.js";
import { buildFramework, placeFramework, referenceCard, translateElements } from "../model/framework-layouts.js";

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
