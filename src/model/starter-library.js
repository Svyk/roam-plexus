import { BOOK_SHAPES } from "./starter/book.js";
import { CHART_SHAPES } from "./starter/chart.js";
import { CONNECTOR_SHAPES } from "./starter/connector.js";
import { CONTAINER_SHAPES } from "./starter/container.js";
import { DIAGRAM_SHAPES } from "./starter/diagram.js";
import { finalizeItem } from "./starter/kit.js";
import { LAYOUT_SHAPES } from "./starter/layout.js";
import { NATURE_SHAPES } from "./starter/nature.js";
import { OBJECTS_SHAPES } from "./starter/objects.js";
import { PEOPLE_SHAPES } from "./starter/people.js";
import { SCIENCE_SHAPES } from "./starter/science.js";
import { SYMBOLS_SHAPES } from "./starter/symbols.js";
import { TECH_SHAPES } from "./starter/tech.js";
import { THINKING_SHAPES } from "./starter/thinking.js";

// Built-in starter library of 200 original native Excalidraw shapes for visual notes and "book on a page" canvases.
// Pure: no DOM, no Roam, no SVG or embedded images. Deterministic ids, seeds, and versionNonces.
// Elements are built lazily on the first call to starterLibraryItems() and cached.
export const STARTER_LIBRARY_ID = "starter-visual-notes";
export const STARTER_LIBRARY_NAME = "Visual notes";

const SPECS = [
  ...BOOK_SHAPES,
  ...LAYOUT_SHAPES,
  ...CONTAINER_SHAPES,
  ...CONNECTOR_SHAPES,
  ...DIAGRAM_SHAPES,
  ...CHART_SHAPES,
  ...PEOPLE_SHAPES,
  ...THINKING_SHAPES,
  ...OBJECTS_SHAPES,
  ...NATURE_SHAPES,
  ...TECH_SHAPES,
  ...SCIENCE_SHAPES,
  ...SYMBOLS_SHAPES,
];

let cachedIndex = null;
let cachedItems = null;

// Light metadata only — never constructs Excalidraw elements.
export function starterLibraryIndex() {
  if (!cachedIndex) {
    cachedIndex = SPECS.map(({ id, name, category, keywords }) => ({
      id,
      name,
      category,
      keywords: [...keywords],
    }));
  }
  return cachedIndex;
}

export function starterLibraryItems() {
  if (!cachedItems) {
    cachedItems = SPECS.map((spec) => finalizeItem(spec));
  }
  return cachedItems;
}
