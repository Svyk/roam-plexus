import { SHAPE_CATEGORIES, categoryById, categoryOf } from "./shape-taxonomy.js";

// Fast pure shape search across name, keywords, and category name.
// - Pre-tokenises each shape once when the index loads.
// - Words are ANDed, case-insensitive prefix match on word starts ("light" -> "Lightbulb", "bulb" -> "Light bulb"),
//   with a substring fallback on name and keywords ("bulb" -> "Lightbulb") ranked below every word-start match.
// - `#arrows`, `#Arrows`, or `[[Shapes/Arrows]]` filters by category.
// - Ranks: exact name (1) > name prefix (2) > name words (2.5) > keyword prefix (3) > category prefix (4)
//   > library prefix (5) > name substring (6) > keyword substring (7).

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
    kwNorm: kwWords.join(" "),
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
//   2: name prefix (full name starts with query phrase)
//   2.5: every word matches a name word prefix
//   3: keyword word-start match (all words match across name/keywords, with at least one in keywords)
//   4: category word-start match (all words match across name/keywords/category, with at least one in category)
//   5: library name word-start match (all words match when including library name, e.g. All tab)
//   6: name substring match (at least one word matched mid-word in name, ranked below every word-start match)
//   7: keyword substring match (at least one word matched mid-word in keywords, ranked below name substring)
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
    } else if (rec.nameNorm.includes(w)) {
      if (worstRank < 6) worstRank = 6;
    } else if (rec.kwNorm.includes(w)) {
      if (worstRank < 7) worstRank = 7;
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
// Above this size, build an exact 1/2/3-gram inverted index so 100,000-shape searches (including mid-word substrings
// and zero-hit queries) stay fast with 100% complete results and zero linear fallback scans.
const LARGE_INDEX_THRESHOLD = 5000;

function addPosting(map, key, idx) {
  let bucket = map.get(key);
  if (!bucket) {
    bucket = [idx];
    map.set(key, bucket);
  } else if (bucket[bucket.length - 1] !== idx) {
    bucket.push(idx);
  }
}

// Indexes all 1-, 2-, and 3-character substrings of every word (supports exact prefix AND mid-word substring lookup).
function indexSubstrings(byG1, byG2, byG3, words, idx) {
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const n = w.length;
    if (!n) continue;
    for (let j = 0; j < n; j += 1) {
      addPosting(byG1, w.charCodeAt(j), idx);
      if (j + 2 <= n) addPosting(byG2, w.slice(j, j + 2), idx);
      if (j + 3 <= n) addPosting(byG3, w.slice(j, j + 3), idx);
    }
  }
}

// Indexes 1-, 2-, and 3-character prefixes of every word (catWords and libWords are prefix-matched only).
function indexPrefixes(byG1, byG2, byG3, words, idx) {
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const n = w.length;
    if (!n) continue;
    addPosting(byG1, w.charCodeAt(0), idx);
    if (n >= 2) addPosting(byG2, w.slice(0, 2), idx);
    if (n >= 3) addPosting(byG3, w.slice(0, 3), idx);
  }
}

// Two-pointer intersection of two ascending integer arrays.
function intersectSorted(a, b) {
  const out = [];
  let i = 0;
  let j = 0;
  const al = a.length;
  const bl = b.length;
  while (i < al && j < bl) {
    const av = a[i];
    const bv = b[j];
    if (av === bv) { out.push(av); i += 1; j += 1; }
    else if (av < bv) i += 1;
    else j += 1;
  }
  return out;
}

