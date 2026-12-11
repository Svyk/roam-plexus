// Pure parts of the bottom icon bar: the buttons and their groups, the label setting, and which buttons fit.
// No DOM. src/view/toolbar.js builds the buttons from ITEMS and calls planOverflow once per placement.

// Widths the CSS also uses (src/extension.css, .plexus-tb-*): 30 px buttons, 2 px apart, groups 11 px apart
// (5 margin, 1 border, 5 padding), 4 px bar padding, and a "more" button that adds its own 30 px plus one group gap.
export const BTN_W = 30;
export const BTN_GAP = 2;
export const GROUP_GAP = 11;
export const BAR_PAD = 4;
export const BAR_BORDER = 1;
export const MORE_W = BTN_W + GROUP_GAP;

export const GROUPS = Object.freeze(["create", "pens", "view", "panels"]);

// key: the callback name in createEditorToolbar. name: full name for the tooltip and the menu. short: the word under
// the icon ("under" mode) or beside it ("names" mode). hint: one-line description for the fast tooltip (< 60 chars).
// hotkey: id for hotkeyFor. command: registry command run by id.
export const ITEMS = Object.freeze([
  Object.freeze({ key: "region", group: "create", icon: "square-dashed", name: "Region", short: "Region", hint: "Mark an area to reference from a block", hotkey: "region" }),
  Object.freeze({ key: "image", group: "create", icon: "image", name: "Image region", short: "Image", hint: "Pin a spot on an image to reference from a block", hotkey: "image" }),
  Object.freeze({ key: "frames", group: "create", icon: "frame", name: "Frames", short: "Frames", hint: "Add, resize or lay out frames and slides", menu: true }),
  Object.freeze({ key: "embed", group: "create", icon: "link", name: "Embed…", short: "Embed", hint: "Place a live Roam page or block on the canvas", hotkey: "embed" }),
  Object.freeze({ key: "pages", group: "create", icon: "file-plus", name: "Bring in pages and blocks…", short: "Pages", hint: "Search and place Roam pages or blocks", command: "pack.pages.bring-in" }),
  Object.freeze({ key: "note", group: "create", icon: "sticky-note", name: "Note", short: "Note", hint: "Drop a sticky note backed by a Roam block", hotkey: "note" }),
  Object.freeze({ key: "mindmap", group: "create", icon: "network", name: "Mind map", short: "Mind map", hint: "Start or extend a mind map on the canvas", hotkey: "mindmap" }),
  Object.freeze({ key: "snip", group: "create", icon: "scissors", name: "Snip part of drawing", short: "Snip", hint: "Cut a box of the drawing into a block ref", command: "pack.snip.snip", keys: "Shift+Alt+S" }),
  Object.freeze({ key: "fill", group: "create", icon: "paint-bucket", name: "Fill", short: "Fill", hint: "Fill an enclosed area with colour", command: "pack.colourtools.fill-tool", keys: "G" }),
  Object.freeze({ key: "pick", group: "create", icon: "pipette", name: "Pick colour", short: "Pick", hint: "Sample a colour from the canvas", command: "pack.colourtools.pick-colour", keys: "Shift+Alt+D" }),
  Object.freeze({ key: "present", group: "view", icon: "presentation", name: "Present", short: "Present", hint: "Step through frames in presentation mode", hotkey: "present" }),
  Object.freeze({ key: "regions", group: "view", icon: "scan", name: "Regions", short: "Regions", hint: "Show or hide region outlines on the canvas" }),
  Object.freeze({ key: "outline", group: "view", icon: "list-tree", name: "Outline", short: "Outline", hint: "Show the outline beside the drawing", hotkey: "dock" }),
  Object.freeze({ key: "back", group: "view", icon: "undo-2", name: "Back", short: "Back", hint: "Return to the previous view", keys: "Alt+←" }),
  Object.freeze({ key: "browse", group: "panels", icon: "library", name: "Browse", short: "Browse", hint: "Find drawings, frames, images and shapes", command: "pack.browser.browse" }),
  Object.freeze({ key: "tools", group: "panels", icon: "wrench", name: "Tools", short: "Tools", hint: "Open the floating tools panel", command: "pack.toolsdock.toggle" }),
  Object.freeze({ key: "commands", group: "panels", icon: "command", name: "All commands", short: "Commands", hint: "Search every Plexus command" }),
]);

export const LABEL_MODES = Object.freeze(["under", "icons", "names"]);

export function labelMode(value) {
  return LABEL_MODES.includes(value) ? value : "under";
}

// How many of the first items stay on the bar when `available` px is all there is. `items` is [{ group, width }] in bar
// order. Everything fits: keep = items.length, overflow false. Otherwise a "more" button is reserved and items leave from
// the right: whole groups first, then single items from the end of the first group. At least one item stays.
export function planOverflow({ items, available, gap = BTN_GAP, groupGap = GROUP_GAP, pad = BAR_PAD, more = MORE_W } = {}) {
  const list = Array.isArray(items) ? items : [];
  const n = list.length;
  if (!n) return { keep: 0, overflow: false };
  const room = Number.isFinite(Number(available)) ? Number(available) : Infinity;
  // prefix[k] is the width of the first k items.
  const prefix = new Array(n + 1);
  prefix[0] = pad * 2;
  for (let i = 0; i < n; i += 1) {
    const own = Number(list[i].width);
    const between = i === 0 ? 0 : (list[i].group === list[i - 1].group ? gap : groupGap);
    prefix[i + 1] = prefix[i] + between + (Number.isFinite(own) && own > 0 ? own : BTN_W);
  }
  const span = (count) => prefix[count];
  if (span(n) <= room) return { keep: n, overflow: false };
  const firstGroupEnd = list.findIndex((it) => it.group !== list[0].group);
  const firstSize = firstGroupEnd < 0 ? n : firstGroupEnd;
  for (let k = n - 1; k >= 1; k -= 1) {
    const atBoundary = list[k].group !== list[k - 1].group;
    if (!atBoundary && k > firstSize) continue;
    if (span(k) + more <= room) return { keep: k, overflow: true };
  }
  return { keep: 1, overflow: true };
}
