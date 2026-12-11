// Shape library categories. Shared by the built-in starter library, graph libraries (the `Category::` attribute on each
// shape block) and the Library tab's filters and search. Ids are stable; names are what people see and what the
// category pages are called (`Shapes/<name>`). Append new categories; never rename or reuse an id.
export const SHAPE_CATEGORY_PREFIX = "Shapes/";

export const SHAPE_CATEGORIES = Object.freeze([
  { id: "book", name: "Book page", hint: "covers, chapter cards, quotes, takeaways, page bands" },
  { id: "layout", name: "Layouts", hint: "page skeletons, grids, columns, slide and card frames" },
  { id: "container", name: "Containers", hint: "cards, bubbles, clouds, sticky notes, banners, brackets" },
  { id: "connector", name: "Arrows", hint: "arrows, curves, branches, cycles, pointers, flows" },
  { id: "diagram", name: "Diagrams", hint: "Venn, matrix, pyramid, funnel, timeline, iceberg, frameworks" },
  { id: "chart", name: "Charts", hint: "bars, lines, pies, gauges, tables, scales" },
  { id: "people", name: "People", hint: "figures, poses, faces, hands, groups" },
  { id: "thinking", name: "Ideas and thinking", hint: "lightbulb, brain, puzzle, question, focus" },
  { id: "objects", name: "Objects and tools", hint: "everyday objects, tools, office, home" },
  { id: "nature", name: "Nature and places", hint: "plants, weather, landscape, buildings, travel" },
  { id: "tech", name: "Technology", hint: "devices, screens, data, network, code" },
  { id: "science", name: "Science and health", hint: "lab, molecules, cells, body, medicine" },
  { id: "symbols", name: "Symbols and marks", hint: "checks, crosses, stars, numbers, emphasis marks, underlines" },
].map((c) => Object.freeze(c)));

const BY_ID = new Map(SHAPE_CATEGORIES.map((c) => [c.id, c]));
const BY_NAME = new Map(SHAPE_CATEGORIES.map((c) => [c.name.toLowerCase(), c]));

export const categoryById = (id) => BY_ID.get(String(id ?? "")) ?? null;

// A category from its id, its name, or its page title (`Shapes/<name>`), case-insensitive. Unknown -> null.
export function categoryOf(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const bare = text.replace(/^\[\[|\]\]$/g, "");
  const name = bare.startsWith(SHAPE_CATEGORY_PREFIX) ? bare.slice(SHAPE_CATEGORY_PREFIX.length) : bare;
  return BY_ID.get(name) ?? BY_NAME.get(name.toLowerCase()) ?? null;
}

export const categoryPageTitle = (category) => `${SHAPE_CATEGORY_PREFIX}${(categoryOf(category) ?? categoryById(category))?.name ?? category}`;
