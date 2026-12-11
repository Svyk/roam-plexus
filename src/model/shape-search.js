import { SHAPE_CATEGORIES, categoryById, categoryOf } from "./shape-taxonomy.js";

// Fast pure shape search across name, keywords, and category name.
// - Pre-tokenises each shape once when the index loads.
// - Words are ANDed, case-insensitive prefix match on word starts ("light" -> "Lightbulb", "bulb" -> "Light bulb").
// - `#arrows`, `#Arrows`, or `[[Shapes/Arrows]]` filters by category.
// - Ranks: exact name match (1) > name prefix (2) > keyword match (3) > category match (4).

const TOKEN_SPLIT = /[^a-z0-9]+/;

export function tokenizeText(text) {
  const lower = String(text ?? "").toLowerCase();
  if (!lower) return [];
  const raw = lower.split(TOKEN_SPLIT);
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i]) out.push(raw[i]);
  }
  return out;
}

// Precompute category lookup table for `#tag` matching (exact id, exact name, or word-start match in category name).
const CAT_ENTRIES = SHAPE_CATEGORIES.map((c) => ({
  id: c.id,
  nameLower: c.name.toLowerCase(),
  words: tokenizeText(c.name),
}));

export function resolveCategoryToken(raw) {
  const direct = categoryOf(raw);
  if (direct) return direct.id;
  const tag = String(raw ?? "").replace(/^#/, "").trim().toLowerCase();
  if (!tag) return null;
  for (let i = 0; i < CAT_ENTRIES.length; i += 1) {
    const c = CAT_ENTRIES[i];
    if (c.id === tag || c.nameLower === tag) return c.id;
  }
  for (let i = 0; i < CAT_ENTRIES.length; i += 1) {
    const c = CAT_ENTRIES[i];
    for (let j = 0; j < c.words.length; j += 1) {
      if (c.words[j].startsWith(tag)) return c.id;
    }
  }
  return null;
}

// Parses a search query into `{ words, categoryId, invalidCategory, phrase }`.
// Handles `[[Shapes/Arrows]]`, `[[Shapes/Book page]]`, `#arrows`, `#Arrows`, and plain search words.
export function parseShapeQuery(raw) {
  let text = String(raw ?? "");
  let categoryId = null;
  let invalidCategory = false;

  // 1. Extract [[Shapes/...]] page refs (may contain spaces, e.g. [[Shapes/Book page]]).
  text = text.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) => {
    const hit = resolveCategoryToken(inner);
    if (hit) {
      if (categoryId && categoryId !== hit) invalidCategory = true;
      categoryId = hit;
    } else {
      invalidCategory = true;
    }
    return " ";
  });

  // 2. Extract #category tags.
  text = text.replace(/(?:^|\s)#([^\s#,]+)/g, (_m, tag) => {
    const hit = resolveCategoryToken(tag);
    if (hit) {
      if (categoryId && categoryId !== hit) invalidCategory = true;
      categoryId = hit;
    } else {
      invalidCategory = true;
    }
    return " ";
  });

  const words = tokenizeText(text);
  const phrase = words.join(" ");
  return { words, phrase, categoryId, invalidCategory };
}

// Pre-tokenises one shape item once when loaded.
export function prepareShape(item) {
  const nameRaw = String(item?.name ?? "").trim();
  const nameLower = nameRaw.toLowerCase();
  const nameWords = tokenizeText(nameLower);

  const kwWords = [];
  const kws = Array.isArray(item?.keywords) ? item.keywords : [];
  for (let i = 0; i < kws.length; i += 1) {
    const tokens = tokenizeText(kws[i]);
    for (let j = 0; j < tokens.length; j += 1) kwWords.push(tokens[j]);
  }
  // Include library name words as low-priority fallback tokens only if present on row? Keep library name in extraWords so
  // searching by library name in the All tab still works, ranked below category!
  const libWords = item?.library ? tokenizeText(item.library) : [];

  const cat = item?.category ? (categoryById(item.category) ?? categoryOf(item.category)) : null;
  const catId = cat ? cat.id : null;
  const catNameLower = cat ? cat.name.toLowerCase() : "";
  const catWords = cat ? tokenizeText(catNameLower) : [];

  return {
    item,
    nameLower,
    nameNorm: nameWords.join(" "),
    nameWords,
    kwWords,
    catId,
    catNameLower,
    catWords,
    libWords,
  };
}

