// Mind map pack: more growth directions, spacing and saved looks, fold levels, zoom cycle, add-and-follow, node colours
// and borders, custom palette and shuffle, box and group, a subtree outline, and connector stubs for plain shapes.
// Every row but the stubs acts on the selected map through the door the mounted mind map registers
// (view/mindmap.js, mindMapDoor); the stubs draw plain lines and never touch a map. Graph writes: the fold rows
// (the outline's open state, through the mind map's own writer), add-and-follow and the input box (new blocks, the same
// as Tab), the task date and priority (the node's own block string), a cross-link (one prose block under its source node)
// and paste of a branch (new blocks).
import { newElement, selectionUnits } from "../model/elements.js";
import { treeStubs } from "../model/mm-edit.js";
import {
  BUILT_IN_LOOKS, CURVES, LOOKS_KEY, branchColours, lookFromMarker, markerPatchFromLook, paletteIdFor, parseLooks,
  resolveSpacing, sanitizeSpacing, serialiseLooks, spacingToStore, withLook, withoutLook,
} from "../model/mm-look.js";
import { MAX_PALETTE, parseColours } from "../model/mmextra.js";
import { FOLD_KEEPS_NESTED_KEY, mindMapDoor } from "../view/mindmap.js";
import { ICONS, iconLabel } from "../model/icon-set.js";

export const id = "mindmap";
export const group = "Mind map";

const PICK = "Select a mind map node first";
const FLOW_NO = "Not used by flow maps";
const WHEN_NODE = { min: 1 };

// Last submitted look name, for the session only.
const memory = new Map();

