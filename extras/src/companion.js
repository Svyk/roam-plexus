// The object Plexus finds at window.PlexusExtras. The renderer starts on the first formula, not at load; if it cannot
// start, the feature is marked failed, one notice shows for the session, and the next enable(...) tries again.
const fail = (code, message) => ({ code, message: String(message ?? code) });

export function createCompanion({ versions, gate, loadRenderer, notice = () => {}, preamble = null } = {}) {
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

  // options.preamble: a string to use, false for none, or left out for the Plexus/LaTeX preamble page.
  async function tex2svg(source, options = {}) {
    if (!gate.isActive()) throw fail("FEATURE_OFF", "LaTeX formulas are off in Plexus Extras");
    const r = await start();
    const o = { ...(options ?? {}) };
    if (o.preamble === false || o.preamble === null) o.preamble = "";
    else if (typeof o.preamble !== "string") {
      try { o.preamble = preamble?.text() ?? ""; } catch (error) { console.warn("[plexus extras] preamble read failed", error); o.preamble = ""; }
    }
    try {
      return r.render(source, o);
    } catch (error) {
      const known = error?.code === "TEX_ERROR" || error?.code === "PREAMBLE_ERROR";
      throw fail(known ? error.code : "RENDER_FAILED", error?.message ?? error);
    }
  }

  // The preamble as Plexus shows it: { on, lines, uid, page }. Reads the page only; ensure() is the one write.
  const preambleApi = Object.freeze({
    info: () => {
      try { return preamble?.info() ?? { on: false, lines: 0, uid: null, page: null }; } catch { return { on: false, lines: 0, uid: null, page: null }; }
    },
    ensure: () => (preamble ? preamble.ensurePage() : Promise.reject(fail("NO_ROAM", "Roam is not available here"))),
  });

  return Object.freeze({
    versions: Object.freeze({ ...versions }),
    features: Object.freeze({ tex }),
    preamble: preambleApi,
    tex2svg,
  });
}
