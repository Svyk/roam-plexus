// What a back says about its entity, read the way Roam's attribute model reads it (attributes-data-model-new): the
// `Name:: value` blocks under the entity. Pure parsing of an outline tree, plus a thin reader that pulls the tree (and
// the harcs when the graph has any). Read only: nothing here writes `:harc/*` or `:attr/proxy`.

export const ATTR_CHIP_CHARS = 18;
export const ATTR_HEADER_CAP = 6;
export const ATTR_VALUE_CAP = 4;

const UID = "[A-Za-z0-9_-]{9}";
const CLASS_TAG = /#\.[^\s[\]]+|#\[\[\.[^\]]*\]\]/g;
const REF_TOKEN = /\[\[([^\]]+)\]\]|#\[\[([^\]]+)\]\]|#([^\s[\]#.,]+)|\(\((UID)\)\)/g;
const refToken = () => new RegExp(REF_TOKEN.source.replace("UID", UID), "g");

const stripClass = (text) => String(text ?? "").replace(CLASS_TAG, " ").replace(/\s+/g, " ").trim();

// The one node a string is exactly one reference to: [[Page]], #Page, #[[Page]] or ((uid)). Class tags do not count.
export function loneRef(string) {
  const text = String(string ?? "").trim();
  let m = /^\[\[([^\]]+)\]\]$/.exec(text);
  if (m && !m[1].includes("[[")) return { kind: "page", title: m[1] };
  m = /^#\[\[([^\]]+)\]\]$/.exec(text);
  if (m && !m[1].startsWith(".")) return { kind: "page", title: m[1] };
  m = /^#([^\s[\]#.,][^\s[\]#,]*)$/.exec(text);
  if (m) return { kind: "page", title: m[1] };
  m = new RegExp(`^\\(\\((${UID})\\)\\)$`).exec(text);
  if (m) return { kind: "block", uid: m[1] };
  return null;
}

// The entity a back describes: the back block itself, or the node it is exactly one ref to (the model's e-proxy rule).
export function backEntity(block) {
  const ref = loneRef(block?.string);
  if (ref) return ref;
  return { kind: "self", uid: block?.uid ?? null, title: block?.title ?? null };
}

// `Name:: tail` -> { name, tail } or null. A name that is a ref resolves one level: [[hello [[world]]]] is "hello".
export function parseAttr(string) {
  const text = String(string ?? "");
  const m0 = /::(?=\s|$)/.exec(text);
  const at = m0 ? m0.index : -1;
  if (at <= 0) return null;
  let name = text.slice(0, at).trim();
  if (!name || /\n/.test(name)) return null;
  const m = /^\[\[([\s\S]+)\]\]$/.exec(name);
  if (m) {
    const inner = m[1];
    const nested = inner.indexOf("[[");
    name = (nested > 0 ? inner.slice(0, nested) : inner.replace(/\[\[([^\]]+)\]\][\s\S]*$/, "$1")).trim();
  } else if (name.includes("[[")) {
    name = name.replace(/\[\[([^\]]+)\]\]/g, "$1").trim();
  }
  if (!name) return null;
  return { name, tail: text.slice(at + 2) };
}

const isMeta = (name, proxies) => {
  const key = String(name).trim().toLowerCase();
  return key === "roam/meta" || (proxies instanceof Set && proxies.has(key));
};

// Values of a text: refs-only content gives the refs, anything else gives the text itself (once).
// own: the value is this block (a child), so it keeps the block uid.
function valuesOf(text, { uid = null, resolve = null } = {}) {
  const clean = stripClass(text);
  if (!clean) return [];
  const re = refToken();
  const refs = [];
  let m;
  while ((m = re.exec(clean))) {
    if (m[1] != null) refs.push({ text: m[1], title: m[1] });
    else if (m[2] != null) refs.push({ text: m[2], title: m[2] });
    else if (m[3] != null) refs.push({ text: m[3], title: m[3] });
    else if (m[4] != null) {
      let got = "";
      try { got = String(resolve?.(m[4]) ?? ""); } catch { got = ""; }
      refs.push({ text: got.trim() || `((${m[4]}))`, uid: m[4] });
    }
  }
  const rest = clean.replace(refToken(), "").replace(/[\s,]+/g, "");
  if (refs.length && !rest) return refs;
  return [uid ? { text: clean, uid } : { text: clean }];
}

