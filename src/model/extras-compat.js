// Version handshake with the Plexus Extras companion (window.PlexusExtras). Plexus calls it only on an explicit command
// and refuses one it cannot use: too old, a different API, or a renderer that failed to start.
export const MIN_EXTRAS = Object.freeze({ api: 1, extras: "0.1.0" });
export const EXTRAS_URL = "https://svyk.github.io/roam-plexus/extras/";
export const DEPENDENCY_HINT = `Install Plexus Extras from ${EXTRAS_URL}`;

// -1, 0 or 1 for two dotted versions ("0.10.0" > "0.9.3"). A missing or odd part counts as 0.
export function compareVersions(a, b) {
  const parts = (v) => String(v ?? "").split(/[.+-]/).slice(0, 3).map((p) => (/^\d+$/.test(p) ? Number(p) : 0));
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const versionsOf = (extras) => {
  const v = extras?.versions;
  if (!v || typeof v !== "object") return null;
  return { api: v.api ?? null, extras: v.extras == null ? null : String(v.extras), tex: v.tex == null ? null : String(v.tex) };
};

// { ok, reason: "missing" | "api" | "old" | "failed" | null, found, needed }. globalObj is the window (or anything holding
// PlexusExtras). Never throws.
export function checkExtras(globalObj, { feature = "tex" } = {}) {
  let extras = null;
  try { extras = globalObj?.PlexusExtras ?? null; } catch { extras = null; }
  const needed = { ...MIN_EXTRAS };
  const found = versionsOf(extras);
  const out = (reason) => ({ ok: !reason, reason, found, needed });
  if (!extras || typeof extras !== "object" || !found) return out("missing");
  if (found.api !== MIN_EXTRAS.api) return out("api");
  if (!found.extras || compareVersions(found.extras, MIN_EXTRAS.extras) < 0) return out("old");
  const f = extras.features?.[feature];
  if (!f || typeof f.isActive !== "function" || typeof extras.tex2svg !== "function") return out("api");
  let failed = false;
  try { failed = typeof f.failed === "function" && f.failed() === true; } catch { failed = true; }
  return out(failed ? "failed" : null);
}

// Plain words for the dialog and the command hint.
export function extrasProblem(check) {
  switch (check?.reason) {
    case "missing": return "Plexus Extras is not installed.";
    case "old": return `Plexus Extras ${check.found?.extras ?? "?"} is too old; ${check.needed?.extras ?? MIN_EXTRAS.extras} or newer is needed.`;
    case "api": return "This Plexus Extras does not match this Plexus. Update both.";
    case "failed": return "Plexus Extras could not start LaTeX. Pick a LaTeX setting in Plexus Extras again to retry.";
    default: return "";
  }
}

// The gate as Plexus sees it: active, the stored mode (off, ask, minutes, always) and the label.
export function texGate(globalObj) {
  const f = globalObj?.PlexusExtras?.features?.tex;
  const read = (fn, fallback) => {
    try { return typeof fn === "function" ? fn() : fallback; } catch { return fallback; }
  };
  return {
    active: read(f?.isActive, false) === true,
    mode: String(read(f?.mode, "ask") ?? "ask"),
    label: String(read(f?.label, "") ?? ""),
  };
}

// The LaTeX preamble page as Extras reports it: { on, lines, uid }, or null when this Extras has no preamble support.
export function preambleInfo(globalObj) {
  const p = globalObj?.PlexusExtras?.preamble;
  if (!p || typeof p.info !== "function") return null;
  try {
    const i = p.info() ?? {};
    return { on: i.on === true, lines: Math.max(0, Math.floor(Number(i.lines) || 0)), uid: typeof i.uid === "string" ? i.uid : null };
  } catch { return null; }
}

// "Preamble: on (3 lines)" / "Preamble: off".
export function preambleLabel(info) {
  if (!info) return "";
  if (!info.on) return "Preamble: off";
  return `Preamble: on (${info.lines} ${info.lines === 1 ? "line" : "lines"})`;
}
