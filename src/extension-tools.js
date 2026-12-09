import { parseRegion } from "./model/region.js";
import { createAgentTools } from "./agent-tools.js";

export const EXTENSION_TOOLS_KEY = "roam-plexus";

function clampLimit(raw, fallback = 50, max = 200) {
  if (!Number.isInteger(raw)) return fallback;
  return Math.max(1, Math.min(max, raw));
}

export function createPlexusExtensionTools({ host, publicApi, api, scenes, guard, native, version = "0.34.0" } = {}) {
  const agentTools = createAgentTools({ host, publicApi, api, scenes, guard, native });
  return {
    name: "Plexus",
    version,
    description: "Read and change Plexus Excalidraw drawings in Roam: list drawings, read scenes, revision-checked edits, the selection, commands, image export, and drawing regions.",
    group: "Visual",
    guide: "Plexus works on native {{[[excalidraw]]}} drawings (not Plexus Diagram). px_list_drawings finds them; px_read_scene returns compact elements and a revision (default the open drawing; a closed one is read from its saved scene). To change one, open it full-screen, read it, then px_apply with that expectedRevision and a new requestId; stale means read again. Ops: add {type,x,y,label?}, update {id,set}, delete {id}, move {id,dx,dy}, select {ids}. An arrow needs only start and end element ids (existing or earlier in ops), no x, y or points. Edit a shape's label by its labelId. Verify with px_revision. px_get_selection reads the selection. px_list_commands (filter with query) and px_run_command run commands. px_export_image needs format png or svg. A region is a {{[[plexus-region]]}} block showing part of a drawing: px_list_regions, then px_get_region. Never hand-write region blocks.",
    keywords: ["plexus", "excalidraw", "drawing", "drawings", "sketch", "region", "regions", "crop", "diagram region", "drawing caption", "canvas", "shapes", "elements", "selection", "export image", "agent"],
    examples: [
      "list the Plexus regions in my graph",
      "what regions does this drawing have",
      "which blocks reference this region",
      "show the caption of this excalidraw region",
      "what is on the drawing I have open",
      "add a box labelled Mixer to this drawing",
      "make the selected shapes blue",
      "export this drawing as an image",
    ],
    tools: [
      {
        name: "px_list_regions",
        readOnly: true,
        description: "List Plexus Excalidraw region blocks across the graph, or for one drawing_uid.",
        parameters: {
          type: "object",
          properties: {
            drawing_uid: { type: "string", description: "Optional Excalidraw drawing block uid to scope results." },
            limit: { type: "integer", minimum: 1, maximum: 200, description: "Max regions to return (default 50)." },
          },
          additionalProperties: false,
        },
        execute({ drawing_uid, limit } = {}) {
          const cap = clampLimit(limit, 50, 200);
          if (typeof drawing_uid === "string" && drawing_uid.trim()) {
            const target = drawing_uid.trim();
            const entries = (publicApi?.regionsOf?.(target) || []).map((entry) => ({
              uid: entry.uid,
              drawingUid: target,
              kind: entry.kind,
              caption: entry.caption ?? "",
              label: entry.label ?? "",
              supported: true,
              error: null,
            }));
            const slice = entries.slice(0, cap);
            return {
              ok: true,
              drawingUid: target,
              regions: slice,
              count: slice.length,
              totalCount: entries.length,
              truncated: entries.length > slice.length,
            };
          }
          const rows = host?.allRegionBlocks?.() || [];
          const parsed = [];
          for (const row of rows) {
            const region = parseRegion(row.string);
            if (!region) continue;
            parsed.push({
              uid: row.uid,
              containerUid: row.containerUid,
              drawingUid: region.drawingUid || null,
              kind: region.kind ?? null,
              caption: region.caption ?? "",
              supported: Boolean(region.supported),
              error: region.error ?? null,
            });
          }
          const slice = parsed.slice(0, cap);
          return {
            ok: true,
            regions: slice,
            count: slice.length,
            totalCount: parsed.length,
            truncated: parsed.length > slice.length,
          };
        },
      },
      {
        name: "px_get_region",
        readOnly: true,
        description: "Return parsed metadata, caption, drawing reference, and referencing backlink uids for one Plexus region block.",
        parameters: {
          type: "object",
          required: ["uid"],
          properties: {
            uid: { type: "string", minLength: 1, description: "Region block uid." },
          },
          additionalProperties: false,
        },
        execute({ uid } = {}) {
          const cleanUid = String(uid ?? "").trim();
          if (!cleanUid) return { ok: false, error: "uid is required." };
          const block = host?.pullBlock?.(cleanUid);
          if (!block) return { ok: false, found: false, uid: cleanUid, error: `Block "${cleanUid}" not found.` };
          const region = parseRegion(block.string);
          if (!region) {
            return { ok: false, found: true, uid: cleanUid, error: `Block "${cleanUid}" is not a Plexus region.` };
          }
          if (region.error) {
            return {
              ok: false,
              found: true,
              uid: cleanUid,
              error: `Malformed Plexus region: ${region.error}`,
              region,
            };
          }
          let backlinkUids = [];
          try {
            const raw = api?.data?.pull?.("[:block/uid {:block/_refs [:block/uid]}]", [":block/uid", cleanUid]);
            const refs = raw?.[":block/_refs"];
            if (Array.isArray(refs)) {
              backlinkUids = refs.map((r) => r?.[":block/uid"]).filter(Boolean);
            }
          } catch {
            // Backlinks are best effort.
          }
          return {
            ok: true,
            found: true,
            uid: cleanUid,
            region,
            backlinkUids,
            backlinkCount: backlinkUids.length,
          };
        },
      },
      ...agentTools,
    ],
  };
}

export function installPlexusExtensionTools(win, registration) {
  if (!win) return () => {};
  const registry = (win.RoamExtensionTools = win.RoamExtensionTools || {});
  registry[EXTENSION_TOOLS_KEY] = registration;
  return () => {
    if (win.RoamExtensionTools?.[EXTENSION_TOOLS_KEY] === registration) {
      delete win.RoamExtensionTools[EXTENSION_TOOLS_KEY];
    }
  };
}
