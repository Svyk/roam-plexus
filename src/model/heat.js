// Colouring regions from Roam data: an attribute's first value, or how many blocks reference the region's entity.
// Read only. Pure apart from the pull and q functions it is given.

import { REGION_COMPONENT } from "./region.js";
import { createAttrReader, loneRef, pickAttr } from "./back-attrs.js";

export const NO_DATA_COLOUR = "#d9d9d9";
export const OTHER_COLOUR = "#b3b3b3";
export const NO_DATA_LABEL = "No data";
export const OTHER_LABEL = "Other";
// ColorBrewer YlOrRd (5 classes), low to high.
export const SEQUENTIAL = ["#ffffb2", "#fecc5c", "#fd8d3c", "#f03b20", "#bd0026"];
// ColorBrewer Set2 without its grey: seven hues, the rest share one grey.
export const CATEGORICAL = ["#66c2a5", "#fc8d62", "#8da0cb", "#e78ac3", "#a6d854", "#ffd92f", "#e5c494"];
const DAY_MS = 86400000;

const NUMBER = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(?:%|[a-z/µ°]+\.?)?$/i;

// "12", "3.5 CFU", "40%", "1,200" -> number; anything else -> null.
export function parseNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  const text = String(value).trim().replace(/(\d),(?=\d{3}\b)/g, "$1");
  const m = NUMBER.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

const blank = (v) => v == null || (typeof v === "string" && v.trim() === "");

