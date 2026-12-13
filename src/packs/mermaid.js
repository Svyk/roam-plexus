// Mermaid pack: draws gantt, timeline, quadrant, ER, state and mind map text as editable elements in one frame,
// and copies a selected mind map back out as Mermaid text. Parsing and drawing live in model/mermaid-*.js.
// "Mermaid editor…" (FORK-50) opens a split dialog with a live preview (view/mermaid-editor.js), which also reads
// sequence and class diagrams. What it draws keeps its source in the frame's customData.plexusMermaid, so the same
// diagram opens again with its text and "Update selected" swaps it in place as one undo step.
import { parseFlowchart, flowchartElements, skippedNote } from "../model/flowchart.js";
import { MermaidError, KINDS, detectKind, parseMermaid } from "../model/mermaid-parse.js";
import { drawMermaid, frameElements, sceneToMindmap } from "../model/mermaid-draw.js";
import { bump, removeElement, replaceById } from "../model/elements.js";
import { buildMermaid, openMermaidEditor } from "../view/mermaid-editor.js";

export const SOURCE_KEY = "plexusMermaid";

export const id = "mermaid";
export const group = "Generate";

const SAMPLE = [
  "gantt",
  "  title Launch plan",
  "  dateFormat YYYY-MM-DD",
  "  section Build",
  "  Design :done, des, 2026-01-05, 7d",
  "  Develop :active, dev, after des, 14d",
  "  section Ship",
  "  Test :crit, tst, after dev, 5d",
  "  Release :milestone, rel, after tst, 0d",
].join("\n");

let lastText = "";

const centerOf = (env, app) => {
  const c = env.center(app);
  return [Number.isFinite(c?.x) ? c.x : 0, Number.isFinite(c?.y) ? c.y : 0];
};

async function clipboardText(env) {
  try {
    const text = await env.win?.navigator?.clipboard?.readText?.();
    return typeof text === "string" && detectKind(text) ? text : "";
  } catch { return ""; }
}

function report(env, error) {
  if (error instanceof MermaidError || error?.name === "GenError") env.toast(error.message, { kind: "error" });
  else { console.warn("[plexus] mermaid failed", error); env.toast("Could not draw that diagram", { kind: "error" }); }
}

// Parses and draws `text`; returns { elements, frameId } or null after toasting why not.
function buildDiagram(env, text, center) {
  const kind = detectKind(text);
  if (!kind) {
    env.toast(`Supported diagrams: ${KINDS.join(", ")}`, { kind: "error" });
    return null;
  }
  try {
    if (kind === "flowchart") {
      const parsed = parseFlowchart(text);
      const els = parsed ? flowchartElements(parsed, { measure: env.measure, newId: env.newId, origin: { x: 0, y: 0 } }) : [];
      if (!els.length) {
        env.toast("Could not read that flowchart: start with flowchart TD or flowchart LR, then lines like A[Plan] --> B{OK?}", { kind: "error" });
        return null;
      }
      const note = skippedNote(parsed);
      if (note) env.toast(note);
      // Frames cannot nest: a flowchart with subgraphs keeps its subgraph frames and gets no outer one.
      return frameElements(els, "Flowchart", { newId: env.newId, center, wrap: !els.some((el) => el.type === "frame") });
    }
    return drawMermaid(parseMermaid(text), { newId: env.newId, measure: env.measure, center });
  } catch (error) {
    report(env, error);
    return null;
  }
}

// The selected diagram a "Mermaid editor…" drew: its frame and source text, or null.
export function selectedSource(env, editor) {
  const ids = new Set(env.selectedIds?.(editor.app) ?? []);
  if (!ids.size) return null;
  const live = env.live(editor.app);
  const byId = new Map(live.map((el) => [el.id, el]));
  for (const id of ids) {
    const el = byId.get(id);
    const frame = el?.customData?.[SOURCE_KEY] ? el : el?.frameId ? byId.get(el.frameId) : null;
    const src = frame?.customData?.[SOURCE_KEY];
    if (frame && !frame.locked && typeof src?.text === "string") return { frame, text: src.text };
  }
  return null;
}

// The scene with the diagram in `frame` (the frame, its children, their bound text and arrows bound to them) replaced
// by `built`, which is moved so its frame sits where the old one was.
export function swapDiagram(current, frameId, built) {
  const old = current.find((el) => el.id === frameId && !el.isDeleted);
  if (!old) return null;
  const group = old.customData?.[SOURCE_KEY]?.id ?? frameId;
  const gone = new Set([frameId]);
  for (const el of current) if (!el.isDeleted && (el.type === "frame" || el.type === "magicframe") && el.customData?.[SOURCE_KEY]?.id === group) gone.add(el.id);
  for (const el of current) if (!el.isDeleted && el.frameId && gone.has(el.frameId)) gone.add(el.id);
  for (const el of current) if (!el.isDeleted && el.type === "text" && el.containerId && gone.has(el.containerId)) gone.add(el.id);
  const frame = built.elements.find((el) => el.id === built.frameId) ?? built.elements.find((el) => el.type === "frame");
  const dx = frame ? old.x - frame.x : 0;
  const dy = frame ? old.y - frame.y : 0;
  const added = built.elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy, ...(el.index === undefined ? { index: null } : {}) }));
  const changed = new Map();
  for (const el of current) {
    if (el.isDeleted) continue;
    if (gone.has(el.id)) changed.set(el.id, removeElement(el));
    else if (el.type === "arrow" && (gone.has(el.startBinding?.elementId) || gone.has(el.endBinding?.elementId))) {
      changed.set(el.id, bump(el, { ...(gone.has(el.startBinding?.elementId) ? { startBinding: null } : {}), ...(gone.has(el.endBinding?.elementId) ? { endBinding: null } : {}) }));
    }
  }
  return replaceById(current, changed, added);
}