const byOrder = (a, b) => (a?.order ?? 0) - (b?.order ?? 0);
const kidsOf = (node) => (Array.isArray(node?.children) ? [...node.children].sort(byOrder) : []);

// How an attribute block reads in plain text: `Name:: value` is `Name: value`. Any other string comes back unchanged.
export function attrPlain(string) {
  const attr = parseAttr(string);
  if (!attr) return String(string ?? "");
  const tail = stripClass(attr.tail);
  return tail ? `${attr.name}: ${tail}` : `${attr.name}:`;
}

// The attributes of the entity whose outline is `block` (its children): [{ name, values: [{ text, uid?, title? }] }] in
// outline order. A non-blank tail is the one value and its children are plain sub-content; a bare `Name::` takes its
// child blocks as values (children that are attributes themselves are about the relationship, so they are skipped);
// pass-through attributes (roam/meta and `proxies`) hand their nested attributes to this entity.
export function outlineAttrs(block, { proxies = null, resolve = null, depth = 0 } = {}) {
  const out = [];
  if (depth > 4) return out;
  for (const child of kidsOf(block)) {
    const attr = parseAttr(child?.string);
    if (!attr) continue;
    if (isMeta(attr.name, proxies)) {
      out.push(...outlineAttrs(child, { proxies, resolve, depth: depth + 1 }));
      continue;
    }
    let values = valuesOf(attr.tail, { resolve });
    if (!values.length) {
      values = [];
      for (const kid of kidsOf(child)) {
        if (parseAttr(kid?.string)) continue;
        values.push(...valuesOf(kid?.string, { uid: kid?.uid ?? null, resolve }));
      }
    }
    out.push({ name: attr.name, values });
  }
  return out;
}

const HARC_PATTERN = "{:harc/_e [{:harc/a [:node/title]} {:harc/v [:block/uid :node/title :block/string :harc/v-string]}]}";
const KID = ":block/uid :block/string :block/order";
export const TREE_PATTERN = `[:block/uid :block/string :node/title {:block/children [${KID} {:block/children [${KID} {:block/children [${KID} {:block/children [${KID}]}]}]}]} ${HARC_PATTERN}]`;

const many = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// A pulled tree (Roam keyword keys) as { uid, string, title, children, harcs }.
export function normTree(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kid = (n) => ({
    uid: n[":block/uid"] ?? null,
    string: n[":block/string"] ?? "",
    order: n[":block/order"] ?? 0,
    children: many(n[":block/children"]).map(kid),
  });
  return {
    uid: raw[":block/uid"] ?? null,
    string: raw[":block/string"] ?? "",
    title: raw[":node/title"] ?? null,
    children: many(raw[":block/children"]).map(kid),
    harcs: many(raw[":harc/_e"]),
  };
}

// Attributes from harcs (`:harc/_e` rows), same shape as outlineAttrs. Empty when the graph has none for this entity.
export function harcAttrs(rows) {
  const out = [];
  for (const row of many(rows)) {
    const a = many(row?.[":harc/a"])[0];
    const name = a?.[":node/title"];
    if (!name) continue;
    const values = [];
    for (const v of many(row[":harc/v"])) {
      if (v == null) continue;
      if (v[":harc/v-string"] != null) values.push({ text: String(v[":harc/v-string"]) });
      else if (v[":node/title"] != null) values.push({ text: String(v[":node/title"]), title: String(v[":node/title"]) });
      else if (v[":block/string"] != null) values.push({ text: String(v[":block/string"]), uid: v[":block/uid"] ?? null });
    }
    out.push({ name, values });
  }
  return out;
}

const lookupOf = (target) => (target?.title != null ? [":node/title", target.title] : [":block/uid", target?.uid]);

