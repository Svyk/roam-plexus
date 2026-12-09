// Opens one link reference ({ kind: "page" | "block" | "url", title?, uid?, url? }) the way the link clicks do:
// main window (the full-screen editor is minimised first), right sidebar, Roam Compass, or a new browser tab.
import { compassApi } from "../model/compass.js";
import { navigateToTarget } from "./links.js";

// -> "opened" | "missing" | "unsupported" | "failed".
export function openLinkRef(env, ref, { sidebar = false, compass = false, containerEl = null } = {}) {
  try {
    if (!ref) return "unsupported";
    if (ref.kind === "url") {
      if (sidebar) return "unsupported";
      env.win?.open?.(ref.url, "_blank", "noopener");
      return "opened";
    }
    if (ref.kind !== "page" && ref.kind !== "block") return "unsupported";
    if (compass) {
      const api = compassApi(env.win);
      const uid = ref.uid ?? env.host?.pageUidByTitle?.(ref.title) ?? null;
      if (api && uid) {
        api.open(uid);
        return "opened";
      }
    }
    const target = ref.kind === "page" ? { type: "page", title: ref.title } : { type: "block", uid: ref.uid };
    const root = containerEl ?? env.doc?.body;
    if (!root) return "failed";
    return navigateToTarget({ api: env.api, containerEl: root, target, sidebar }) ? "opened" : "missing";
  } catch (error) {
    console.warn("[plexus] open link failed", error);
    return "failed";
  }
}

// Pages that the link's target refers to, for the chooser. Never throws; an empty list when the query fails.
export function secondHopTitles(env, queries, cap = 10) {
  const out = [];
  const seen = new Set();
  for (const q of queries) {
    if (!q) continue;
    let rows = [];
    try { rows = env.api?.data?.q?.(q.query, ...q.args) ?? []; } catch { rows = []; }
    for (const row of Array.isArray(rows) ? rows : []) {
      const title = String(Array.isArray(row) ? row[0] : row ?? "").trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      out.push(title);
    }
  }
  return out.sort((a, b) => a.localeCompare(b)).slice(0, cap);
}
