// Thinking frameworks pack: drop a ready-made framework (SWOT, fishbone, canvases, ...) into the open drawing as one named frame.
// All geometry lives in src/model/framework-layouts.js and the data in src/model/framework-catalog.js.
import { FRAMEWORKS, frameworksByGroup } from "../model/framework-catalog.js";
import { buildFramework, placeFramework, referenceCard, translateElements } from "../model/framework-layouts.js";

export const id = "frameworks";
export const group = "Frameworks";

const SHORT_SUMMARY = 48;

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
  env.apply(editor, `Framework: ${fw.name}`, (current) => [...current, ...built], { select: [frame.id] });
}

export function commands(env) {
  return [
    {
      id: "framework",
      label: "Thinking framework…",
      keywords: ["swot", "canvas", "matrix", "template", "retrospective", "fishbone", "diagram"],
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const groups = frameworksByGroup();
        const g = await env.pick({ title: "Framework group", items: groups.map((x) => ({ id: x.id, label: `${x.name} (${x.items.length})` })) });
        if (!g) return;
        const items = groups.find((x) => x.id === g.id)?.items ?? [];
        const chosen = await env.pick({
          title: "Framework",
          items: items.map((f) => ({ id: f.id, label: f.summary.length <= SHORT_SUMMARY ? `${f.name} · ${f.summary}` : f.name })),
        });
        const fw = chosen && items.find((f) => f.id === chosen.id);
        if (fw) insertFramework(env, editor, fw);
      },
    },
    {
      id: "find-framework",
      label: "Find framework…",
      keywords: ["search", "swot", "five whys", "dmaic", "canvas", "retro"],
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const groups = frameworksByGroup();
        const nameOf = new Map(groups.map((x) => [x.id, x.name]));
        const chosen = await env.pick({
          title: "Find framework",
          items: FRAMEWORKS.map((f) => ({ id: f.id, label: `${nameOf.get(f.group)} · ${f.name}` })),
        });
        const fw = chosen && FRAMEWORKS.find((f) => f.id === chosen.id);
        if (fw) insertFramework(env, editor, fw);
      },
    },
    {
      id: "framework-list",
      label: "Framework list as text",
      keywords: ["reference", "cheat sheet", "frameworks", "overview"],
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
