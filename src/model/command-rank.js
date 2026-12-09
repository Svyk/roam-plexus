// Pure ranking and grouping for the command list. No DOM.

export const noSelection = () => ({ open: false, count: 0, byType: {} });

export function selectionSummary(elements, selectedIds) {
  const ids = selectedIds instanceof Set ? selectedIds : new Set(Array.isArray(selectedIds) ? selectedIds : Object.keys(selectedIds ?? {}));
  const byType = {};
  let count = 0;
  if (ids.size) {
    for (const el of elements ?? []) {
      if (!el || el.isDeleted || !ids.has(el.id)) continue;
      count++;
      byType[el.type] = (byType[el.type] ?? 0) + 1;
    }
  }
  return { open: true, count, byType };
}

export function applies(when, sel) {
  if (when === undefined || when === null) return "unknown";
  if (when === "any") return "any";
  if (typeof when !== "object") return "unknown";
  if (!sel?.open) return "no";
  const total = sel.count ?? 0;
  const types = Array.isArray(when.types) && when.types.length ? when.types : null;
  let matching = total;
  if (types) {
    matching = 0;
    for (const t of types) matching += sel.byType?.[t] ?? 0;
  }
  const min = when.min ?? 1;
  const max = when.max ?? Infinity;
  return matching >= min && total <= max ? "yes" : "no";
}

const TYPE_WORDS = {
  text: "text",
  image: "an image",
  frame: "a frame",
  arrow: "an arrow or line",
  line: "an arrow or line",
};

export function whyNot(when, sel) {
  if (!sel?.open) return "open a drawing";
  if (!when || typeof when !== "object") return "";
  const types = Array.isArray(when.types) && when.types.length ? when.types : null;
  let matching = sel.count ?? 0;
  if (types) {
    matching = 0;
    for (const t of types) matching += sel.byType?.[t] ?? 0;
  }
  const min = when.min ?? 1;
  let text;
  if (matching < min) {
    if (types) {
      const words = [...new Set(types.map((t) => TYPE_WORDS[t] ?? String(t)))];
      text = `select ${words.join(" or ")}`;
    } else text = min <= 1 ? "select a shape" : `select ${min} or more`;
  } else text = "select fewer";
  return text.length > 28 ? text.slice(0, 28) : text;
}

// Each set is one idea; every word in it widens the haystack of a row that has any of the others.
const SYNONYM_SETS = [
  ["colour", "color"],
  ["align", "space", "distribute", "spread", "line up"],
  ["centre", "center"],
  ["size", "resize", "scale"],
  ["picture", "image"],
  ["connector", "arrow"],
  ["delete", "remove"],
  ["duplicate", "copy", "clone"],
  ["note", "card", "sticky"],
  ["export", "save", "download"],
  ["group", "box", "wrap"],
  ["zoom", "fit"],
  ["link", "url", "page"],
  ["slide", "present"],
  ["text", "label", "font"],
];
const SYNONYMS = new Map();
for (const set of SYNONYM_SETS) for (const word of set) SYNONYMS.set(word, set);

function synonymsFor(text) {
  const out = new Set();
  for (const raw of text.split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    const set = SYNONYMS.get(raw) ?? SYNONYMS.get(raw.replace(/s$/, ""));
    if (set) for (const w of set) out.add(w);
  }
  return [...out].join(" ");
}

export function prepare(commands) {
  return (commands ?? []).map((cmd, idx) => {
    const label = String(cmd?.label ?? "").toLowerCase();
    const base = `${label} ${String(cmd?.group ?? "").toLowerCase()} ${(cmd?.keywords ?? []).join(" ").toLowerCase()}`;
    return { cmd, idx, label, hay: `${base} ${synonymsFor(base)}` };
  });
}

function startsWord(label, token) {
  for (let i = label.indexOf(token); i !== -1; i = label.indexOf(token, i + 1)) {
    if (i === 0 || !/[a-z0-9]/.test(label[i - 1])) return true;
  }
  return false;
}

function rankOf(label, query, tokens) {
  if (label.startsWith(query)) return 0;
  if (tokens.every((t) => startsWord(label, t))) return 1;
  if (tokens.every((t) => label.includes(t))) return 2;
  return 3;
}

export const queryTokens = (query) => String(query ?? "").toLowerCase().trim().split(/\s+/).filter(Boolean);

function subsequenceSpan(label, letters) {
  let at = -1;
  let first = -1;
  for (const ch of letters) {
    at = label.indexOf(ch, at + 1);
    if (at === -1) return -1;
    if (first === -1) first = at;
  }
  return at - first;
}

