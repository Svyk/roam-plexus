// The LaTeX preamble: the text of every block on the Roam page "Plexus/LaTeX preamble", joined with newlines. Extras only
// reads it (a pull, then a pull watch that drops the cache when the page changes); the one write is the "Edit LaTeX
// preamble" command creating the page with an empty code block.
export const PREAMBLE_PAGE = "Plexus/LaTeX preamble";
const PATTERN = "[:block/uid :block/string :block/order {:block/children ...}]";
const FENCE = /^```([^\n`]*)\n?([\s\S]*?)\n?```\s*$/;
const CACHE_MS = 10000;

// The code inside a Roam code block ("```javascript\ncode\n```"); any other text comes back as it is.
export function stripFences(text) {
  const s = String(text ?? "");
  const m = FENCE.exec(s.trim());
  if (!m) return s;
  // "```x\in\R```" on one line has no language: the whole inside is code.
  if (!/\n/.test(s.trim()) ) return `${m[1]}${m[2]}`.trim();
  return m[2];
}

// Every block under the page, depth first in :block/order, joined with newlines. Blank blocks are skipped.
export function pageText(page) {
  const out = [];
  const walk = (node) => {
    const kids = [...(node?.[":block/children"] ?? node?.children ?? [])];
    kids.sort((a, b) => Number(a?.[":block/order"] ?? a?.order ?? 0) - Number(b?.[":block/order"] ?? b?.order ?? 0));
    for (const kid of kids) {
      const text = stripFences(kid?.[":block/string"] ?? kid?.string ?? "");
      if (text.trim()) out.push(text);
      walk(kid);
    }
  };
  walk(page);
  return out.join("\n");
}

export const lineCount = (text) => String(text ?? "").split("\n").filter((line) => line.trim()).length;

// roam: window.roamAlphaAPI (or a fake). Reads only, except ensurePage().
export function createPreamble({ roam, now = () => Date.now(), ttl = CACHE_MS } = {}) {
  let cache = null;
  let watch = null;

  const ident = [":node/title", PREAMBLE_PAGE];
  const pull = () => {
    try { return roam?.data?.pull?.(PATTERN, ident) ?? null; } catch { return null; }
  };
  const invalidate = () => { cache = null; };
  const unwatch = () => {
    const w = watch;
    watch = null;
    if (!w) return;
    try { roam?.data?.removePullWatch?.(w.pattern, w.ident, w.handler); } catch (error) { console.warn("[plexus extras] preamble unwatch failed", error); }
  };
  const startWatch = () => {
    if (watch || typeof roam?.data?.addPullWatch !== "function") return;
    const handler = () => invalidate();
    const w = { pattern: PATTERN, ident: `[:node/title "${PREAMBLE_PAGE}"]`, handler };
    try { roam.data.addPullWatch(w.pattern, w.ident, handler); watch = w; } catch (error) { console.warn("[plexus extras] preamble watch failed", error); }
  };

  // { text, uid }: text is "" for a missing or empty page.
  const read = () => {
    const t = now();
    if (cache && t - cache.at < ttl) return cache.value;
    const page = pull();
    const value = { text: page ? pageText(page) : "", uid: page?.[":block/uid"] ?? null };
    if (page) startWatch();
    cache = { at: t, value };
    return value;
  };

  return {
    text: () => read().text,
    info() {
      const { text, uid } = read();
      return { on: !!text.trim(), lines: lineCount(text), uid, page: PREAMBLE_PAGE };
    },
    invalidate,
    stop() { unwatch(); invalidate(); },
    // The page uid; creates the page with one empty code block when it does not exist. The only graph write.
    async ensurePage() {
      const existing = pull()?.[":block/uid"];
      if (existing) return existing;
      const data = roam?.data;
      if (typeof data?.page?.create !== "function" || typeof data?.block?.create !== "function") throw new Error("Roam cannot create the page here");
      const uid = roam.util?.generateUID?.() ?? `plexus${Math.random().toString(36).slice(2, 11)}`;
      await data.page.create({ page: { title: PREAMBLE_PAGE, uid } });
      await data.block.create({ location: { "parent-uid": uid, order: 0 }, block: { uid: roam.util?.generateUID?.() ?? `plexus${Math.random().toString(36).slice(2, 11)}`, string: "```plain text\n\n```" } });
      invalidate();
      return pull()?.[":block/uid"] ?? uid;
    },
  };
}
