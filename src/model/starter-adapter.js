// Adapter for the built-in starter library module (unit C may add starterLibraryIndex alongside starterLibraryItems).
// Uses starterLibraryIndex() when it exists and builds no elements until items() is called; otherwise derives
// the index lazily from starterLibraryItems(). Normalises category ?? null and keywords ?? [].
export function adaptStarterModule(mod) {
  const id = mod?.STARTER_LIBRARY_ID;
  const name = mod?.STARTER_LIBRARY_NAME;
  let cachedItems = null;
  let cachedIndex = null;

  const items = () => {
    if (!cachedItems) {
      const raw = typeof mod?.starterLibraryItems === "function" ? mod.starterLibraryItems() : [];
      cachedItems = (Array.isArray(raw) ? raw : []).map((it) => ({
        ...it,
        category: it?.category ?? null,
        keywords: Array.isArray(it?.keywords) ? it.keywords : [],
      }));
    }
    return cachedItems;
  };

  const index = () => {
    if (!cachedIndex) {
      const source = typeof mod?.starterLibraryIndex === "function" ? mod.starterLibraryIndex() : items();
      cachedIndex = (Array.isArray(source) ? source : []).map((it) => ({
        id: it.id,
        name: it.name,
        category: it?.category ?? null,
        keywords: Array.isArray(it?.keywords) ? it.keywords : [],
      }));
    }
    return cachedIndex;
  };

  return { id, name, index, items };
}