// Reads what a back says about its entity. pull(pattern, lookup) is roamAlphaAPI.data.pull; q is roamAlphaAPI.data.q
// (optional, only for pass-through attribute pages). target: { uid } (a back block) or { title } (a page).
// Harcs when the entity has any, else the outline by the model's rules. Returns [] on any failure.
export function createAttrReader({ pull, q = null } = {}) {
  let proxies = null;
  const proxyNames = () => {
    if (proxies) return proxies;
    proxies = new Set();
    try {
      const rows = q?.("[:find ?t :where [?p :attr/proxy true] [?p :node/title ?t]]") ?? [];
      for (const r of rows) if (typeof r?.[0] === "string") proxies.add(r[0].trim().toLowerCase());
    } catch { /* no proxy pages readable */ }
    return proxies;
  };
  const resolve = (uid) => {
    try { return pull("[:block/string]", [":block/uid", uid])?.[":block/string"] ?? ""; } catch { return ""; }
  };
  const treeOf = (target) => {
    try { return normTree(pull(TREE_PATTERN, lookupOf(target))); } catch { return null; }
  };
  // { attrs, block }: block is the back block as pulled ({ uid, string, children }), so a caller that also needs to know
  // whether the back has content does not pull twice.
  const readFull = (target) => {
    if (!target || typeof pull !== "function" || (target.uid == null && target.title == null)) return { attrs: [], block: null };
    const first = treeOf(target);
    if (!first) return { attrs: [], block: null };
    let root = first;
    const entity = backEntity(first);
    if (entity.kind !== "self") {
      root = treeOf(entity.kind === "page" ? { title: entity.title } : { uid: entity.uid });
      if (!root) return { attrs: [], block: first };
    }
    const fromHarcs = harcAttrs(root.harcs);
    return { attrs: fromHarcs.length ? fromHarcs : outlineAttrs(root, { proxies: proxyNames(), resolve }), block: first };
  };
  return { readFull, read: (target) => readFull(target).attrs };
}

// The attribute entry for a name (case-insensitive), or null.
export function pickAttr(attrs, name) {
  const key = String(name ?? "").trim().toLowerCase();
  if (!key) return null;
  return (Array.isArray(attrs) ? attrs : []).find((a) => String(a?.name ?? "").trim().toLowerCase() === key) ?? null;
}

// The chip's text: the first value of the named attribute, cut at `max` characters. "" when there is none.
export function chipText(attrs, name, max = ATTR_CHIP_CHARS) {
  const first = pickAttr(attrs, name)?.values?.[0]?.text;
  const text = String(first ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

// True when the named attribute has a value equal (case-insensitive) to `value` by text or page title. An empty value
// matches any card that has the attribute.
export function attrMatches(attrs, name, value) {
  const attr = pickAttr(attrs, name);
  if (!attr) return false;
  const want = String(value ?? "").trim().toLowerCase();
  if (!want) return true;
  return attr.values.some((v) => String(v.text ?? "").trim().toLowerCase() === want || String(v.title ?? "").trim().toLowerCase() === want);
}

// The cards that pass "only where [name] is [value]". readAttrs(card) -> attrs. No name: every card passes.
export function filterByAttr(cards, { name = "", value = "" } = {}, readAttrs) {
  if (!String(name ?? "").trim()) return cards;
  return cards.filter((card) => {
    let attrs = [];
    try { attrs = readAttrs(card) ?? []; } catch { attrs = []; }
    return attrMatches(attrs, name, value);
  });
}

// What the header lists: up to `cap` attributes, each with up to ATTR_VALUE_CAP values, an attribute with no value kept.
export function headerRows(attrs, cap = ATTR_HEADER_CAP) {
  return (Array.isArray(attrs) ? attrs : []).slice(0, cap).map((a) => ({
    name: a.name,
    values: a.values.slice(0, ATTR_VALUE_CAP),
    more: Math.max(0, a.values.length - ATTR_VALUE_CAP),
  }));
}
