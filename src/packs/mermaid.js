// Mermaid pack: draws gantt, timeline, quadrant, ER, state and mind map text as editable elements in one frame,
// and copies a selected mind map back out as Mermaid text. Parsing and drawing live in model/mermaid-*.js.
import { parseFlowchart, flowchartElements, skippedNote } from "../model/flowchart.js";
import { MermaidError, KINDS, detectKind, parseMermaid } from "../model/mermaid-parse.js";
import { drawMermaid, frameElements, sceneToMindmap } from "../model/mermaid-draw.js";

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
  ];
}
