// The link to the roam-strata extension: its strata_search tool, found through window.RoamExtensionTools. Read only.
// Nothing here runs unless Strata is installed and the person turned the Strata toggle on.
export const STRATA_KEY = "roam-strata";
export const STRATA_TOOL = "strata_search";

export function strataTool(win) {
  try {
    const tools = win?.RoamExtensionTools?.[STRATA_KEY]?.tools;
    if (!Array.isArray(tools)) return null;
    const tool = tools.find((t) => t?.name === STRATA_TOOL);
    return typeof tool?.execute === "function" ? tool : null;
  } catch { return null; }
}

export const strataAvailable = (win) => !!strataTool(win);

// Strata's answer, or { ok: false, error } when it is missing or throws.
export async function strataSearch(win, query, limit = 25) {
  const tool = strataTool(win);
  if (!tool) return { ok: false, error: "Strata is not installed." };
  try {
    const out = await tool.execute({ query: String(query ?? ""), limit });
    return out && typeof out === "object" ? out : { ok: false, error: "Strata gave no answer." };
  } catch (error) {
    return { ok: false, error: String(error?.message || error || "Strata could not search.") };
  }
}
