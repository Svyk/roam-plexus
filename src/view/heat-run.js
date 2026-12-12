// "Colour regions by…": asks what to colour by, reads Roam (read only), and hands the layer a fill per region plus a legend.
import { REGION_LAYER_CAP } from "./regions-layer.js";
import { openFormPrompt } from "./form-prompt.js";
import { computeHeat, createHeatReader } from "../model/heat.js";

const NAMES_SHOWN = 5;

export function createHeatRunner({ doc, api, host, getLayer, getDrawingUid, getZ = () => 1000, toaster, openForm = openFormPrompt, clock = () => (globalThis.performance?.now?.() ?? Date.now()) }) {
  // Last choice per drawing, memory only.
  const choices = new Map();
  let active = null;
  let onKey = null;

  const warn = (what, error) => console.warn(`[plexus] colour regions ${what} failed`, error);
  const readerOf = () => createHeatReader({ pull: (pattern, lookup) => api.data.pull(pattern, lookup), q: (query, ...args) => api.data.q(query, ...args) });
  const entriesOf = (uid) => {
    let list = [];
    try { list = host.regionsOf(uid) ?? []; } catch (error) { warn("regions", error); }
    return list.slice(0, REGION_LAYER_CAP);
  };

  function silence() {
    if (!onKey) return;
    const fn = onKey;
    onKey = null;
    try { doc.removeEventListener("keydown", fn); } catch (error) { warn("key", error); }
  }

  function stop({ quiet = false } = {}) {
    silence();
    const was = active;
    active = null;
    if (!was) return false;
    try { was.layer.setHeat(null); } catch (error) { warn("clear", error); }
    if (!quiet) toaster?.show("Regions back to normal");
    return true;
  }

  // Read and paint. Errors per region are grey, a failed read of everything leaves the layer unchanged.
  function paint(layer, uid, choice) {
    const entries = entriesOf(uid);
    const result = computeHeat(entries, choice, readerOf());
    layer.setHeat(result.map, {
      title: result.title,
      rows: result.legend.rows,
      onClose: () => stop(),
      onRefresh: () => {
        if (active?.layer !== layer) return;
        try { paint(layer, uid, choice); } catch (error) { warn("refresh", error); }
      },
    });
    return result;
  }

  function listen() {
    if (onKey) return;
    const fn = (e) => { if (e?.key === "Escape") stop(); };
    try { doc.addEventListener("keydown", fn); onKey = fn; } catch (error) { warn("key", error); }
  }

  const ask = (fields) => new Promise((resolve) => {
    let result = null;
    try {
      const handle = openForm({
        doc, zIndex: getZ() + 3, title: "Colour regions by", fields, submitLabel: "Colour",
        onSubmit: (values) => {
          const by = values.by === "refs" ? "refs" : "attr";
          const name = String(values.name ?? "").trim();
          if (by === "attr" && !name) throw new Error("Enter an attribute name");
          const raw = String(values.days ?? "").trim();
          let days = null;
          if (by === "refs" && raw !== "") {
            days = Number(raw);
            if (!Number.isFinite(days) || days <= 0) throw new Error("Days needs a number above 0");
          }
          result = { by, name, days };
        },
        onClose: () => resolve(result),
      });
      if (!handle) resolve(null);
    } catch (error) { warn("form", error); resolve(null); }
  });

  async function run() {
    const layer = getLayer();
    const uid = getDrawingUid();
    if (!layer || !uid || typeof layer.setHeat !== "function") return void toaster?.show("Open a drawing first", { kind: "error" });
    if (active && active.layer !== layer) stop({ quiet: true });
    if (active && stop()) return;
    const entries = entriesOf(uid);
    if (!entries.length) return void toaster?.show("No regions to colour");
    let names = [];
    try { names = createHeatReader({ pull: (p, l) => api.data.pull(p, l), q: (query, ...args) => api.data.q(query, ...args) }).attrNames(entries); } catch (error) { warn("names", error); }
    const last = choices.get(uid) ?? { by: "attr", name: "", days: null };
    const found = names.slice(0, NAMES_SHOWN).join(", ");
    const choice = await ask([
      { key: "by", label: "Colour by", type: "radio", value: last.by, options: [{ value: "attr", label: "Attribute" }, { value: "refs", label: "References" }] },
      { key: "name", label: found ? `Attribute name (found: ${found})` : "Attribute name", value: last.name || names[0] || "", placeholder: "Status" },
      { key: "days", label: "Days (references only, blank for all time)", value: last.days ?? "", placeholder: "30" },
    ]);
    if (!choice) return;
    choices.set(uid, choice);
    if (layer.visible?.() === false) layer.show();
    const started = clock();
    try {
      paint(layer, uid, choice);
    } catch (error) {
      warn("read", error);
      return void toaster?.show("Could not colour regions", { kind: "error" });
    }
    active = { layer, uid };
    listen();
    const ms = clock() - started;
    if (ms > 500) warn(`slow read ${Math.round(ms)} ms`, null);
  }

  return { run, stop: () => { if (!stop()) toaster?.show("Regions are not coloured"); }, dispose: () => stop({ quiet: true }), isActive: () => !!active };
}