// Returns { rows, fallback }. rows are prepared rows ({ cmd, idx, label, hay }).
export function search(prepared, query, { sel, recentIds } = {}) {
  const tokens = queryTokens(query);
  if (!tokens.length) return { rows: [...prepared], fallback: false };
  const text = tokens.join(" ");
  const recentAt = new Map();
  (recentIds ?? []).forEach((id, i) => { if (!recentAt.has(id)) recentAt.set(id, i); });
  const scored = [];
  for (const row of prepared) {
    const hay = row.hay;
    let ok = true;
    for (const t of tokens) if (!hay.includes(t)) { ok = false; break; }
    if (!ok) continue;
    const rank = rankOf(row.label, text, tokens);
    const a = applies(row.cmd.when, sel ?? noSelection());
    const recent = row.cmd.id !== undefined && recentAt.has(row.cmd.id) ? recentAt.get(row.cmd.id) : Infinity;
    scored.push({ row, rank, tier: a === "yes" ? 0 : a === "no" ? 2 : 1, recent });
  }
  if (scored.length) {
    scored.sort((x, y) => x.rank - y.rank || x.tier - y.tier
      || (x.recent === y.recent ? 0 : x.recent - y.recent) || x.row.idx - y.row.idx);
    return { rows: scored.map((s) => s.row), fallback: false };
  }
  const letters = text.replace(/\s+/g, "");
  const near = [];
  for (const row of prepared) {
    const span = subsequenceSpan(row.label, letters);
    if (span >= 0) near.push({ row, span });
  }
  near.sort((x, y) => x.span - y.span || x.row.idx - y.row.idx);
  return { rows: near.slice(0, 12).map((n) => n.row), fallback: near.length > 0 };
}

// How narrowly a row's `when` fits this selection: a matching type list, then "two or more", then "one or more".
function specificity(when, sel) {
  if (!when || typeof when !== "object") return 0;
  let score = Array.isArray(when.types) && when.types.length ? 3 : (when.min ?? 1) >= 2 ? 2 : 1;
  if (when.max !== undefined && when.max === sel.count) score += 0.5;
  return score;
}

const SELECTION_CAP = 8;
const PINNED_CAP = 12;
const RECENT_CAP = 6;

export function sections(prepared, { sel, pinnedIds = [], recentIds = [], groupOrder = [] } = {}) {
  const byId = new Map();
  for (const row of prepared) if (row.cmd.id !== undefined && !byId.has(row.cmd.id)) byId.set(row.cmd.id, row);
  const used = new Set();
  const out = [];
  const take = (title, rows) => {
    if (!rows.length) return;
    for (const r of rows) used.add(r);
    out.push({ title, rows });
  };
  const recentRows = recentIds.map((id) => byId.get(id)).filter(Boolean);
  if (sel?.count > 0) {
    const yes = prepared.filter((r) => applies(r.cmd.when, sel) === "yes");
    const yesSet = new Set(yes);
    const recentYes = [...new Set(recentRows.filter((r) => yesSet.has(r)))];
    const seen = new Set(recentYes);
    const rest = yes.filter((r) => !seen.has(r))
      .map((r) => ({ r, score: specificity(r.cmd.when, sel) }))
      .sort((x, y) => y.score - x.score || x.r.idx - y.r.idx)
      .map((x) => x.r);
    const ordered = [...recentYes, ...rest];
    take("For this selection", ordered.slice(0, SELECTION_CAP));
  }
  const pinned = [];
  for (const id of pinnedIds) {
    const row = byId.get(id);
    if (row && !used.has(row) && !pinned.includes(row)) pinned.push(row);
    if (pinned.length >= PINNED_CAP) break;
  }
  take("Pinned", pinned);
  take("Recent", recentRows.filter((r) => !used.has(r)).slice(0, RECENT_CAP));
  const groups = new Map();
  for (const row of prepared) {
    if (used.has(row)) continue;
    const name = row.cmd.group || "More";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  const order = [...groupOrder.filter((g) => groups.has(g)), ...[...groups.keys()].filter((g) => g !== "More" && !groupOrder.includes(g))];
  if (groups.has("More")) order.push("More");
  for (const name of order) take(name, groups.get(name));
  return out;
}

const MAC_KEYS = { ctrl: "⌃", control: "⌃", alt: "⌥", option: "⌥", opt: "⌥", shift: "⇧", cmd: "⌘", command: "⌘", meta: "⌘" };
const MAC_ORDER = ["⌃", "⌥", "⇧", "⌘"];

export function formatHotkey(text, mac) {
  const raw = String(text ?? "");
  if (!mac || !raw) return raw;
  const parts = raw.split("+").map((p) => p.trim()).filter(Boolean);
  const mods = new Set();
  let key = "";
  for (const p of parts) {
    const m = MAC_KEYS[p.toLowerCase()];
    if (m) mods.add(m);
    else key = p.length === 1 ? p.toUpperCase() : p;
  }
  return `${MAC_ORDER.filter((m) => mods.has(m)).join("")}${key}`;
}

// Matched label ranges for highlighting: [[start, end], ...] merged and sorted. Label tokens only.
export function hitRanges(label, tokens) {
  const lower = String(label ?? "").toLowerCase();
  const ranges = [];
  for (const t of tokens) {
    if (!t) continue;
    let at = -1;
    for (let i = lower.indexOf(t); i !== -1; i = lower.indexOf(t, i + 1)) {
      if (at === -1) at = i;
      if (i === 0 || !/[a-z0-9]/.test(lower[i - 1])) { at = i; break; }
    }
    if (at !== -1) ranges.push([at, at + t.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}
