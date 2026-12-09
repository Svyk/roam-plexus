// Providers of selection actions: a provider is a function (ctx) returning a list of { id, label, title, run } or nothing.
// One registry is shared by the pack environment and the public API. list() never throws; a bad provider is skipped.

export function createSelectionActions({ warn = console.warn } = {}) {
  const providers = new Set();
  return {
    add(provider) {
      if (typeof provider !== "function") throw new Error("provider must be a function");
      providers.add(provider);
      return () => { providers.delete(provider); };
    },
    list(ctx) {
      const out = [];
      for (const provider of [...providers]) {
        let got;
        try { got = provider(ctx); } catch (error) { warn("[plexus] selection action provider failed", error); continue; }
        if (!Array.isArray(got)) continue;
        for (const action of got) {
          if (action && typeof action.id === "string" && typeof action.label === "string" && typeof action.run === "function") out.push(action);
        }
      }
      return out;
    },
    clear() { providers.clear(); },
    size: () => providers.size,
  };
}

export const defaultSelectionActions = createSelectionActions();
