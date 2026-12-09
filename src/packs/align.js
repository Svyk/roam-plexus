// Align pack: line shapes up on an edge or centre, spread them evenly, centre them in their frame.
// A selection "unit" is a group, or one element with its bound text. Pure geometry lives in model/align-tools.js.
import { replaceById } from "../model/elements.js";
import { alignUnits, alignableCount, centreInFrame, distributeUnits, framedCount } from "../model/align-tools.js";
import { selectionIds } from "../model/spacing-tools.js";

export const id = "align";
export const group = "Arrange";

const MANY = "Select two or more shapes or groups first";
const ALIGN = [
  ["left", "Align left", "Lines the left edges up", ["left edge"]],
  ["centre", "Align centre", "Lines the centres up on one vertical line", ["center", "vertical", "middle line"]],
  ["right", "Align right", "Lines the right edges up", ["right edge"]],
  ["top", "Align top", "Lines the top edges up", ["top edge"]],
  ["middle", "Align middle", "Lines the centres up on one horizontal line", ["center", "horizontal", "centre"]],
  ["bottom", "Align bottom", "Lines the bottom edges up", ["bottom edge"]],
];

export function commands(env) {
  const start = () => {
    const editor = env.need();
    return editor ? { editor, app: editor.app } : null;
  };
  // Moved shapes or groups: bound text and the like are not counted on their own.
  const countMoved = (changes) => [...changes.values()].filter((el) => !(el.type === "text" && el.containerId)).length;
  const write = (ctx, label, changes, ids) => {
    env.apply(ctx.editor, label, (current) => replaceById(current, changes), { select: selectionIds(env.all(ctx.app), ids) });
    return { moved: countMoved(changes) };
  };
  const none = (message) => {
    env.toast(message);
    return { moved: 0 };
  };

  const rows = ALIGN.map(([key, label, hint, extra]) => ({
    id: key,
    label,
    hint,
    when: { min: 2 },
    keywords: ["align", "line up", "edges", "flush", ...extra],
    run: () => {
      const ctx = start();
      if (!ctx) return undefined;
      const ids = env.selectedIds(ctx.app);
      if (alignableCount(env.all(ctx.app), ids) < 2) return none(MANY);
      const changes = alignUnits(env.all(ctx.app), ids, key);
      if (!changes) return none("Already aligned");
      return write(ctx, label, changes, ids);
    },
  }));

  const spread = (key, label, hint, axis) => ({
    id: key,
    label,
    hint,
    when: { min: 3 },
    keywords: ["distribute", "space", "spread", "even", "gaps", "equal"],
    run: () => {
      const ctx = start();
      if (!ctx) return undefined;
      const ids = env.selectedIds(ctx.app);
      if (alignableCount(env.all(ctx.app), ids) < 3) return none("Select three or more to distribute");
      const changes = distributeUnits(env.all(ctx.app), ids, axis);
      if (!changes) return none("Already aligned");
      return write(ctx, label, changes, ids);
    },
  });

  return [
    ...rows,
    spread("distribute-h", "Distribute horizontally", "Keeps the outer two, equal gaps between all", "horizontal"),
    spread("distribute-v", "Distribute vertically", "Keeps the outer two, equal gaps between all", "vertical"),
    {
      id: "to-frame",
      label: "Centre in frame",
      hint: "Centres what sits in a frame, as one block per frame",
      when: { min: 1 },
      keywords: ["center", "middle", "align", "frame", "inside"],
      run: () => {
        const ctx = start();
        if (!ctx) return undefined;
        const ids = env.selectedIds(ctx.app);
        if (!framedCount(env.all(ctx.app), ids)) return none("Nothing selected is inside a frame");
        const changes = centreInFrame(env.all(ctx.app), ids);
        if (!changes) return none("Already aligned");
        return write(ctx, "Centre in frame", changes, ids);
      },
    },
  ];
}
