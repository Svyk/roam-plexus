import { PACKS } from "./index.js";

function cleanWhen(when) {
  if (when === "any") return "any";
  if (!when || typeof when !== "object" || Array.isArray(when)) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(when)) {
    if (key === "types") {
      if (!Array.isArray(value) || !value.every((t) => typeof t === "string")) return undefined;
      out.types = [...value];
    } else if (key === "min" || key === "max") {
      if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
      out[key] = value;
    } else if (key === "match") {
      if (typeof value === "function") out.match = value;
    }
  }
  return out;
}

function cleanText(value, max) {
  if (typeof value !== "string") return undefined;
  return value.trim().slice(0, max).trim() || undefined;
}

function cleanHint(hint) {
  if (typeof hint !== "string") return undefined;
  return hint.trim().slice(0, 60).trim() || undefined;
}

// Flat command rows from every pack. A broken pack or row is skipped with a warning; a run that throws never escapes.
export function packCommands(env, { warn = console.warn, taken = [], packs = PACKS } = {}) {
  const labels = new Set([...taken].map((l) => String(l).toLowerCase()));
  const ids = new Set();
  const out = [];
  for (const pack of packs) {
    let rows;
    try { rows = pack.commands(env); } catch (error) { warn("[plexus] pack", pack.id, "skipped", error); continue; }
    if (!Array.isArray(rows)) { warn("[plexus] pack", pack.id, "skipped: commands() did not return a list"); continue; }
    for (const row of rows) {
      const id = `pack.${pack.id}.${row?.id}`;
      if (!row || !row.id || typeof row.label !== "string" || !row.label.trim() || typeof row.run !== "function") {
        warn("[plexus] pack row dropped", id, "needs an id, a label and a run function");
        continue;
      }
      const key = row.label.toLowerCase();
      if (ids.has(id)) { warn("[plexus] pack row dropped", id, "duplicate id"); continue; }
      if (labels.has(key)) { warn("[plexus] pack row dropped", id, "duplicate label", row.label); continue; }
      ids.add(id);
      labels.add(key);
      const run = (ctx) => {
        try {
          const result = row.run(ctx);
          if (result && typeof result.then === "function") return result.then((v) => v, (error) => { warn("[plexus]", id, "failed", error); });
          return result;
        } catch (error) { warn("[plexus]", id, "failed", error); return undefined; }
      };
      const entry = { id, label: row.label, group: pack.group, keywords: row.keywords ?? [], pack: pack.id, run };
      const when = cleanWhen(row.when);
      const hint = cleanHint(row.hint);
      if (when !== undefined) entry.when = when;
      if (hint !== undefined) entry.hint = hint;
      const short = cleanText(row.short, 14);
      const icon = cleanText(row.icon, 32);
      const hotkey = cleanText(row.hotkey, 24);
      if (short !== undefined) entry.short = short;
      if (icon !== undefined) entry.icon = icon;
      if (hotkey !== undefined) entry.hotkey = hotkey;
      if (row.interactive === true) entry.interactive = true;
      out.push(entry);
    }
  }
  return out;
}

// Calls each pack's optional setup(env) once. Returns one cleanup that runs what the setups returned, last first.
export function packSetups(env, { warn = console.warn, packs = PACKS } = {}) {
  const cleanups = [];
  for (const pack of packs) {
    if (typeof pack.setup !== "function") continue;
    try {
      const cleanup = pack.setup(env);
      if (typeof cleanup === "function") cleanups.push(cleanup);
    } catch (error) { warn("[plexus] pack", pack.id, "setup failed", error); }
  }
  return () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      try { cleanup(); } catch (error) { warn("[plexus] pack cleanup failed", error); }
    }
  };
}
