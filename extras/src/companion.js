// The object Plexus finds at window.PlexusExtras. The renderer starts on the first formula, not at load; if it cannot
// start, the feature is marked failed, one notice shows for the session, and the next enable(...) tries again.
const fail = (code, message) => ({ code, message: String(message ?? code) });

export function createCompanion({ versions, gate, loadRenderer, notice = () => {} } = {}) {
  let renderer = null;
  let failed = false;
  let pending = null;
  let noticed = false;

  const start = () => {
    if (renderer) return Promise.resolve(renderer);
    if (failed) return Promise.reject(fail("RENDERER_FAILED", "The LaTeX renderer could not start"));
    pending ??= (async () => {
      try {
        const mod = await loadRenderer();
        renderer = mod.createTexRenderer();
        return renderer;
      } catch (error) {
        failed = true;
        console.warn("[plexus extras] the LaTeX renderer could not start", error);
        if (!noticed) {
          noticed = true;
          try { notice("Plexus Extras could not start LaTeX. Turn LaTeX formulas on again in its settings to retry."); } catch { /* no notice */ }
        }
        throw fail("RENDERER_FAILED", "The LaTeX renderer could not start");
      } finally {
        pending = null;
      }
    })();
    return pending;
  };

  const tex = Object.freeze({
    isActive: () => gate.isActive(),
    mode: () => gate.mode(),
    label: () => (failed ? "Could not start" : gate.label()),
    failed: () => failed,
    enable(kind, minutes) {
      failed = false;
      return gate.enable(kind, minutes);
    },
    disable: () => gate.disable(),
    // The settings panel's choice; any choice but Off also clears a failed start so the next formula retries.
    setMode(mode) {
      if (mode !== "off") failed = false;
      return gate.setMode(mode);
    },
  });

  async function tex2svg(source, options = {}) {
    if (!gate.isActive()) throw fail("FEATURE_OFF", "LaTeX formulas are off in Plexus Extras");
    const r = await start();
    try {
      return r.render(source, options ?? {});
    } catch (error) {
      throw fail(error?.code === "TEX_ERROR" ? "TEX_ERROR" : "RENDER_FAILED", error?.message ?? error);
    }
  }

  return Object.freeze({
    versions: Object.freeze({ ...versions }),
    features: Object.freeze({ tex }),
    tex2svg,
  });
}