// Builds a pre-tokenised search index with exact 1/2/3-gram posting lists (for >5,000 shapes) and category posting lists.
export function createShapeSearchIndex(items) {
  const list = Array.isArray(items) ? items : [];
  const len = list.length;
  const prepared = new Array(len);
  const byCategory = new Map();
  const categoryCounts = new Map();
  const usePostings = len > LARGE_INDEX_THRESHOLD;
  const byG1 = usePostings ? new Map() : null;
  const byG2 = usePostings ? new Map() : null;
  const byG3 = usePostings ? new Map() : null;

  for (let i = 0; i < len; i += 1) {
    const rec = prepareShape(list[i]);
    prepared[i] = rec;
    if (rec.catId) {
      let cList = byCategory.get(rec.catId);
      if (!cList) { cList = []; byCategory.set(rec.catId, cList); }
      cList.push(i);
      categoryCounts.set(rec.catId, (categoryCounts.get(rec.catId) ?? 0) + 1);
    }
    if (usePostings) {
      indexSubstrings(byG1, byG2, byG3, rec.nameWords, i);
      indexSubstrings(byG1, byG2, byG3, rec.kwWords, i);
      indexPrefixes(byG1, byG2, byG3, rec.catWords, i);
      indexPrefixes(byG1, byG2, byG3, rec.libWords, i);
    }
  }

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
      const catIndices = byCategory.get(wantCat);
      if (!catIndices) return [];
      const filtered = new Array(catIndices.length);
      for (let i = 0; i < catIndices.length; i += 1) filtered[i] = prepared[catIndices[i]].item;
      return filtered;
    }

    // Bucket by rank tier for O(N) grouping without expensive comparator work.
    const b1 = [];
    const b2 = [];
    const b25 = [];
    const b3 = [];
    const b4 = [];
    const b5 = [];
    const b6 = [];
    const b7 = [];
    const pushRank = (rank, item) => {
      if (rank === 1) b1.push(item);
      else if (rank === 2) b2.push(item);
      else if (rank === 2.5) b25.push(item);
      else if (rank === 3) b3.push(item);
      else if (rank === 4) b4.push(item);
      else if (rank === 5) b5.push(item);
      else if (rank === 6) b6.push(item);
      else if (rank === 7) b7.push(item);
    };

    if (usePostings) {
      // Gather exact posting lists for every required n-gram (and category); if any is empty, 0 matches immediately.
      const lists = [];
      if (wantCat) {
        const catBucket = byCategory.get(wantCat);
        if (!catBucket || !catBucket.length) return [];
        lists.push(catBucket);
      }
      for (let w = 0; w < words.length; w += 1) {
        const word = words[w];
        const wl = word.length;
        if (wl >= 3) {
          const head = byG3.get(word.slice(0, 3));
          if (!head || !head.length) return [];
          lists.push(head);
          if (wl > 3) {
            const tail = byG3.get(word.slice(wl - 3));
            if (!tail || !tail.length) return [];
            if (tail !== head) lists.push(tail);
          }
          if (wl >= 6) {
            const mid = byG3.get(word.slice((wl >> 1) - 1, (wl >> 1) + 2));
            if (!mid || !mid.length) return [];
            lists.push(mid);
          }
        } else if (wl === 2) {
          const b = byG2.get(word);
          if (!b || !b.length) return [];
          lists.push(b);
        } else {
          const b = byG1.get(word.charCodeAt(0));
          if (!b || !b.length) return [];
          lists.push(b);
        }
      }
      lists.sort((a, b) => a.length - b.length);
      let candidates = lists[0];
      for (let i = 1; i < lists.length && candidates.length > 64; i += 1) {
        candidates = intersectSorted(candidates, lists[i]);
        if (!candidates.length) return [];
      }
      for (let i = 0; i < candidates.length; i += 1) {
        const rec = prepared[candidates[i]];
        if (wantCat && rec.catId !== wantCat) continue;
        const rank = scorePrepared(rec, words, phrase);
        if (rank !== 0) pushRank(rank, rec.item);
      }
      return b1.concat(b2, b25, b3, b4, b5, b6, b7);
    }

    const scan = wantCat ? (byCategory.get(wantCat) ?? null) : null;
    if (wantCat && !scan) return [];
    const total = scan ? scan.length : len;
    for (let k = 0; k < total; k += 1) {
      const rec = prepared[scan ? scan[k] : k];
      const rank = scorePrepared(rec, words, phrase);
      if (rank !== 0) pushRank(rank, rec.item);
    }
    return b1.concat(b2, b25, b3, b4, b5, b6, b7);
  }

  return {
    size: len,
    prepared,
    categoryCounts,
    search,
  };
}

function cachedIndex(items) {
  let idx = indexCache.get(items);
  if (!idx) {
    idx = createShapeSearchIndex(items);
    indexCache.set(items, idx);
  }
  return idx;
}

// Convenience function that caches the pre-tokenised index per items array identity via WeakMap.
export function searchShapes(items, query = "", opts = {}) {
  if (!Array.isArray(items) || !items.length) return [];
  return cachedIndex(items).search(query, opts);
}

// Counts shapes per taxonomy category id for category chip badges (O(1) when index is already built).
export function countShapeCategories(items) {
  if (!Array.isArray(items) || !items.length) return new Map();
  const existing = indexCache.get(items);
  if (existing?.categoryCounts) return new Map(existing.categoryCounts);
  const counts = new Map();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const cat = item?.category ? (categoryById(item.category) ?? categoryOf(item.category)) : null;
    if (!cat) continue;
    counts.set(cat.id, (counts.get(cat.id) ?? 0) + 1);
  }
  return counts;
}