// Every frame of a built diagram carries the source and one shared id, so a flowchart with several subgraph frames swaps whole.
const tagSource = (built, text) => ({
  ...built,
  elements: built.elements.map((el) => (el.type === "frame" || el.id === built.frameId
    ? { ...el, customData: { ...(el.customData ?? {}), [SOURCE_KEY]: { text, kind: built.kind, id: built.frameId } } }
    : el)),
});

export function commands(env) {
  return [
    {
      id: "diagram",
      label: "Mermaid diagram…",
      keywords: ["mermaid", "gantt", "timeline", "quadrant", "er", "state", "mindmap", "paste", "diagram"],
      when: "any",
      hint: "Draws Mermaid text as editable shapes in a frame",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const clip = env.scripted?.() ? "" : await clipboardText(env);
        const values = await env.form({
          title: "Mermaid diagram",
          submitLabel: "Draw",
          fields: [{
            key: "text", label: "Mermaid text", type: "textarea", value: clip || lastText || SAMPLE,
            hint: "gantt, timeline, quadrantChart, erDiagram, stateDiagram-v2, mindmap or a flowchart",
          }],
        });
        if (!values) return;
        const text = String(values.text ?? "").trim();
        if (!text) return env.toast("Paste some Mermaid text first", { kind: "error" });
        lastText = text;
        const built = buildDiagram(env, text, centerOf(env, editor.app));
        if (!built) return;
        env.apply(editor, "Mermaid diagram", (current) => [...current, ...built.elements.map((el) => (el.index === undefined ? { ...el, index: null } : el))], { select: [built.frameId] });
      },
    },
    {
      id: "copy-mindmap",
      label: "Copy as Mermaid mindmap",
      keywords: ["mermaid", "mindmap", "export", "copy", "text", "tree"],
      when: { min: 1 },
      hint: "Copies the map under the selected root as Mermaid text",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const picked = env.selected(editor.app, { groups: false, boundText: false })
          .filter((el) => !el.locked && (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond"));
        if (!picked.length) return env.toast("Select the root shape of a mind map");
        const live = env.live(editor.app);
        const pickedIds = new Set(picked.map((el) => el.id));
        const hasParent = new Set();
        for (const a of live) {
          if (a.type === "arrow" && a.endBinding?.elementId && pickedIds.has(a.endBinding.elementId)) hasParent.add(a.endBinding.elementId);
        }
        const roots = picked.filter((el) => !hasParent.has(el.id));
        const root = (roots.length ? roots : picked).slice().sort((a, b) => a.x - b.x || a.y - b.y)[0];
        let made;
        try { made = sceneToMindmap(live, root.id); } catch (error) { report(env, error); return; }
        if (!made) return env.toast("Select the root shape of a mind map");
        try {
          await env.win.navigator.clipboard.writeText(made.text);
        } catch { return env.toast("Clipboard is not available", { kind: "error" }); }
        env.toast(`Copied ${made.count} ${made.count === 1 ? "node" : "nodes"} as Mermaid`);
      },
    },
    {
      id: "editor",
      label: "Mermaid editor…",
      keywords: ["mermaid", "code", "live", "preview", "flowchart", "sequence", "class", "state", "er", "diagram", "edit"],
      when: "any",
      hint: "Writes Mermaid with a live preview, then inserts it",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const source = selectedSource(env, editor);
        const build = (text) => buildMermaid(text, { newId: env.newId, measure: env.measure, center: centerOf(env, editor.app) });
        let answer;
        if (env.scripted?.() || typeof env.doc?.createElement !== "function") {
          const values = await env.form({
            title: "Mermaid editor",
            submitLabel: source ? "Update" : "Insert",
            fields: [
              { key: "text", label: "Mermaid text", type: "textarea", value: source?.text || lastText || SAMPLE },
              ...(source ? [{ key: "mode", label: "Where", type: "select", value: "update", options: [{ value: "update", label: "Update the selected diagram" }, { value: "insert", label: "Insert a new one" }] }] : []),
            ],
          });
          if (!values) return;
          answer = { text: String(values.text ?? "").trim(), mode: source && values.mode !== "insert" ? "update" : "insert" };
        } else {
          answer = await openMermaidEditor({
            doc: env.doc, text: source?.text || lastText, canUpdate: !!source, measure: env.measure,
            onCheck: (text) => { build(text); },
          });
        }
        if (!answer?.text) return answer ? env.toast("Paste some Mermaid text first", { kind: "error" }) : undefined;
        lastText = answer.text;
        let built;
        try { built = tagSource(build(answer.text), answer.text); } catch (error) { report(env, error); return; }
        for (const w of built.warnings.slice(0, 1)) env.toast(w);
        if (answer.mode === "update" && source) {
          env.apply(editor, "Update Mermaid diagram", (current) => swapDiagram(current, source.frame.id, built) ?? current, { select: [built.frameId] });
          return;
        }
        env.apply(editor, "Mermaid diagram", (current) => [...current, ...built.elements.map((el) => (el.index === undefined ? { ...el, index: null } : el))], { select: [built.frameId] });
      },
    },
  ];
}
