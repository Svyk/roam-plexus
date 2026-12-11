import assert from "node:assert/strict";
import test from "node:test";

import {
  countShapeCategories, createShapeSearchIndex, parseShapeQuery, searchShapes,
} from "../src/model/shape-search.js";
import { SHAPE_CATEGORIES } from "../src/model/shape-taxonomy.js";

const FIXTURE = [
  { id: "1", name: "Idea", category: "thinking", keywords: ["thought"] },
  { id: "2", name: "Idea cloud", category: "container", keywords: ["bubble"] },
  { id: "3", name: "Lightbulb", category: "thinking", keywords: ["idea", "insight", "aha"] },
  { id: "4", name: "Light bulb", category: "thinking", keywords: ["lamp"] },
  { id: "5", name: "Brain", category: "thinking", keywords: ["mind"] },
  { id: "6", name: "Curved flow", category: "connector", keywords: ["pointer", "direction"] },
  { id: "7", name: "Sticky note", category: "container", keywords: ["card", "idea"] },
  { id: "8", name: "Chapter banner", category: "book", keywords: ["heading", "title"] },
];

test("ranking puts exact name match first, then name prefix, then keyword, then category", () => {
  const hits = searchShapes(FIXTURE, "idea");
  // 1: exact name "Idea"; 2: name prefix "Idea cloud"; 3 & 7: keyword "idea"; 4 & 5: category "Ideas and thinking".
  assert.deepEqual(hits.map((h) => h.id), ["1", "2", "3", "7", "4", "5"]);
});

test("exact ranking order across exact name, name prefix, keyword, and category", () => {
  const items = [
    { id: "cat", name: "Puzzle piece", category: "thinking", keywords: ["fit"] }, // category "Ideas and thinking"
    { id: "kw", name: "Spark", category: "symbols", keywords: ["idea", "aha"] }, // keyword "idea"
    { id: "pref", name: "Idea card", category: "container", keywords: [] }, // name prefix "Idea card"
    { id: "exact", name: "Idea", category: "symbols", keywords: [] }, // exact name "Idea"
  ];
  const hits = searchShapes(items, "idea");
  assert.deepEqual(hits.map((h) => h.id), ["exact", "pref", "kw", "cat"]);
});

test("words are ANDed with word-start prefix matches first and substring matches on name and keywords ranked below", () => {
  // "light" finds both "Lightbulb" and "Light bulb"
  assert.deepEqual(searchShapes(FIXTURE, "light").map((h) => h.name), ["Lightbulb", "Light bulb"]);
  // "bulb" finds "Light bulb" (word-start) BEFORE "Lightbulb" (name substring)
  assert.deepEqual(searchShapes(FIXTURE, "bulb").map((h) => h.name), ["Light bulb", "Lightbulb"]);
  // ANDed words across name + keyword
  assert.deepEqual(searchShapes(FIXTURE, "LIGHT AHA").map((h) => h.name), ["Lightbulb"]);
  assert.deepEqual(searchShapes(FIXTURE, "light missing"), []);

  // Substring matches on name and keywords always rank below every word-start match (including keyword and category).
  const ranked = [
    { id: "kw-sub", name: "Lamp", category: "symbols", keywords: ["flashbulb"] },
    { id: "name-sub", name: "Lightbulb", category: "symbols", keywords: [] },
    { id: "kw-start", name: "Socket", category: "symbols", keywords: ["bulb"] },
    { id: "name-start", name: "Light bulb", category: "symbols", keywords: [] },
  ];
  assert.deepEqual(searchShapes(ranked, "bulb").map((h) => h.id), ["name-start", "kw-start", "name-sub", "kw-sub"]);
});

test("#category and [[Shapes/...]] filters narrow results by taxonomy category", () => {
  assert.deepEqual(parseShapeQuery("#arrows curved"), {
    words: ["curved"], phrase: "curved", categoryId: "connector", invalidCategory: false,
  });
  assert.deepEqual(parseShapeQuery("[[Shapes/Book page]] chap"), {
    words: ["chap"], phrase: "chap", categoryId: "book", invalidCategory: false,
  });

  assert.deepEqual(searchShapes(FIXTURE, "#arrows").map((h) => h.id), ["6"]);
  assert.deepEqual(searchShapes(FIXTURE, "#Arrows").map((h) => h.id), ["6"]);
  assert.deepEqual(searchShapes(FIXTURE, "[[Shapes/Arrows]]").map((h) => h.id), ["6"]);
  assert.deepEqual(searchShapes(FIXTURE, "[[Shapes/Book page]] banner").map((h) => h.id), ["8"]);
  assert.deepEqual(searchShapes(FIXTURE, "#arrows lightbulb"), []);
  assert.deepEqual(searchShapes(FIXTURE, "#nonexistentcategory"), []);

  // Explicit category chip option combines with query.
  assert.deepEqual(searchShapes(FIXTURE, "idea", { category: "container" }).map((h) => h.id), ["2", "7"]);
});

test("countShapeCategories tallies shapes per taxonomy id", () => {
  const counts = countShapeCategories(FIXTURE);
  assert.equal(counts.get("thinking"), 4);
  assert.equal(counts.get("container"), 2);
  assert.equal(counts.get("connector"), 1);
  assert.equal(counts.get("book"), 1);
});

test("searching 5,000 pre-tokenised synthetic shapes completes well under 50 ms per keystroke", () => {
  const words = ["light", "bulb", "arrow", "flow", "card", "cloud", "banner", "chart", "person", "gear", "star", "check", "brain", "tree", "node"];
  const synthetic = Array.from({ length: 5000 }, (_, i) => ({
    id: `s${i}`,
    name: `${words[i % words.length]} ${words[(i * 3) % words.length]} ${i}`,
    category: SHAPE_CATEGORIES[i % SHAPE_CATEGORIES.length].id,
    keywords: [words[(i * 7) % words.length], words[(i * 11) % words.length], `tag${i % 40}`],
  }));

  const index = createShapeSearchIndex(synthetic);
  // Warm up JIT, then measure best of 5 keystrokes.
  index.search("light");
  const queries = ["light", "ar fl", "#arrows flow", "[[Shapes/People]] gear", "card tag12"];
  let worstMs = 0;
  for (const q of queries) {
    let best = Infinity;
    for (let r = 0; r < 5; r += 1) {
      const t0 = performance.now();
      const hits = index.search(q);
      const dt = performance.now() - t0;
      if (dt < best) best = dt;
      assert.ok(Array.isArray(hits));
    }
    if (best > worstMs) worstMs = best;
  }
  assert.ok(worstMs < 50, `search over 5,000 shapes took ${worstMs.toFixed(2)} ms (budget < 50 ms)`);
});
