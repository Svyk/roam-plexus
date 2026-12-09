// Compass pack: work with the open drawing through the sibling extension Roam Compass (window.RoamCompass).
// Every command checks Compass first. Neighbour and page drops go through RoamPlexus.dropSubgraph (already guarded);
// the trail is built here because dropSubgraph only draws arrows out of one centre. "Typed relation" is the one
// command that writes the graph, and only after the user picked the relation name.
import { replaceById } from "../model/elements.js";
import { compassApi, compassTarget } from "../model/compass.js";
import { relationPlan } from "../relations.js";
import { lockName, withLock } from "../host/locks.js";
import {
  FILTERS, NEIGHBOUR_CAP, TRAIL_CAP, arrowLabelChange, attributeChild, chainElements, firstRef, relationEnds, relationNames,
  relationStringsFor, singleNodePayload, subgraphPayload, trailEntries, uidOfRef,
} from "../model/compass-tools.js";

export const id = "compass";
export const group = "Compass";

const lastValues = new Map();

export function commands(env) {
  const api = () => {
    const off = env.settings?.().compass === false;
    const found = off ? null : compassApi(env.doc?.defaultView);
    if (!found) env.toast("Roam Compass is not available");
    return found;
  };
  const pageUid = (title) => env.host?.pageUidByTitle?.(title) ?? null;

  // { uid } for the selected card, else for the drawing itself. null after a toast.
  const target = (editor) => {
    const sel = env.selected(editor.app, { groups: true });
    const hit = firstRef(sel, env.live(editor.app));
    if (hit) {
      const uid = uidOfRef(hit.ref, pageUid);
      if (!uid) { env.toast("Could not find that page"); return null; }
      return { uid, anchored: true };
    }
    let page = null;
    try { page = env.host?.blockInfo?.(editor.drawingUid)?.pageUid ?? null; } catch { page = null; }
    const uid = compassTarget({ drawingUid: editor.drawingUid, pageUid: page });
    if (!uid) { env.toast("Select a card first"); return null; }
    return { uid, anchored: false };
  };

  const drop = async (payload) => {
    const plexus = env.plexus?.();
    if (typeof plexus?.dropSubgraph !== "function") { env.toast("Roam Plexus API is not available"); return false; }
    try {
      await plexus.dropSubgraph(payload);
      return true;
    } catch (error) {
      const message = String(error?.message || error);
      env.toast(/not open/i.test(message) ? "Open a drawing first" : "Could not add to the drawing", { kind: "error" });
      return false;
    }
  };

  const addNeighbours = async (filter) => {
    const compass = api();
    if (!compass) return;
    const editor = env.need();
    if (!editor) return;
    const at = target(editor);
    if (!at) return;
    let hood = null;
    try { hood = compass.neighborhood(at.uid); } catch { hood = null; }
    if (!hood || hood.missing) return env.toast("Compass has nothing for that page");
    const { payload, added, left } = subgraphPayload(hood, filter, NEIGHBOUR_CAP);
    if (!added) return env.toast("No neighbours to add");
    if (!(await drop(payload))) return;
    env.toast(left > 0 ? `Added ${added} neighbours, left out ${left}` : `Added ${added} neighbour${added === 1 ? "" : "s"}`);
  };

  const showSelection = () => {
    const compass = api();
    if (!compass) return;
    const editor = env.need();
    if (!editor) return;
    const at = target(editor);
    if (!at) return;
    try { compass.open(at.uid, { sidecar: true }); } catch { env.toast("Could not open Compass", { kind: "error" }); }
  };

  const writeRelation = async (sourceUid, destUid, name) => {
    const host = env.host;
    if (typeof host?.createBlock !== "function" || typeof host?.pullBlock !== "function") return { status: "unavailable" };
    let block = null;
    try { block = host.pullBlock(sourceUid); } catch { block = null; }
    const plan = relationPlan({ sourceUid, destUid, label: name, strings: relationStringsFor(block, name) });
    if (!plan) return { status: "exists" };
    try {
      const held = await withLock(lockName(host.graphName?.(), sourceUid), async () => {
        const existing = attributeChild(block, name);
        const attrUid = existing?.uid || await host.createBlock({ parentUid: plan.parentUid, order: "last", string: plan.attribute });
        try {
          const childUid = await host.createBlock({ parentUid: attrUid, order: "last", string: plan.child });
          return { attrUid, childUid, madeAttr: !existing };
        } catch (error) {
          if (!existing) { try { await host.deleteBlock?.(attrUid); } catch (cleanup) { console.warn("[plexus] relation cleanup failed", cleanup); } }
          throw error;
        }
      });
      if (!held?.acquired || !held.value) return { status: "failed" };
      return { status: "written", ...held.value };
    } catch (error) {
      console.warn("[plexus] typed relation failed", error);
      return { status: "failed" };
    }
  };

  const typedRelation = async () => {
    const compass = api();
    if (!compass) return;
    const editor = env.need();
    if (!editor) return;
    const ends = relationEnds(env.selected(editor.app, { groups: false }), env.all(editor.app));
    if (!ends) return env.toast("Select two cards, or an arrow between them");
    const sourceUid = uidOfRef(ends.from.ref, pageUid);
    const destUid = uidOfRef(ends.to.ref, pageUid);
    if (!sourceUid || !destUid || sourceUid === destUid) return env.toast("Could not find both pages");
    let ontology = null;
    try { ontology = compass.ontology(); } catch { ontology = null; }
    const items = relationNames(ontology);
    if (!items.length) return env.toast("Compass has no relation names");
    const chosen = await env.pick({ title: "Typed relation", items });
    if (!chosen) return;
    const name = chosen.id;
    const result = await writeRelation(sourceUid, destUid, name);
    if (result.status === "unavailable") {
      env.toast("Typed relation is unavailable");
    } else if (result.status === "failed") {
      env.toast("Could not write the relation", { kind: "error" });
      return;
    } else if (result.status === "exists") {
      env.toast("Already linked");
    } else {
      env.toast(`Linked: ${name}`, {
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              try { await env.host.deleteBlock(result.childUid); } catch (error) { console.warn("[plexus] undo relation failed", error); }
              if (result.madeAttr) { try { await env.host.deleteBlock(result.attrUid); } catch (error) { console.warn("[plexus] undo relation failed", error); } }
            })();
          },
        },
      });
    }
    const arrow = ends.arrow;
    if (!arrow) return;
    const now = env.editor();
    if (!now || now.app !== editor.app) return;
    env.apply(now, "Label arrow", (current) => {
      const change = arrowLabelChange(current, arrow, name, { measure: env.measure, newId: env.newId });
      return change ? replaceById(current, change.changed, change.added) : current;
    }, { select: [arrow.id] });
  };

  return [
    {
      id: "neighbours",
      label: "Add Compass neighbours",
      keywords: ["related", "linked pages", "map"],
      run: () => addNeighbours("all"),
    },
    {
      id: "neighboursFiltered",
      label: "Add Compass neighbours…",
      keywords: ["parents", "children", "friends", "challengers", "filter"],
      run: async () => {
        if (!api()) return;
        const chosen = await env.pick({ title: "Which neighbours", items: FILTERS.map((f) => ({ id: f.id, label: f.label })) });
        if (chosen) await addNeighbours(chosen.id);
      },
    },
    {
      id: "findPage",
      label: "Find page with Compass…",
      keywords: ["search", "page", "add"],
      run: async () => {
        const compass = api();
        if (!compass) return;
        if (!env.need()) return;
        const values = await env.form({
          title: "Find page with Compass",
          submitLabel: "Search",
          fields: [{ key: "text", label: "Page title", type: "text", value: lastValues.get("text") ?? "" }],
        });
        if (!values) return;
        const text = String(values.text ?? "").trim();
        if (!text) return;
        lastValues.set("text", text);
        let rows = [];
        try { rows = compass.search(text, 20); } catch { rows = []; }
        rows = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r.uid === "string" && typeof r.title === "string" && r.title.trim());
        if (!rows.length) return env.toast("No pages found");
        const chosen = await env.pick({ title: "Pages", items: rows.map((r) => ({ id: r.uid, label: r.title })) });
        const payload = chosen && singleNodePayload(rows.find((r) => r.uid === chosen.id));
        if (!payload) return;
        if (await drop(payload)) env.toast("Added the page");
      },
    },
    {
      id: "trail",
      label: "Compass trail to canvas",
      keywords: ["history", "visited", "breadcrumb"],
      run: () => {
        const compass = api();
        if (!compass) return;
        const editor = env.need();
        if (!editor) return;
        let trail = [];
        try { trail = compass.trail(); } catch { trail = []; }
        const entries = trailEntries(trail, TRAIL_CAP);
        if (!entries.length) return env.toast("The Compass trail is empty");
        const elements = chainElements(entries, { origin: env.center(editor.app), measure: env.measure, newId: env.newId });
        if (!elements.length) return;
        env.insert(editor, "Compass trail", elements);
        env.toast(`Added ${entries.length} page${entries.length === 1 ? "" : "s"} from the trail`);
      },
    },
    {
      id: "showSelection",
      label: "Show selection in Compass",
      keywords: ["open", "sidecar", "map"],
      run: showSelection,
    },
    {
      id: "commands",
      label: "Compass commands…",
      keywords: ["fit", "outline", "palette"],
      run: async () => {
        const compass = api();
        if (!compass) return;
        let list = [];
        try { list = compass.commands(); } catch { list = []; }
        const items = (Array.isArray(list) ? list : []).filter((c) => c && typeof c.id === "string" && c.id).map((c) => ({ id: c.id, label: String(c.title || c.id) }));
        if (!items.length) return env.toast("Compass has no commands");
        const chosen = await env.pick({ title: "Compass commands", items });
        if (!chosen) return;
        let ok = false;
        try { ok = await compass.run(chosen.id); } catch { ok = false; }
        if (!ok) env.toast("Compass could not run that");
      },
    },
    {
      id: "typedRelation",
      label: "Typed relation…",
      keywords: ["link", "attribute", "parent", "child", "friend"],
      run: typedRelation,
    },
  ];
}