function anyStartsWith(words, prefix) {
  for (let i = 0; i < words.length; i += 1) {
    if (words[i].startsWith(prefix)) return true;
  }
  return false;
}

// Match rank (lower is better, 0 = no match):
//   1: exact name match
//   2: name prefix (full name starts with query phrase, or every word matches a name word prefix)
//   3: keyword match (all words match across name/keywords, with at least one in keywords)
//   4: category match (all words match across name/keywords/category, with at least one in category)
//   5: library name match (all words match when including library name, e.g. All tab)
function scorePrepared(rec, words, phrase) {
  const wLen = words.length;
  if (wLen === 0) return 1;

  let worstRank = 1;
  for (let i = 0; i < wLen; i += 1) {
    const w = words[i];
    if (anyStartsWith(rec.nameWords, w)) {
      if (worstRank < 2) worstRank = 2;
    } else if (anyStartsWith(rec.kwWords, w)) {
      if (worstRank < 3) worstRank = 3;
    } else if (anyStartsWith(rec.catWords, w)) {
      if (worstRank < 4) worstRank = 4;
    } else if (anyStartsWith(rec.libWords, w)) {
      if (worstRank < 5) worstRank = 5;
    } else {
      return 0;
    }
  }

  if (worstRank === 2) {
    if (rec.nameLower === phrase || rec.nameNorm === phrase) return 1;
    if (rec.nameLower.startsWith(phrase) || rec.nameNorm.startsWith(phrase)) return 2;
    return 2.5;
  }
  return worstRank;
}

const indexCache = new WeakMap();

// Builds a pre-tokenised search index for an array of shapes.
export function createShapeSearchIndex(items) {
  const list = Array.isArray(items) ? items : [];
  const prepared = new Array(list.length);
  for (let i = 0; i < list.length; i += 1) prepared[i] = prepareShape(list[i]);

  function search(query = "", { category = null } = {}) {
    const parsed = parseShapeQuery(query);
    if (parsed.invalidCategory) return [];

    const explicitCat = category ? resolveCategoryToken(category) : null;
    if (category && !explicitCat) return [];
    if (explicitCat && parsed.categoryId && explicitCat !== parsed.categoryId) return [];
    const wantCat = explicitCat ?? parsed.categoryId;

    const words = parsed.words;
    const phrase = parsed.phrase;

    if (!wantCat && words.length === 0) return list;

    if (words.length === 0) {
      const filtered = [];
      for (let i = 0; i < prepared.length; i += 1) {
        if (prepared[i].catId === wantCat) filtered.push(prepared[i].item);
      }
      return filtered;
    }

    // Bucket by rank tier for O(N) grouping without expensive comparator work.
    const b1 = [];
    const b2 = [];
    const b25 = [];
    const b3 = [];
    const b4 = [];
    const b5 = [];
    for (let i = 0; i < prepared.length; i += 1) {
      const rec = prepared[i];
      if (wantCat && rec.catId !== wantCat) continue;
      const rank = scorePrepared(rec, words, phrase);
      if (rank === 0) continue;
      if (rank === 1) b1.push(rec.item);
      else if (rank === 2) b2.push(rec.item);
      else if (rank === 2.5) b25.push(rec.item);
      else if (rank === 3) b3.push(rec.item);
      else if (rank === 4) b4.push(rec.item);
      else b5.push(rec.item);
    }
    return b1.concat(b2, b25, b3, b4, b5);
  }

  return {
    size: list.length,
    prepared,
    search,
  };
}

// Convenience function that caches the pre-tokenised index per items array identity via WeakMap.
export function searchShapes(items, query = "", opts = {}) {
  if (!Array.isArray(items) || !items.length) return [];
  let idx = indexCache.get(items);
  if (!idx) {
    idx = createShapeSearchIndex(items);
    indexCache.set(items, idx);
  }
  return idx.search(query, opts);
}

// Counts shapes per taxonomy category id for category chip badges.
export function countShapeCategories(items) {
  const counts = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const cat = item?.category ? (categoryById(item.category) ?? categoryOf(item.category)) : null;
    if (!cat) continue;
    counts.set(cat.id, (counts.get(cat.id) ?? 0) + 1);
  }
  return counts;
}
