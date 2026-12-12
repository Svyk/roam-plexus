// Agent handoff rows (CMD-124, CMD-125, NEW-29). Both write to the clipboard only; nothing changes in the drawing.
import { selectionPacket } from "../model/agent-ops.js";

export const id = "agent";
export const group = "Agent";

export const AGENT_GUIDE = [
  "Plexus agent tools (Roam Excalidraw drawings), called through Roam MCP call_extension_tool or Tool Hub:",
  "  px_list_drawings   find drawings in the graph or on one page",
  "  px_describe        cheap first look: frames, labels, arrows, cards, regions",
  "  px_read_scene      compact elements and the revision of a drawing",
  "  px_revision        the current revision only",
  "  px_get_selection   what the user selected, with bounds",
  "  px_apply           add, update, delete, move, connect, group, icon (dryRun checks first)",
  "  px_export_image    PNG of the saved drawing or SVG of the open one",
  "  px_look            a picture of the open drawing plus layout problems",
  "  px_list_commands / px_run_command   Plexus commands by id",
  "  px_list_regions / px_get_region     cropped drawing regions",
  "  px_status          readiness, versions, error codes",
  "  px_create_drawing  a new drawing on a page or under a block",
  "  px_check_layout    overlaps, overflow, broken arrows, free space",
  "  px_inspect_library facts about a library file's text",
  "  px_shape_requests / px_library_add   list open shape requests and add a shape to a graph library",
  "  px_open_drawing / px_find_icons / px_result   open a drawing, search icons, fetch a stored receipt",
  "  px_guide           short how-to by topic (workflow, rules, import, ...)",
  "",
  "Loop:",
  "  1. Open the drawing full-screen (px_open_drawing, or ask the user). px_apply never writes a closed drawing.",
  "  2. px_read_scene (or px_get_selection) and keep its revision.",
  "  3. px_apply with uid, expectedRevision = that revision and a new requestId.",
  "     error stale: the user changed the drawing; read again, then resend.",
  "     error invalid: nothing was written; fix the listed ops.",
  "     Every failure has code and recover; read recover first. saved: 'pending' means Roam has not stored it yet; it does within seconds.",
  "     A retry with the same requestId returns the first receipt and writes nothing.",
  "  4. Verify with px_look (a picture plus layout problems), px_read_scene or px_export_image.",
  "",
  "Example ops:",
  '  {"op":"add","element":{"id":"a","type":"rectangle","x":0,"y":0,"label":"Mixer"}}',
  '  {"op":"add","element":{"type":"arrow","x":0,"y":0,"start":"a","end":"<existing id>"}}',
  '  {"op":"update","id":"<id>","set":{"backgroundColor":"#a5d8ff"}}',
  "",
  "Edit a shape's label by its labelId. All ops in one call are one undo step.",
].join("\n");

async function copy(env, text) {
  const clipboard = env.win?.navigator?.clipboard;
  if (!clipboard?.writeText) { env.toast("Clipboard is not available", { kind: "error" }); return false; }
  try {
    await clipboard.writeText(text);
    return true;
  } catch (error) {
    console.warn("[plexus] agent copy failed", error);
    env.toast("Could not copy to the clipboard", { kind: "error" });
    return false;
  }
}

export function commands(env) {
  return [
    {
      id: "copy-selection",
      label: "Copy selection for agent",
      keywords: ["agent", "ai", "claude", "json", "handoff", "clipboard", "selected"],
      when: { min: 1 },
      hint: "Copies the selected shapes as JSON",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const ids = env.selectedIds(editor.app);
        if (!ids.length) return env.toast("Select something first");
        let pageTitle = null;
        try { pageTitle = env.host?.blockInfo?.(editor.drawingUid)?.pageTitle ?? null; } catch { pageTitle = null; }
        const packet = selectionPacket({ elements: env.all(editor.app), selectedIds: ids, drawingUid: editor.drawingUid, pageTitle });
        const { drawingUid, revision, selection, bounds, truncated } = packet;
        const body = { drawingUid, pageTitle, revision, selection, bounds, ...(truncated ? { truncated } : {}) };
        if (!(await copy(env, JSON.stringify(body, null, 2)))) return;
        const n = selection.length;
        env.toast(`Copied ${n} element${n === 1 ? "" : "s"} for an agent`);
      },
    },
    {
      id: "instructions",
      label: "Agent instructions",
      keywords: ["agent", "ai", "claude", "mcp", "tools", "help", "guide"],
      when: "any",
      hint: "Copies how an AI model should use the tools",
      run: async () => {
        if (await copy(env, AGENT_GUIDE)) env.toast("Copied agent instructions");
      },
    },
  ];
}