// [{ uid, value }] for the regions. readValue(entry) may throw: that region gets null.
export function heatValues(regions, readValue) {
  return (Array.isArray(regions) ? regions : []).map((entry) => {
    let value = null;
    try { value = readValue(entry); } catch { value = null; }
    return { uid: entry?.uid, value: blank(value) ? null : value };
  });
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

// How to colour a list of values. kind "auto": numeric when every value that has one reads as a number.
// Numeric: five equal-width steps from the lowest to the highest value. Categorical: the most frequent value first.
export function heatScale(values, { kind = "auto" } = {}) {
  const list = (Array.isArray(values) ? values : []).map((v) => (v && typeof v === "object" && "value" in v ? v.value : v));
  const present = list.filter((v) => !blank(v));
  const missing = list.length - present.length;
  const nums = present.map(parseNumber);
  const numeric = kind === "numeric" || (kind === "auto" && present.length > 0 && nums.every((n) => n != null));
  const noData = missing ? [{ label: NO_DATA_LABEL, colour: NO_DATA_COLOUR, count: missing }] : [];

  if (numeric) {
    const known = nums.filter((n) => n != null);
    const lo = known.length ? Math.min(...known) : 0;
    const hi = known.length ? Math.max(...known) : 0;
    const steps = SEQUENTIAL.length;
    // Whole numbers (reference counts, scores) get whole-number steps: one per value when they fit, else equal runs.
    const whole = hi !== lo && known.every(Number.isInteger);
    const run = whole ? Math.ceil((hi - lo + 1) / steps) : 0;
    const runs = whole ? Math.ceil((hi - lo + 1) / run) : 0;
    const runColour = (i) => SEQUENTIAL[runs > 1 ? Math.round((i * (steps - 1)) / (runs - 1)) : 0];
    const width = (hi - lo) / steps;
    const binOf = (n) => (hi === lo ? Math.floor(steps / 2) : Math.min(steps - 1, Math.max(0, Math.floor((n - lo) / width))));
    const colourAt = (n) => (whole ? runColour(Math.min(runs - 1, Math.max(0, Math.floor((Math.round(n) - lo) / run)))) : SEQUENTIAL[binOf(n)]);
    const counts = new Array(steps).fill(0);
    for (const n of known) counts[binOf(n)] += 1;
    const legend = [];
    if (hi === lo) {
      if (known.length) legend.push({ label: fmt(lo), colour: SEQUENTIAL[binOf(lo)], count: known.length });
    } else if (whole) {
      for (let i = 0; i < runs; i += 1) {
        const a = lo + run * i;
        const b = Math.min(hi, a + run - 1);
        legend.push({ label: a === b ? fmt(a) : `${fmt(a)} to ${fmt(b)}`, colour: runColour(i), count: known.filter((n) => n >= a && n <= b).length });
      }
    } else {
      for (let i = 0; i < steps; i += 1) {
        const a = lo + width * i;
        const b = i === steps - 1 ? hi : lo + width * (i + 1);
        legend.push({ label: `${fmt(a)} to ${fmt(b)}`, colour: SEQUENTIAL[i], count: counts[i] });
      }
    }
    return {
      kind: "numeric",
      colourOf: (value) => {
        const n = blank(value) ? null : parseNumber(value);
        return n == null ? NO_DATA_COLOUR : colourAt(n);
      },
      labelOf: (value) => (blank(value) ? NO_DATA_LABEL : String(value)),
      legend: [...legend, ...noData],
    };
  }

  const keyOf = (v) => String(v).trim().toLowerCase();
  const groups = new Map();
  present.forEach((v, order) => {
    const key = keyOf(v);
    const g = groups.get(key);
    if (g) g.count += 1;
    else groups.set(key, { label: String(v).trim(), count: 1, order });
  });
  const ranked = [...groups.entries()].sort((a, b) => b[1].count - a[1].count || a[1].order - b[1].order);
  const colours = new Map();
  const legend = [];
  let other = 0;
  ranked.forEach(([key, g], i) => {
    if (i < CATEGORICAL.length) {
      colours.set(key, CATEGORICAL[i]);
      legend.push({ label: g.label, colour: CATEGORICAL[i], count: g.count });
    } else other += g.count;
  });
  if (other) legend.push({ label: OTHER_LABEL, colour: OTHER_COLOUR, count: other });
  return {
    kind: "categorical",
    colourOf: (value) => (blank(value) ? NO_DATA_COLOUR : colours.get(keyOf(value)) ?? OTHER_COLOUR),
    labelOf: (value) => (blank(value) ? NO_DATA_LABEL : String(value).trim()),
    legend: [...legend, ...noData],
  };
}

// uid -> { fill, label } for the layer, from the values and their scale.
export function heatMap(values, scale) {
  const out = new Map();
  for (const { uid, value } of values) out.set(uid, { fill: scale.colourOf(value), label: scale.labelOf(value) });
  return out;
}

// The caption: the text after the region macro on the region block's own string.
const captionOf = (entry) => String(entry?.region?.caption ?? "").trim();

// What a region stands for: the one page or block its caption refers to, else the region block itself.
export function regionEntity(entry) {
  const ref = loneRef(captionOf(entry));
  if (ref?.kind === "page") return { kind: "page", title: ref.title };
  if (ref?.kind === "block") return { kind: "block", uid: ref.uid };
  return { kind: "self", uid: entry?.uid };
}

const targetOf = (entity) => (entity.kind === "page" ? { title: entity.title } : { uid: entity.uid });
const firstText = (attr) => {
  const text = attr?.values?.find((v) => !blank(v?.text))?.text;
  return text == null ? null : String(text).trim();
};

const REF_EXCLUDE = `[?b :block/string ?bs] (not [(clojure.string/starts-with? ?bs "{{[[${REGION_COMPONENT}]]")])`;

// Reads values for the regions of one drawing. pull and q are roamAlphaAPI.data.pull and .q.
export function createHeatReader({ pull, q = null, now = () => Date.now() } = {}) {
  const reader = createAttrReader({ pull, q });

  // The named attribute's first value: on the entity first, then (for a page or block entity) on the region block.
  function attrValue(entry, name) {
    const entity = regionEntity(entry);
    let got = firstText(pickAttr(reader.read(targetOf(entity)), name));
    if (got == null && entity.kind !== "self") got = firstText(pickAttr(reader.read({ uid: entry.uid }), name));
    return got;
  }

  // Attribute names found on these regions, in the order met.
  function attrNames(entries) {
    const seen = new Map();
    for (const entry of entries) {
      const entity = regionEntity(entry);
      const lists = [];
      try { lists.push(reader.read(targetOf(entity))); } catch { /* skip */ }
      if (entity.kind !== "self") { try { lists.push(reader.read({ uid: entry.uid })); } catch { /* skip */ } }
      for (const list of lists) for (const a of list) if (a?.name && !seen.has(a.name.toLowerCase())) seen.set(a.name.toLowerCase(), a.name);
    }
    return [...seen.values()];
  }

  // Map uid -> number of blocks that reference the region's entity (the region blocks themselves do not count).
  // At most two queries for all regions: one for page entities (by title), one for block entities (by uid).
  // days: only blocks edited in the last N days (:edit/time); null counts all time.
  function refCounts(entries, { days = null } = {}) {
    const titles = new Set();
    const uids = new Set();
    const ents = entries.map((entry) => ({ entry, entity: regionEntity(entry) }));
    for (const { entity } of ents) {
      if (entity.kind === "page") titles.add(entity.title);
      else uids.add(entity.uid);
    }
    const windowed = Number.isFinite(days) && days > 0;
    const since = windowed ? now() - days * DAY_MS : null;
    const win = windowed ? " [?b :edit/time ?e] [(> ?e ?since)]" : "";
    const inputs = windowed ? " ?since" : "";
    const tail = windowed ? [since] : [];
    const byTitle = new Map();
    const byUid = new Map();
    if (titles.size) {
      const query = `[:find ?k (count ?b) :in $ [?k ...]${inputs} :where [?p :node/title ?k] [?b :block/refs ?p]${win} ${REF_EXCLUDE}]`;
      for (const row of q(query, [...titles], ...tail) ?? []) byTitle.set(row[0], Number(row[1]) || 0);
    }
    if (uids.size) {
      const query = `[:find ?k (count ?b) :in $ [?k ...]${inputs} :where [?p :block/uid ?k] [?b :block/refs ?p]${win} ${REF_EXCLUDE}]`;
      for (const row of q(query, [...uids], ...tail) ?? []) byUid.set(row[0], Number(row[1]) || 0);
    }
    const out = new Map();
    for (const { entry, entity } of ents) out.set(entry.uid, (entity.kind === "page" ? byTitle.get(entity.title) : byUid.get(entity.uid)) ?? 0);
    return out;
  }

  return { attrValue, attrNames, refCounts };
}

// The whole read for one choice { by: "attr" | "refs", name, days }: { values, scale, map, legend, title }.
export function computeHeat(entries, choice, reader) {
  const by = choice?.by === "refs" ? "refs" : "attr";
  let values;
  if (by === "refs") {
    let counts = new Map();
    try { counts = reader.refCounts(entries, { days: choice?.days ?? null }); } catch { counts = null; }
    values = heatValues(entries, (e) => (counts ? counts.get(e.uid) ?? 0 : null));
  } else {
    const name = String(choice?.name ?? "").trim();
    values = heatValues(entries, (e) => reader.attrValue(e, name));
  }
  const scale = heatScale(values);
  const title = by === "refs"
    ? (choice?.days ? `References, last ${choice.days} days` : "References")
    : String(choice?.name ?? "").trim();
  return { values, scale, map: heatMap(values, scale), legend: { title, rows: scale.legend }, title };
}
