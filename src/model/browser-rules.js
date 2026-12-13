// NEW-06: discovery rules for Browse's "Where to look". Pure: no DOM, no Roam calls.
// A filter is clauses split by ";" or new lines, all of which must hold:
//   /pattern/flags   a regular expression tried on the drawing's name, its page title and its attribute lines
//   Name:: value     the drawing (or its page) has attribute Name with that value; "Name::" alone means any value
//   #tag, #[[tag]]   the drawing, or a block on its page, refers to the tag page (same as the "Tagged with" scope)
//   plain words      every word appears in the name, page title or attribute lines (case ignored)
// The scope picked beside it (whole graph, this page, pages linking here, tagged with) still decides what is listed.
export const RULE_PATTERN_MAX = 200;
export const RULE_TEXT_MAX = 4000;
const ATTR_RE = /^([^:\n]{1,120}?)\s*::\s*([\s\S]*)$/;
const LINE_ATTR_RE = /^\s*([^:\n]{1,120}?)\s*::\s*(.*)$/;

const fold = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const stripRef = (s) => String(s ?? "").trim().replace(/^#?\[\[([\s\S]*)\]\]$/, "$1").replace(/^#/, "").trim();

// { rules, error }. rules: [{ type: "regex", re } | { type: "attr", name, value } | { type: "tag", title } | { type: "text", words }].
// A clause that cannot be read (a bad regular expression) gives `error` and is left out.
export function parseDiscoveryRules(text) {
  const rules = [];
  let error = null;
  for (const raw of String(text ?? "").split(/[;\n]/)) {
    const clause = raw.trim();
    if (!clause) continue;
    const rx = /^\/(.+)\/([a-z]*)$/.exec(clause);
    if (rx) {
      if (rx[1].length > RULE_PATTERN_MAX) { error ??= "That pattern is too long"; continue; }
      const flags = [...new Set(rx[2].replace(/[^imsu]/g, ""))].join("");
      try { rules.push({ type: "regex", re: new RegExp(rx[1], flags) }); } catch { error ??= `Not a valid pattern: ${clause}`; }
      continue;
    }
    const attr = ATTR_RE.exec(clause);
    if (attr && attr[1].trim()) {
      rules.push({ type: "attr", name: fold(stripRef(attr[1])), value: fold(stripRef(attr[2])) });
      continue;
    }
    if (/^#\S|^\[\[[\s\S]+\]\]$/.test(clause)) {
      const title = stripRef(clause);
      if (title) rules.push({ type: "tag", title });
      continue;
    }
    const words = fold(clause).split(" ").filter(Boolean);
    if (words.length) rules.push({ type: "text", words });
  }
  return { rules, error };
}

// The tags the rules ask about (page titles), to look up once per listing.
export const ruleTags = (rules) => [...new Set((rules ?? []).filter((r) => r.type === "tag").map((r) => r.title))];

// [{ name, value }] from block strings that read `Name:: value`, names and values folded to lower case.
export function attributeLines(strings) {
  const out = [];
  for (const s of Array.isArray(strings) ? strings : []) {
    const m = LINE_ATTR_RE.exec(String(s ?? ""));
    if (m && m[1].trim()) out.push({ name: fold(stripRef(m[1])), value: fold(stripRef(m[2])) });
  }
  return out;
}

// True when `item` ({ id, name, meta }) passes every rule. facts: { lines: [strings] } (the drawing's and its page's
// block strings, for attributes and text); tagged: Map of tag title -> Set of drawing uids.
export function matchesRules(item, rules, { lines = [], tagged = new Map() } = {}) {
  if (!rules?.length) return true;
  const attrs = attributeLines(lines);
  const hay = [item?.name, item?.meta, ...lines].map((s) => String(s ?? "")).join("\n").slice(0, RULE_TEXT_MAX);
  const low = hay.toLowerCase();
  return rules.every((r) => {
    if (r.type === "regex") { r.re.lastIndex = 0; return r.re.test(hay); }
    if (r.type === "attr") return attrs.some((a) => a.name === r.name && (!r.value || a.value === r.value || a.value.includes(r.value)));
    if (r.type === "tag") return !!tagged.get(r.title)?.has(item?.id);
    if (r.type === "text") return r.words.every((w) => low.includes(w));
    return true;
  });
}
