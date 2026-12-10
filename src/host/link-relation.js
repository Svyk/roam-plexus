// Compass relation for a link form: a select of relation names (only while Roam Compass is loaded) and the write that
// stores the chosen one the way the "Typed relation" command does: a `name::` attribute on the drawing's page with a
// `((uid))` child for the target page. Writes the graph only when a relation was picked.
import { compassApi } from "../model/compass.js";
import { attributeChild, relationNames, relationStringsFor } from "../model/compass-tools.js";
import { relationPlan } from "../relations.js";
import { lockName, withLock } from "./locks.js";

// Select field for a link form, or null when Compass is off or has no relation names.
export function relationField(env, key = "relation") {
  if (env.settings?.().compass === false) return null;
  const compass = compassApi(env.win);
  if (!compass) return null;
  let ontology = null;
  try { ontology = compass.ontology(); } catch { ontology = null; }
  const names = relationNames(ontology);
  if (!names.length) return null;
  return { key, label: "Relation to the drawing's page", type: "select", value: "", options: [{ value: "", label: "None" }, ...names.map((n) => ({ value: n.id, label: n.label }))] };
}

async function writeRelation(host, sourceUid, destUid, name) {
  if (typeof host?.createBlock !== "function" || typeof host?.pullBlock !== "function") return "unavailable";
  try {
    const held = await withLock(lockName(host.graphName?.(), sourceUid), async () => {
      let block = null;
      try { block = host.pullBlock(sourceUid); } catch { block = null; }
      const existing = attributeChild(block, name);
      let strings = relationStringsFor(block, name);
      if (existing) {
        let full = null;
        try { full = host.pullBlock(existing.uid); } catch { full = null; }
        strings = [...strings, ...(Array.isArray(full?.children) ? full.children : []).map((c) => c?.string)];
      }
      const plan = relationPlan({ sourceUid, destUid, label: name, strings });
      if (!plan) return "exists";
      const attrUid = existing?.uid || await host.createBlock({ parentUid: plan.parentUid, order: "last", string: plan.attribute });
      try {
        await host.createBlock({ parentUid: attrUid, order: "last", string: plan.child });
        return "written";
      } catch (error) {
        if (!existing) { try { await host.deleteBlock?.(attrUid); } catch (cleanup) { console.warn("[plexus] relation cleanup failed", cleanup); } }
        throw error;
      }
    });
    if (!held?.acquired) return "failed";
    return held.value === "exists" || held.value === "written" ? held.value : "failed";
  } catch (error) {
    console.warn("[plexus] link relation failed", error);
    return "failed";
  }
}

// Store `name` between the page that holds the drawing and the page titled `title`. Returns a short message for a toast, or "".
export async function storeRelation(env, drawingUid, title, name) {
  const relation = String(name ?? "").trim();
  if (!relation) return "";
  let source = null;
  try { source = env.host?.blockInfo?.(drawingUid)?.pageUid ?? null; } catch { source = null; }
  const dest = env.host?.pageUidByTitle?.(title) ?? null;
  if (!source || !dest) return "Relation not saved: page not found";
  const status = await writeRelation(env.host, source, dest, relation);
  if (status === "written") return `Relation saved: ${relation}`;
  if (status === "exists") return "Already related";
  return "Could not save the relation";
}
