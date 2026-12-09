// Command pack contract (copy this file for a new pack).
// Exports: `id` (short, unique), `group` (shown as a hint in the command list), `commands(env)` -> rows
// { id, label, keywords?, run(ctx) }. A label must not repeat any other command label, case aside.
// env offers: editor/need, selected/needSelection, apply/insert, form/pick, toast, measure, newId, center, settings, plexus (the public Plexus API or null).
// Scene changes go through env.apply / env.insert only, and every changed element goes through bump() (model/elements.js).
// Graph writes (Roam blocks, pages) need an explicit user action; a pack never writes the graph on its own.
// Put pure logic in src/model/ and test it there; the row only wires selection, the write and the toast.
import { bump, replaceById } from "../model/elements.js";
import { reverseArrow } from "../model/arrow-tools.js";

export const id = "arrows";
export const group = "Arrows";

export function commands(env) {
  return [
    {
      id: "reverse",
      label: "Reverse arrows",
      keywords: ["flip", "swap", "direction"],
      when: { min: 1, types: ["arrow"] },
      hint: "Swaps the start and end of each arrow",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const arrows = env.selected(editor.app, { groups: true, boundText: false }).filter((el) => el.type === "arrow" && !el.locked);
        if (!arrows.length) return env.toast("Select an arrow first");
        const ids = new Set(arrows.map((a) => a.id));
        env.apply(editor, "Reverse arrows", (current) =>
          replaceById(current, new Map(current.filter((el) => ids.has(el.id)).map((el) => [el.id, bump(el, reverseArrow(el))]))));
      },
    },
  ];
}
