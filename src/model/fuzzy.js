// Fuzzy label matching for pick lists: every query letter appears in the label in order. Consecutive letters and
// letters at the start of a word score higher; a shorter label wins a tie. Returns null when the letters do not fit.
const isWordChar = (ch) => /[a-z0-9]/i.test(ch);

export function fuzzyScore(query, label) {
  const q = String(query ?? "").toLowerCase().replace(/\s+/g, "");
  const text = String(label ?? "");
  if (!q) return 0;
  const lower = text.toLowerCase();
  const n = lower.length;
  if (q.length > n) return null;
  const startBonus = (i) => (i === 0 ? 6 : !isWordChar(text[i - 1]) && isWordChar(text[i]) ? 5
    : text[i] !== lower[i] && text[i - 1] === lower[i - 1] && isWordChar(text[i - 1]) ? 3 : 0);
  let prev = null;
  for (let j = 0; j < q.length; j++) {
    const row = new Array(n).fill(-Infinity);
    let bestBefore = -Infinity;
    for (let i = 0; i < n; i++) {
      if (lower[i] === q[j]) {
        let from = -Infinity;
        if (j === 0) from = 0;
        else if (prev) {
          if (i >= 2) from = bestBefore;
          if (i >= 1 && prev[i - 1] > -Infinity) from = Math.max(from, prev[i - 1] + 4);
        }
        if (from > -Infinity) row[i] = from + 1 + startBonus(i) - (j === 0 ? i * 0.05 : 0);
      }
      if (prev && i >= 1 && prev[i - 1] > bestBefore) bestBefore = prev[i - 1];
    }
    prev = row;
  }
  const best = Math.max(...prev);
  if (!(best > -Infinity)) return null;
  return best - n * 0.01;
}

// Scores every item by its label, drops non-matches and sorts best first; equal scores keep their list order.
export function fuzzyRank(items, query, labelOf = (x) => x?.label) {
  const scored = [];
  items.forEach((item, idx) => {
    const score = fuzzyScore(query, labelOf(item));
    if (score !== null) scored.push({ item, idx, score });
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.map((s) => s.item);
}