export function commands(env) {
  // The editor, its mounted mind map and the selected map's options; a toast says what is missing.
  const start = ({ flow = true } = {}) => {
    const editor = env.need();
    if (!editor) return null;
    const door = mindMapDoor(editor.app);
    const opts = door?.readOptions?.() ?? null;
    if (!opts) { env.toast(PICK); return null; }
    if (opts.flow && !flow) { env.toast(FLOW_NO); return null; }
    return { editor, door, opts, layout: opts.mm.layout || "right" };
  };

  const storage = () => { try { return env.win?.localStorage ?? null; } catch { return null; } };
  const loadLooks = () => { try { return parseLooks(storage()?.getItem(LOOKS_KEY)); } catch { return []; } };
  const saveLooks = (list) => {
    try { storage()?.setItem(LOOKS_KEY, serialiseLooks(list)); return true; } catch { return false; }
  };

  const layoutRow = (key, layout, label) => ({
    id: `layout-${key}`,
    label,
    keywords: ["mind map", "growth", "direction", layout],
    when: WHEN_NODE,
    hint: "Changes which way the selected map grows",
    run: () => {
      const ctx = start();
      if (!ctx) return;
      if (ctx.layout === layout) return env.toast("Already laid out that way");
      ctx.door.setLayout(layout);
    },
  });

  const foldRow = (level, label, hint) => ({
    id: level === 0 ? "unfold-all" : `fold-${level}`,
    label,
    keywords: ["mind map", "collapse", "expand", "depth", "levels"],
    when: WHEN_NODE,
    hint,
    run: () => {
      const ctx = start({ flow: false });
      if (ctx) ctx.door.foldLevel(level);
    },
  });

  const addRow = (key, label, hint, opts) => ({
    id: key,
    label,
    keywords: ["mind map", "node", "add", "follow", "new"],
    when: WHEN_NODE,
    hint,
    run: () => {
      const ctx = start();
      if (!ctx) return;
      if (opts.kind === "sibling" && ctx.opts.isRoot) return env.toast("The central idea has no siblings");
      ctx.door.addNode(opts);
    },
  });

  const stubRow = (key, dir, label) => ({
    id: key,
    label,
    keywords: ["tree", "connector", "lines", "stubs", "parent", "children", dir],
    when: { min: 2 },
    hint: dir === "right" ? "Lines from the leftmost shape to the others" : "Lines from the top shape to the others",
    run: () => {
      const editor = env.need();
      if (!editor) return;
      const units = selectionUnits(env.all(editor.app), env.selectedIds(editor.app))
        .filter((u) => u.elements.some((el) => el.type !== "line" && el.type !== "arrow" && !el.locked));
      const shapes = units.map((u) => ({ id: u.ids[0], x: u.bounds.minX, y: u.bounds.minY, width: u.bounds.width, height: u.bounds.height, unit: u }));
      const stubs = treeStubs(shapes, dir);
      if (!stubs) return env.toast("Select a parent shape and the shapes to connect");
      if (!stubs.lines.length) return env.toast(dir === "right" ? "Put the other shapes to the right of the first one" : "Put the other shapes below the first one");
      const parent = shapes.find((s) => s.id === stubs.parentId);
      const lead = parent.unit.elements.find((el) => el.type !== "text") ?? parent.unit.elements[0];
      const lines = stubs.lines.map((l) => newElement("line", {
        x: l.x, y: l.y, points: l.points, strokeColor: lead.strokeColor, strokeWidth: lead.strokeWidth, strokeStyle: lead.strokeStyle, roughness: lead.roughness,
      }, { newId: env.newId }));
      if (!env.insert(editor, label, lines)) return;
      if (stubs.skipped) env.toast(`Left out ${stubs.skipped} shape${stubs.skipped === 1 ? "" : "s"} too close to the first one`);
    },
  });

  return [
    layoutRow("radial", "radial", "Mind map layout: Radial"),
    layoutRow("left", "left", "Mind map layout: Left"),
    layoutRow("up", "up", "Mind map layout: Up"),
    layoutRow("down", "down", "Mind map layout: Down"),
    layoutRow("updown", "updown", "Mind map layout: Up and down"),
    {
      id: "spacing",
      label: "Mind map spacing…",
      keywords: ["mind map", "gap", "padding", "curve", "elbow", "straight", "distance", "tight", "loose"],
      when: WHEN_NODE,
      hint: "Gaps, node padding and line curve of the selected map",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const cur = resolveSpacing(ctx.opts.mm.spacing, ctx.layout);
        const values = await env.form({
          title: "Mind map spacing",
          submitLabel: "Apply",
          fields: [
            { key: "sib", label: "Gap between siblings (px)", type: "number", value: cur.sib, min: 0, max: 200 },
            { key: "level", label: "Gap between levels (px)", type: "number", value: cur.level, min: 10, max: 400 },
            { key: "pad", label: "Node padding (px)", type: "number", value: cur.pad, min: 0, max: 60 },
            { key: "curve", label: "Lines", type: "select", value: cur.curve, options: CURVES.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) })) },
          ],
        });
        if (!values) return;
        for (const key of ["sib", "level", "pad"]) {
          if (!Number.isFinite(Number(values[key]))) return env.toast("Gaps and padding need numbers");
        }
        const clean = sanitizeSpacing(values);
        ctx.door.patchOptions({ spacing: spacingToStore(clean, ctx.layout) }, { animate: true });
      },
    },
    {
      id: "look-save",
      label: "Save mind map look…",
      keywords: ["mind map", "preset", "style", "theme", "remember"],
      when: WHEN_NODE,
      hint: "Keeps layout, spacing and colours under a name",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const look = lookFromMarker(ctx.opts.mm);
        const values = await env.form({
          title: "Save mind map look",
          submitLabel: "Save",
          fields: [{ key: "name", label: "Name", type: "text", value: memory.get("look") ?? "My look" }],
        });
        if (!values) return;
        const name = String(values.name ?? "").trim();
        if (!name) return env.toast("Give the look a name");
        memory.set("look", name);
        const list = withLook(loadLooks(), name, look);
        if (!saveLooks(list)) return env.toast("Could not save the look in this browser", { kind: "error" });
        env.toast(`Saved the look "${name.slice(0, 40)}"`);
      },
    },
    {
      id: "look-apply",
      label: "Apply mind map look…",
      keywords: ["mind map", "preset", "style", "compact", "airy", "org chart", "theme"],
      when: WHEN_NODE,
      hint: "Compact, Airy, Org chart or one you saved",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const saved = loadLooks();
        const items = [
          ...BUILT_IN_LOOKS.map((b) => ({ id: `built:${b.id}`, label: b.name, look: b.look })),
          ...saved.map((s) => ({ id: `saved:${s.name}`, label: s.name, look: s.look })),
        ];
        const item = await env.pick({ title: "Apply mind map look", items });
        if (!item) return;
        const found = items.find((i) => i.id === item.id);
        if (!found) return;
        ctx.door.patchOptions(markerPatchFromLook(found.look, ctx.layout), { animate: true });
      },
    },
    {
      id: "look-remove",
      label: "Remove mind map look…",
      keywords: ["mind map", "preset", "delete", "forget"],
      when: "any",
      hint: "Deletes one of your saved looks",
      interactive: true,
      run: async () => {
        const saved = loadLooks();
        if (!saved.length) return env.toast("No saved looks");
        const item = await env.pick({ title: "Remove mind map look", items: saved.map((s) => ({ id: s.name, label: s.name })) });
        if (!item) return;
        if (!saveLooks(withoutLook(saved, item.id))) return env.toast("Could not change the saved looks", { kind: "error" });
        env.toast(`Removed "${String(item.id).slice(0, 40)}"`);
      },
    },
    foldRow(1, "Mind map: fold to level 1", "Folds the map so the central idea and its branches show"),
    foldRow(2, "Mind map: fold to level 2", "Folds the map two levels deep"),
    foldRow(3, "Mind map: fold to level 3", "Folds the map three levels deep"),
    foldRow(0, "Mind map: unfold all", "Opens every folded node"),
    {
      id: "zoom-cycle",
      label: "Mind map: cycle zoom",
      keywords: ["mind map", "fit", "100%", "view", "previous"],
      when: WHEN_NODE,
      hint: "Fit all, then 100% at the node, then the view before",
      run: () => {
        const ctx = start();
        if (ctx) ctx.door.zoomCycle();
      },
    },
    addRow("add-above", "Add mind map node above", "A new sibling before the selected node", { kind: "sibling", before: true }),
    addRow("add-child-follow", "Add mind map child and follow", "A new child, selected and scrolled into view", { kind: "child", follow: true }),
    addRow("add-sibling-follow", "Add mind map sibling and follow", "A new sibling, selected and scrolled into view", { kind: "sibling", follow: true }),
    {
      id: "node-style",
      label: "Mind map node colours…",
      keywords: ["mind map", "text colour", "border", "outline", "branch", "subtree"],
      when: WHEN_NODE,
      hint: "Text colour and border of a node or its whole branch",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const mark = (ctx.opts.el && ctx.opts.el.customData && ctx.opts.el.customData.plexus && ctx.opts.el.customData.plexus.mm) || {};
        const values = await env.form({
          title: "Mind map node colours",
          submitLabel: "Apply",
          fields: [
            { key: "textColor", label: "Text colour", type: "color", value: mark.textColor || "#1e1e1e" },
            { key: "resetText", label: "Use the map's own text colour", type: "checkbox", value: !mark.textColor },
            {
              key: "border", label: "Border", type: "select", value: "keep",
              options: [{ value: "keep", label: "Keep as it is" }, { value: "default", label: "Normal" }, { value: "none", label: "None" }, { value: "thin", label: "Thin" }, { value: "thick", label: "Thick" }],
            },
            { key: "subtree", label: "Apply to the whole branch", type: "checkbox", value: false },
          ],
        });
        if (!values) return;
        const textColor = values.resetText ? "" : String(values.textColor ?? "");
        if (textColor && !/^#[0-9a-f]{6}$/i.test(textColor)) return env.toast("Pick a text colour as #rrggbb");
        ctx.door.nodeStyle({ textColor, border: values.border === "keep" ? undefined : values.border, subtree: !!values.subtree });
      },
    },
    {
      id: "palette-colours",
      label: "Mind map palette colours…",
      keywords: ["mind map", "branch", "custom", "colours", "hex", "palette"],
      when: WHEN_NODE,
      hint: `Up to ${MAX_PALETTE} colours for the branches of the map`,
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const values = await env.form({
          title: "Mind map palette",
          submitLabel: "Apply",
          fields: [{
            key: "colours", label: "Branch colours", type: "textarea",
            value: branchColours(ctx.opts.mm.palette).join(", "),
            hint: `Hex colours, up to ${MAX_PALETTE}. Leave empty for the built-in colours.`,
          }],
        });
        if (!values) return;
        const text = String(values.colours ?? "");
        const list = parseColours(text);
        if (text.trim() && !list.length) return env.toast("No colours found; use hex like #a5d8ff");
        ctx.door.patchOptions({ palette: paletteIdFor(list) });
      },
    },
    {
      id: "shuffle-colours",
      label: "Shuffle branch colours",
      keywords: ["mind map", "random", "palette", "recolour", "order"],
      when: WHEN_NODE,
      hint: "Gives the branches the same colours in a new order",
      run: () => {
        const ctx = start({ flow: false });
        if (ctx && !ctx.door.shuffleBranches()) env.toast("Could not change the colours");
      },
    },
    {
      id: "box-node",
      label: "Box or unbox mind map node",
      keywords: ["mind map", "shape", "container", "plain", "label", "frame"],
      when: WHEN_NODE,
      hint: "Shows the node as a plain label, or as a box again",
      run: () => {
        const ctx = start({ flow: false });
        if (ctx) ctx.door.toggleBox();
      },
    },
    {
      id: "group-branch",
      label: "Group or ungroup mind map branch",
      keywords: ["mind map", "subtree", "move together", "native group"],
      when: "any",
      hint: "Makes the branch one Excalidraw group, or undoes it",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const result = mindMapDoor(editor.app)?.toggleGroup?.();
        if (!result) return env.toast(PICK);
        env.toast(result === "grouped" ? "Branch grouped" : "Branch ungrouped");
      },
    },
    {
      id: "subtree-outline",
      label: "Mind map subtree outline",
      keywords: ["mind map", "boundary", "hull", "blob", "area", "branch", "alt shift b"],
      when: WHEN_NODE,
      hint: "A soft outline behind the branch; run again to remove",
      run: () => {
        const ctx = start({ flow: false });
        if (ctx) ctx.door.toggleSubtreeOutline();
      },
    },
    {
      id: "fold-level-choose",
      label: "Mind map: fold to a level…",
      keywords: ["mind map", "collapse", "expand", "depth", "levels", "keep inner folds", "alt 1", "alt 2", "alt 3"],
      when: WHEN_NODE,
      hint: "Pick a depth; keep or close the folds inside it",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const keep = (env.settings?.() ?? {})[FOLD_KEEPS_NESTED_KEY] === true;
        const values = await env.form({
          title: "Fold the mind map",
          submitLabel: "Fold",
          fields: [
            {
              key: "level", label: "Show down to", type: "select", value: "1",
              options: [{ value: "1", label: "Level 1 (main branches)" }, { value: "2", label: "Level 2" }, { value: "3", label: "Level 3" }, { value: "0", label: "Everything (unfold all)" }],
            },
            { key: "keepNested", label: "Keep the folds inside the closed branches", type: "checkbox", value: keep },
            { key: "remember", label: "Use this for Alt+1, Alt+2 and Alt+3", type: "checkbox", value: false },
          ],
        });
        if (!values) return;
        const level = Math.max(0, Math.min(3, Number.parseInt(values.level, 10) || 0));
        const keepNested = !!values.keepNested;
        if (values.remember) {
          const saved = await env.setSetting?.(FOLD_KEEPS_NESTED_KEY, keepNested);
          if (saved === false) env.toast("Could not save the fold setting");
        }
        ctx.door.foldLevel(level, { keepNested });
      },
    },
    {
      id: "boundary-style",
      label: "Mind map boundary style…",
      keywords: ["mind map", "boundary", "outline", "hull", "colour", "label", "dashed", "fill", "alt b", "alt shift b"],
      when: WHEN_NODE,
      hint: "Colour, line, fill and a label for a branch boundary",
      interactive: true,
      run: async () => {
        const ctx = start();
        if (!ctx) return;
        const state = ctx.door.boundaryState?.() ?? { boundary: false, outline: false, labels: { boundary: "", outline: "" } };
        const kinds = [{ value: "boundary", label: "Boundary box (Alt+B)" }];
        if (!ctx.opts.flow) kinds.push({ value: "outline", label: "Subtree outline (Alt+Shift+B)" });
        const values = await env.form({
          title: "Mind map boundary style",
          submitLabel: "Apply",
          fields: [
            { key: "kind", label: "Shape", type: "select", value: state.outline && !state.boundary && !ctx.opts.flow ? "outline" : "boundary", options: kinds },
            { key: "strokeColor", label: "Line colour (#rrggbb, blank keeps it)", type: "text", value: "" },
            {
              key: "strokeStyle", label: "Line", type: "select", value: "keep",
              options: [{ value: "keep", label: "Keep as it is" }, { value: "solid", label: "Solid" }, { value: "dashed", label: "Dashed" }, { value: "dotted", label: "Dotted" }],
            },
            { key: "backgroundColor", label: "Fill (#rrggbb, none, or blank keeps it)", type: "text", value: "" },
            { key: "opacity", label: "Opacity % (blank keeps it)", type: "text", value: "" },
            { key: "label", label: "Label (blank removes it)", type: "text", value: state.labels?.boundary || state.labels?.outline || "" },
          ],
        });
        if (!values) return;
        const bad = ["strokeColor", "backgroundColor"].find((k) => {
          const v = String(values[k] ?? "").trim();
          return v !== "" && !/^#[0-9a-f]{6}$/i.test(v) && !(k === "backgroundColor" && v.toLowerCase() === "none");
        });
        if (bad) return env.toast("Write colours as #rrggbb");
        const out = ctx.door.styleBoundary?.({
          kind: values.kind === "outline" ? "outline" : "boundary",
          strokeColor: values.strokeColor,
          strokeStyle: values.strokeStyle === "keep" ? undefined : values.strokeStyle,
          backgroundColor: values.backgroundColor,
          opacity: String(values.opacity ?? "").trim() === "" ? undefined : values.opacity,
          label: String(values.label ?? ""),
        });
        if (!out) env.toast("Could not style that boundary");
      },
    },
    {
      id: "link-nodes",
      label: "Link two mind map nodes…",
      keywords: ["mind map", "cross-link", "connect", "relation", "arrow", "dashed", "alt drag"],
      when: { min: 1 },
      hint: "A dashed arrow between two nodes, with an optional label",
      hotkey: "Alt+drag",
      interactive: true,
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const door = mindMapDoor(editor.app);
        const picks = door?.selectedNodes?.() ?? [];
        if (!picks.length) return env.toast("Select two mind map nodes first");
        if (picks.length > 2) return env.toast("Select two nodes, not more");
        let to = null;
        if (picks.length === 1) {
          const items = (door.linkTargets?.() ?? []).map((t) => ({ id: t.uid, label: t.label }));
          if (!items.length) return env.toast("This map has no other node to link to");
          const item = await env.pick({ title: "Link to", items });
          if (!item) return;
          to = item.id;
        }
        const values = await env.form({
          title: "Link two nodes",
          submitLabel: "Link",
          fields: [{ key: "label", label: "Label (optional)", type: "text", value: "" }],
        });
        if (!values) return;
        const label = String(values.label ?? "").trim();
        door.linkNodes({ to, label });
      },
    },
    {
      id: "task-meta",
      label: "Task date and priority…",
      keywords: ["mind map", "due", "deadline", "todo", "high", "low", "priority", "schedule"],
      when: WHEN_NODE,
      hint: "Sets a date link and a priority tag on a task node",
      hotkey: "Alt+D",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        await ctx.door.taskDialog?.({ form: env.form });
      },
    },
    {
      id: "decorate",
      label: "Decorate mind map node…",
      keywords: ["mind map", "icon", "emoji", "badge", "symbol", "picture", "remove decoration"],
      when: WHEN_NODE,
      hint: "An icon or emoji at the left of the node",
      interactive: true,
      run: async () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const values = await env.form({
          title: "Decorate node",
          submitLabel: "Next",
          fields: [
            { key: "kind", label: "Decoration", type: "select", value: "icon", options: [{ value: "icon", label: "Icon" }, { value: "emoji", label: "Emoji" }, { value: "none", label: "Remove" }] },
            { key: "emoji", label: "Emoji (when you chose Emoji)", type: "text", value: "", placeholder: "one emoji" },
          ],
        });
        if (!values) return;
        if (values.kind === "none") { ctx.door.setDecoration?.(null); return; }
        if (values.kind === "emoji") {
          const text = String(values.emoji ?? "").trim();
          if (!text) return env.toast("Type one emoji");
          if (!ctx.door.setDecoration?.({ k: "emoji", v: text })) env.toast("That is not an emoji I can draw");
          return;
        }
        const item = await env.pick({ title: "Pick an icon", items: ICONS.map((icon) => ({ id: icon.n, label: iconLabel(icon), detail: icon.t })) });
        if (item) ctx.door.setDecoration?.({ k: "icon", v: item.id });
      },
    },
    {
      id: "embed-flip",
      label: "Flip mind map node to embed",
      keywords: ["mind map", "live", "card", "block", "page", "transclude", "text", "alt e"],
      when: WHEN_NODE,
      hint: "A node with a link shows the block or page live, or text",
      hotkey: "Alt+E",
      run: () => {
        const ctx = start({ flow: false });
        if (ctx) ctx.door.toggleEmbed?.();
      },
    },
    {
      id: "auto-layout",
      label: "Mind map: toggle auto layout",
      keywords: ["mind map", "manual", "free", "place", "pin", "drop", "off", "on"],
      when: WHEN_NODE,
      hint: "Off keeps every node where you drop it; on lays out again",
      run: () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        const on = ctx.opts.mm.auto === false;
        if (ctx.door.setAutoLayout?.(on)) env.toast(on ? "Auto layout on" : "Auto layout off: nodes stay where you drop them");
      },
    },
    {
      id: "rearrange",
      label: "Rearrange mind map",
      keywords: ["mind map", "layout", "tidy", "relayout", "reset", "pins", "once"],
      when: WHEN_NODE,
      hint: "Lays the map out once, clearing manual positions",
      hotkey: "Alt+R",
      run: () => {
        const ctx = start({ flow: false });
        if (ctx) ctx.door.rearrange?.();
      },
    },
    {
      id: "input-box",
      label: "Mind map input",
      keywords: ["mind map", "type", "add", "quick", "keyboard", "dock", "child", "sibling"],
      when: WHEN_NODE,
      hint: "Type nodes: Enter child, Tab stay, Shift+Enter sibling",
      hotkey: "Alt+I",
      interactive: true,
      run: () => {
        const ctx = start();
        if (ctx) ctx.door.openDock?.({ floating: false });
      },
    },
    {
      id: "input-box-float",
      label: "Mind map input near node",
      keywords: ["mind map", "type", "add", "floating", "under node"],
      when: WHEN_NODE,
      hint: "The input box under the selected node",
      interactive: true,
      run: () => {
        const ctx = start();
        if (ctx) ctx.door.openDock?.({ floating: true });
      },
    },
    {
      id: "copy-branch",
      label: "Copy mind map branch",
      keywords: ["mind map", "subtree", "clipboard", "outline", "alt c"],
      when: WHEN_NODE,
      hint: "The branch as a Roam outline, with looks kept for pasting",
      hotkey: "Alt+C",
      run: () => {
        const ctx = start({ flow: false });
        if (ctx) ctx.door.copyBranch?.();
      },
    },
    {
      id: "cut-branch",
      label: "Cut mind map branch",
      keywords: ["mind map", "subtree", "move", "clipboard", "alt x"],
      when: WHEN_NODE,
      hint: "Marks the branch to move when you paste it",
      hotkey: "Alt+X",
      run: () => {
        const ctx = start({ flow: false });
        if (!ctx) return;
        if (ctx.opts.isRoot) return env.toast("The root cannot be cut");
        ctx.door.cutBranch?.();
      },
    },
    {
      id: "paste-branch",
      label: "Paste mind map branch",
      keywords: ["mind map", "subtree", "clipboard", "outline", "alt v"],
      when: WHEN_NODE,
      hint: "Attaches the copied branch or outline under the node",
      hotkey: "Alt+V",
      run: async () => {
        const ctx = start({ flow: false });
        if (ctx) await ctx.door.pasteBranch?.();
      },
    },
    stubRow("tree-right", "right", "Connect as tree: right"),
    stubRow("tree-down", "down", "Connect as tree: down"),
  ];
}
