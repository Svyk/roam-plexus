// Lets a script take over a paste or a drop on the open drawing. The code that is about to handle the event calls
// vetoed(...) after its own cheap "is this ours" test and before doing any work. A handler registered with
// RoamPlexus.on("paste" | "drop", fn) that returns false stops Plexus's own handling; Excalidraw's own handling is left
// alone. A missing or broken API never blocks anything.
export function vetoed(getApi, name, detail) {
  try {
    const api = typeof getApi === "function" ? getApi() : getApi;
    if (typeof api?.hook !== "function") return false;
    return api.hook(name, detail) === false;
  } catch (error) {
    console.warn(`[plexus] ${name} hook failed`, error);
    return false;
  }
}

export const windowApi = (win) => () => win?.RoamPlexus ?? globalThis.RoamPlexus ?? null;

export function transferTypes(dt) {
  try { return Array.from(dt?.types ?? []).map(String); } catch { return []; }
}

// [{ name, type, size }] for the files of a DataTransfer; nothing is read from the files.
export function transferFiles(dt) {
  try {
    return Array.from(dt?.files ?? []).map((f) => ({ name: String(f?.name ?? ""), type: String(f?.type ?? ""), size: Number(f?.size) || 0 }));
  } catch { return []; }
}

export function transferText(dt) {
  try { return String(dt?.getData?.("text/plain") || dt?.getData?.("text/uri-list") || ""); } catch { return ""; }
}
