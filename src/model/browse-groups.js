// Pure logic for Roam-native Browse asset groups (e.g. `#icon`, `Icons/*`, `Status:: Done`, `/regex/i`)
// and default insert width scaling for Browse icons and library shapes. No DOM, no Roam API.

export const BROWSE_INSERT_WIDTH_MIN = 48;
export const BROWSE_INSERT_WIDTH_MAX = 1200;
export const ASSET_GROUPS_CAP = 24;
const REGEX_MAX_LEN = 120;

export function browseInsertWidthOf(value) {
  if (value === "" || value == null || value === 0 || value === "0") return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(Math.min(BROWSE_INSERT_WIDTH_MAX, Math.max(BROWSE_INSERT_WIDTH_MIN, n)));
}

const slugOf = (name, index) => {
  const slug = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug ? `grp-${slug}` : `grp-${index + 1}`;
};

// Parses newline-separated `Name = rule` definitions (or an array of `{ name, rule }`) into normalized groups.
export function parseAssetGroups(raw) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object") entries.push([String(item.name ?? ""), String(item.rule ?? "")]);
    }
  } else {
    const text = String(raw ?? "").trim();
    if (!text) return [];
    if (text.startsWith("[")) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parseAssetGroups(parsed);
      } catch { /* fall through to line parser */ }
    }
    for (const line of text.replace(/\\n/g, "\n").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("//")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        entries.push([trimmed.slice(0, eq), trimmed.slice(eq + 1)]);
      } else {
        // Shorthand: a lone `#tag` or `Prefix/*` line derives its label from the rule itself.
        const label = trimmed.replace(/^#\[\[|\]\]$|^#|\/\*$/g, "").trim();
        if (label) entries.push([label, trimmed]);
      }
    }
  }

  const out = [];
  const seen = new Set();
  for (let i = 0; i < entries.length && out.length < ASSET_GROUPS_CAP; i += 1) {
    const name = String(entries[i][0] ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const rule = String(entries[i][1] ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!name || !rule) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: slugOf(name, out.length), name, rule });
  }
  return out;
}

export function serializeAssetGroups(groups, { singleLine = false } = {}) {
  return parseAssetGroups(groups).map((g) => `${g.name} = ${g.rule}`).join(singleLine ? "\\n" : "\n");
}

function itemSearchFields(item) {
  const parts = [];
  if (item?.name) parts.push(String(item.name));
  if (item?.title) parts.push(String(item.title));
  if (item?.page) parts.push(String(item.page));
  if (item?.library) parts.push(String(item.library));
  if (item?.category) parts.push(String(item.category));
  if (item?.meta) parts.push(String(item.meta));
  if (item?.note) parts.push(String(item.note));
  if (Array.isArray(item?.keywords)) {
    for (const k of item.keywords) if (k) parts.push(String(k));
  }
  if (Array.isArray(item?.tags)) {
    for (const t of item.tags) if (t) parts.push(String(t));
  }
  return parts;
}

// Compiles a single Roam-native asset group rule into a fast predicate `(item, ctx?) => boolean`.
// Supported syntaxes:
//   - `Icons/*` or `Drawings/Arch/*`: page, library, title, or name prefix
//   - `#tag` or `#[[Multi word]]`: tag, keyword, category, or text mention
//   - `Attr:: value`: Roam attribute clause (checks `ctx.factsOf(item)` when supplied, else `note`/`meta`)
//   - `/pattern/flags`: safe case-insensitive regex across item fields
//   - plain words: case-insensitive substring match across item fields
export function compileAssetGroup(group) {
  const rule = String(group?.rule ?? "").trim();
  if (!rule) return () => false;

  // 1. Prefix rule: `Icons/*`
  if (rule.endsWith("/*") && rule.length > 2) {
    const base = rule.slice(0, -2).trim().toLowerCase();
    const withSlash = `${base}/`;
    return (item) => {
      const candidates = [item?.page, item?.library, item?.title, item?.name];
      for (const c of candidates) {
        const s = String(c ?? "").trim().toLowerCase();
        if (!s) continue;
        if (s === base || s.startsWith(withSlash)) return true;
      }
      return false;
    };
  }

  // 2. Tag rule: `#tag` or `#[[tag name]]`
  if (rule.startsWith("#")) {
    const rawTag = rule.slice(1).trim();
    const tag = (rawTag.startsWith("[[") && rawTag.endsWith("]]") ? rawTag.slice(2, -2) : rawTag).trim().toLowerCase();
    if (!tag) return () => false;
    const hashNeedle = `#${tag}`;
    const refNeedle = `[[${tag}]]`;
    return (item, ctx) => {
      if (String(item?.category ?? "").toLowerCase() === tag) return true;
      if (String(item?.library ?? "").toLowerCase() === tag) return true;
      if (Array.isArray(item?.keywords) && item.keywords.some((k) => String(k ?? "").toLowerCase() === tag)) return true;
      if (Array.isArray(item?.tags) && item.tags.some((t) => String(t ?? "").toLowerCase() === tag)) return true;
      const facts = ctx?.factsOf?.(item);
      if (facts?.tags?.has?.(tag)) return true;
      const hay = itemSearchFields(item).join(" ").toLowerCase();
      return hay.includes(hashNeedle) || hay.includes(refNeedle) || hay.split(/[^a-z0-9_-]+/).includes(tag);
    };
  }

  // 3. Attribute rule: `Attr:: value` (empty value checks attribute presence)
  const attrIdx = rule.indexOf("::");
  if (attrIdx > 0) {
    const attrName = rule.slice(0, attrIdx).trim().toLowerCase();
    const wantVal = rule.slice(attrIdx + 2).trim().toLowerCase();
    if (!attrName) return () => false;
    return (item, ctx) => {
      const facts = ctx?.factsOf?.(item);
      if (facts?.attrs) {
        const vals = facts.attrs.get?.(attrName) ?? facts.attrs[attrName];
        if (Array.isArray(vals) && vals.length) {
          if (!wantVal) return true;
          return vals.some((v) => String(v ?? "").toLowerCase().includes(wantVal));
        }
      }
      const hay = `${item?.note ?? ""} ${item?.meta ?? ""}`.toLowerCase();
      const needle = wantVal ? `${attrName}:: ${wantVal}` : `${attrName}::`;
      return hay.includes(needle);
    };
  }

  // 4. Regex rule: `/pattern/flags`
  if (rule.startsWith("/") && rule.lastIndexOf("/") > 0) {
    const last = rule.lastIndexOf("/");
    const pattern = rule.slice(1, last);
    const flags = rule.slice(last + 1).replace(/[^gimsu]/g, "");
    if (pattern.length > 0 && pattern.length <= REGEX_MAX_LEN) {
      try {
        const re = new RegExp(pattern, flags.includes("i") ? flags : `${flags}i`);
        return (item) => re.test(itemSearchFields(item).join(" "));
      } catch {
        return () => false;
      }
    }
    return () => false;
  }

  // 5. Plain substring rule (all words must appear)
  const words = rule.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return () => false;
  return (item) => {
    const hay = itemSearchFields(item).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  };
}

