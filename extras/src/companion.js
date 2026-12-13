// The object Plexus finds at window.PlexusExtras. Each renderer starts on its first use, not at load; if it cannot
// start, that feature is marked failed, one notice shows for the session, and the next enable(...) tries again.
const fail = (code, message) => ({ code, message: String(message ?? code) });

// A gate that is never on: for callers that give no gate for a feature.
const OFF_GATE = Object.freeze({
  isActive: () => false, mode: () => "off", label: () => "Off", enable: () => false, disable: () => {}, setMode: () => false,
});

// One feature: its gate, its lazily started renderer, and the failed flag with its single notice.
function createFeature({ gate, load, make, name, retryHint, notice }) {
  let renderer = null;
  let failed = false;
  let pending = null;
  let noticed = false;

  const start = () => {
    if (renderer) return Promise.resolve(renderer);
    if (failed) return Promise.reject(fail("RENDERER_FAILED", `The ${name} renderer could not start`));
    pending ??= (async () => {
      try {
        if (typeof load !== "function") throw new Error(`No ${name} renderer in this build`);
        renderer = make(await load());
        return renderer;
      } catch (error) {
        failed = true;
        console.warn(`[plexus extras] the ${name} renderer could not start`, error);
        if (!noticed) {
          noticed = true;
          try { notice(`Plexus Extras could not start ${name}. ${retryHint}`); } catch { /* no notice */ }
        }
        throw fail("RENDERER_FAILED", `The ${name} renderer could not start`);
      } finally {
        pending = null;
      }
    })();
    return pending;
  };

  const api = Object.freeze({
    isActive: () => gate.isActive(),
    mode: () => gate.mode(),
    label: () => (failed ? "Could not start" : gate.label()),
    failed: () => failed,
    enable(kind, minutes) {
      failed = false;
      return gate.enable(kind, minutes);
    },
    disable: () => gate.disable(),
    // The settings panel's choice; any choice but Off also clears a failed start so the next use retries.
    setMode(mode) {
      if (mode !== "off") failed = false;
      return gate.setMode(mode);
    },
  });
  return { api, start, active: () => gate.isActive() };
}

export function createCompanion({
  versions, gate, loadRenderer, pdfGate = null, loadPdfRenderer = null, notice = () => {}, preamble = null,
} = {}) {
  const tex = createFeature({
    gate, load: loadRenderer, make: (mod) => mod.createTexRenderer(), name: "LaTeX",
    retryHint: "Turn LaTeX formulas on again in its settings to retry.", notice,
  });
  const pdf = createFeature({
    gate: pdfGate ?? OFF_GATE, load: loadPdfRenderer, make: (mod) => mod.createPdfRenderer(), name: "PDF pages",
    retryHint: "Turn PDF pages on again in its settings to retry.", notice,
  });

  // options.preamble: a string to use, false for none, or left out for the Plexus/LaTeX preamble page.
  async function tex2svg(source, options = {}) {
    if (!tex.active()) throw fail("FEATURE_OFF", "LaTeX formulas are off in Plexus Extras");
    const r = await tex.start();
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

  const PDF_CODES = new Set(["PDF_BAD_RANGE", "PDF_BAD_INPUT", "PDF_TOO_LARGE", "PDF_OPEN_FAILED"]);
  const pdfCall = async (method, bytes, options) => {
    if (!pdf.active()) throw fail("FEATURE_OFF", "PDF pages are off in Plexus Extras");
    const r = await pdf.start();
    try {
      return await r[method](bytes, options);
    } catch (error) {
      throw fail(PDF_CODES.has(error?.code) ? error.code : "RENDER_FAILED", error?.message ?? error);
    }
  };
  // { numPages, pages: [{ page, width, height }] } in PDF points.
  const inspectPdf = (bytes, options) => pdfCall("inspect", bytes, options);
  // { numPages, rendered: [{ page, width, height, pixelWidth, pixelHeight, dataURL, mimeType }] }.
  const renderPdfPages = (bytes, options = {}) => pdfCall("renderPages", bytes, { ...(options ?? {}) });

  // The preamble as Plexus shows it: { on, lines, uid, page }. Reads the page only; ensure() is the one write.
  const preambleApi = Object.freeze({
    info: () => {
      try { return preamble?.info() ?? { on: false, lines: 0, uid: null, page: null }; } catch { return { on: false, lines: 0, uid: null, page: null }; }
    },
    ensure: () => (preamble ? preamble.ensurePage() : Promise.reject(fail("NO_ROAM", "Roam is not available here"))),
  });

  return Object.freeze({
    versions: Object.freeze({ ...versions }),
    features: Object.freeze({ tex: tex.api, pdf: pdf.api }),
    preamble: preambleApi,
    tex2svg,
    inspectPdf,
    renderPdfPages,
  });
}
