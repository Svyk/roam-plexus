import { parseRegion } from "./model/region.js";
import { createAgentTools, wrapTools } from "./agent-tools.js";
import { coded } from "./model/agent-errors.js";

export const EXTENSION_TOOLS_KEY = "roam-plexus";
const REGION_META = {
  px_list_regions: ["none", { limit: 20 }],
  px_get_region: ["none", { uid: "AbC123xyZ" }],
};

function clampLimit(raw, fallback = 50, max = 200) {
  if (!Number.isInteger(raw)) return fallback;
  return Math.max(1, Math.min(max, raw));
}

export function createPlexusExtensionTools({ host, publicApi, api, scenes, guard, native, isScripted = null, mindMap = null, closeEditor = null, version = "0.36.0" } = {}) {
  const session = `ses${Math.floor(Math.random() * 36 ** 8).toString(36).padStart(8, "0")}`;
  const agentTools = createAgentTools({ host, publicApi, api, scenes, guard, native, isScripted, mindMap, closeEditor, version, extraToolCount: 2, session });
  return {
    name: "Plexus",
    version,
    description: "Read and change Plexus Excalidraw drawings in Roam: list drawings, read scenes, revision-checked edits, new drawings, layout checks, commands, image export, and drawing regions.",
    group: "Visual",
    guide: "Plexus works on native {{[[excalidraw]]}} drawings (not Plexus Diagram). Start with px_status, px_guide (how-to) and px_list_drawings. px_read_scene returns pages of elements and a revision; px_revision, px_get_selection and px_check_layout only read. To edit a drawing, open it (px_open_drawing), read it, then px_apply with uid, expectedRevision and a new requestId (dryRun checks first); stale means read again; px_result fetches a stored receipt. px_find_icons finds icons. px_create_drawing makes a new one. px_draw_graph draws flowcharts and trees; px_mindmap maps an outline. px_list_commands and px_run_command run commands. px_export_image needs format png or svg; px_look shows you the drawing. px_inspect_library reads library text; px_shape_requests lists shape requests and px_library_add saves a shape. Regions: px_list_regions, px_get_region. Never hand-write drawing or region blocks.",
    keywords: ["plexus", "excalidraw", "drawing", "drawings", "sketch", "region", "regions", "crop", "diagram region", "drawing caption", "canvas", "mind map", "mindmap", "flowchart", "org chart", "tree diagram", "concept map", "diagram from outline", "shapes", "elements", "selection", "export image", "agent"],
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
      ...wrapTools([
      {
        name: "px_list_regions",
        readOnly: true,
        description: "List Plexus Excalidraw region blocks, all or for one drawing_uid.",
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
          if (!cleanUid) return coded("BAD_INPUT", "uid is required.");
          const block = host?.pullBlock?.(cleanUid);
          if (!block) return coded("NOT_FOUND", `Block "${cleanUid}" not found.`, { found: false, uid: cleanUid });
          const region = parseRegion(block.string);
          if (!region) {
            return coded("BAD_INPUT", `Block "${cleanUid}" is not a Plexus region.`, { found: true, uid: cleanUid, recover: "Pass the uid of a Plexus region block; px_list_regions lists them." });
          }
          if (region.error) {
            return coded("BAD_INPUT", `Malformed Plexus region: ${region.error}`, { found: true, uid: cleanUid, region, recover: "The region block is malformed; ask the person to recreate it." });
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
      ], { publicApi, session, meta: REGION_META }),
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