// Filters items by active Roam asset groups (OR across active groups; empty active set leaves items untouched).
export function filterByAssetGroups(items, activeGroupIds, groups, ctx = null) {
  const list = Array.isArray(items) ? items : [];
  if (!activeGroupIds || activeGroupIds.size === 0) return list;
  const active = (Array.isArray(groups) ? groups : []).filter((g) => activeGroupIds.has(g.id));
  if (!active.length) return list;
  const preds = active.map((g) => compileAssetGroup(g));
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    for (let j = 0; j < preds.length; j += 1) {
      if (preds[j](item, ctx)) { out.push(item); break; }
    }
  }
  return out;
}

// Proportionally scales freshly instantiated elements around their collective bounding-box center so the total width
// equals `targetWidth`. Leaves elements unchanged when `targetWidth <= 0` or current width is zero.
export function scaleElementsToWidth(elements, targetWidth) {
  const target = browseInsertWidthOf(targetWidth);
  if (!target || !Array.isArray(elements) || !elements.length) return elements;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    if (!el || el.isDeleted) continue;
    const x = Number(el.x);
    const y = Number(el.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (Array.isArray(el.points) && el.points.length) {
      for (const pt of el.points) {
        if (!Array.isArray(pt)) continue;
        const px = x + (Number(pt[0]) || 0);
        const py = y + (Number(pt[1]) || 0);
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      continue;
    }
    const w = Number(el.width) || 0;
    const h = Number(el.height) || 0;
    const x1 = Math.min(x, x + w);
    const x2 = Math.max(x, x + w);
    const y1 = Math.min(y, y + h);
    const y2 = Math.max(y, y + h);
    if (x1 < minX) minX = x1;
    if (x2 > maxX) maxX = x2;
    if (y1 < minY) minY = y1;
    if (y2 > maxY) maxY = y2;
  }
  const curW = maxX - minX;
  if (!(curW > 0) || !Number.isFinite(curW)) return elements;
  const k = target / curW;
  if (!Number.isFinite(k) || Math.abs(k - 1) < 0.005) return elements;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return elements.map((el) => {
    if (!el || el.isDeleted) return el;
    const next = {
      ...el,
      x: cx + (Number(el.x) - cx) * k,
      y: cy + (Number(el.y) - cy) * k,
      width: (Number(el.width) || 0) * k,
      height: (Number(el.height) || 0) * k,
    };
    if (Array.isArray(el.points)) {
      next.points = el.points.map((pt) => (Array.isArray(pt) ? [Number(pt[0]) * k, Number(pt[1]) * k] : pt));
    }
    if (Number.isFinite(Number(el.strokeWidth)) && Number(el.strokeWidth) > 0) {
      next.strokeWidth = Math.max(0.5, Math.round(Number(el.strokeWidth) * k * 100) / 100);
    }
    if (el.type === "text" && Number.isFinite(Number(el.fontSize))) {
      next.fontSize = Math.max(8, Math.round(Number(el.fontSize) * k));
    }
    return next;
  });
}
