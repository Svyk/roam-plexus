import { DEFAULT_DRAWING_NAME, HOTKEYS, SETTING_IDS, drawingNameOf, formatHotkey, hotkeyFor, laserColorOf } from "../settings.js";
import { parseCustomKeys } from "../model/keymap.js";

const STOP_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut", "mousedown", "pointerdown", "wheel", "click"];
const open = new WeakMap();

const clampInt = (value, fallback, min, max) => {
  const n = Number(value);
  const base = value === "" || value == null || !Number.isFinite(n) ? fallback : n;
  return Math.min(max, Math.max(min, Math.round(base)));
};

// A select stores one of its option values as a string; anything else shows the default option (first unless defaultIndex).
const selectValue = (f, v) => {
  const raw = v == null ? "" : String(v);
  const s = f.aliases?.[raw] ?? raw;
  return f.options.some(([value]) => value === s) ? s : f.options[f.defaultIndex ?? 0][0];
};

const SECTIONS = ["Canvas", "Links", "Embeds", "Presenting", "New drawings", "Advanced"];

// section: heading the row sits under. help: one plain line (80 characters at most) under the label.
const FIELDS = [
  { section: "Canvas", id: SETTING_IDS.dblclickText, label: "Double-click empty canvas adds text", type: "checkbox", fallback: true, help: "Off leaves empty canvas alone. Shapes still edit their text." },
  { section: "Canvas", id: SETTING_IDS.canvasMenu, label: "Show the canvas right-click menu", type: "checkbox", fallback: true, help: "Plexus commands stay in the command list." },
  { section: "Canvas", id: SETTING_IDS.canvasFind, label: "Cmd/Ctrl+F searches the canvas", type: "checkbox", fallback: true, help: "Off leaves the key to Roam and the browser." },
  { section: "Canvas", id: SETTING_IDS.wheelInvert, label: "Reverse zoom direction", type: "checkbox", fallback: false, help: "Applies to Ctrl or Cmd plus wheel, and to pinch." },
  { section: "Canvas", id: SETTING_IDS.zoomStep, label: "Wheel zoom step (%)", type: "freetext", fallback: "", placeholder: "Native", help: "How much one wheel notch zooms, 1 to 50. Blank keeps the native step." },
  { section: "Canvas", id: SETTING_IDS.fitOnOpen, label: "Fit drawing when it opens", type: "checkbox", fallback: false, help: "Shows every element when a drawing opens." },
  { section: "Canvas", id: SETTING_IDS.fitOnResize, label: "Fit drawing when the window resizes", type: "checkbox", fallback: false, help: "Stops once you pan or zoom." },
  { section: "Canvas", id: SETTING_IDS.fsSidebarRoom, label: "Full screen leaves room for the right sidebar", type: "checkbox", fallback: true, help: "Keeps the AI chat in the right sidebar visible beside a full-screen drawing." },
  { section: "Canvas", id: SETTING_IDS.fitZoomMax, label: "Fit zoom limit (%)", type: "number", fallback: 100, min: 10, max: 3000, help: "Highest zoom when fitting to the drawing, 10 to 3000." },
  { section: "Canvas", id: SETTING_IDS.zoomMin, label: "Smallest zoom (%)", type: "number", fallback: 10, min: 10, max: 100, help: "Lowest zoom allowed, 10 to 100." },
  { section: "Canvas", id: SETTING_IDS.zoomMax, label: "Largest zoom (%)", type: "number", fallback: 3000, min: 100, max: 3000, help: "Highest zoom allowed, 100 to 3000." },
  { section: "Canvas", id: SETTING_IDS.dynamicStyle, label: "Tint the toolbar from the canvas colour", type: "select", options: [["none", "Off"], ["colourful", "Colourful"], ["grey", "Grey"]], help: "Colours the toolbar from the canvas background." },
  { section: "Canvas", id: SETTING_IDS.selectionBar, label: "Show the selection bar", type: "checkbox", fallback: true, help: "A small bar of quick actions above a selection." },
  { section: "Canvas", id: SETTING_IDS.toolsDock, label: "Show the tools panel", type: "select", options: [["auto", "When a command is pinned"], ["always", "Always"], ["off", "Never"]], help: "Pinned commands, sections of tools and pens in a small panel on the canvas." },
  { section: "Canvas", id: SETTING_IDS.toolsDockLayout, label: "Tools panel layout", type: "select", options: [["island", "Floating panel"], ["rail", "Compact right rail"], ["grid", "5-column quick grid"]], help: "Floating panel, slim right rail, or 5-column Utility/Export/Insert grid." },
  { section: "Canvas", id: SETTING_IDS.browseInsertWidth, label: "Browse insert width (px)", type: "number", fallback: 0, min: 0, max: 1200, help: "Target width in px for inserted Browse icons and shapes (0 = native)." },
  { section: "Canvas", id: SETTING_IDS.browseAssetGroups, label: "Browse asset groups", type: "freetext", fallback: "", placeholder: "Icons = Icons/*", help: "Custom Browse filter groups: Name = #tag, Page/*, Attr:: val, or /re/." },
  { section: "Canvas", id: SETTING_IDS.autoShape, label: "Turn rough shapes into clean ones", type: "checkbox", fallback: false, help: "Redraws a freehand shape as a clean one when you lift the pen." },
  { section: "Canvas", id: SETTING_IDS.animation, label: "Animation", type: "select", options: [["system", "Follow system"], ["on", "On"], ["off", "Off"]], help: "Follow system respects the reduced-motion setting." },
  { section: "Canvas", id: SETTING_IDS.minimap, label: "Minimap", type: "checkbox", fallback: true, help: "A small map in the corner of a large drawing." },
  { section: "Canvas", id: SETTING_IDS.compass, label: "Compass", type: "checkbox", fallback: true, help: "Lets you jump from a link to its place in the Compass." },
  { section: "Links", id: SETTING_IDS.openInSidebar, label: "Open regions in sidebar", type: "checkbox", fallback: false, help: "Clicking a region opens the drawing in the right sidebar." },
  { section: "Links", id: SETTING_IDS.regionLanding, label: "Open region links in the drawing", type: "checkbox", fallback: false, help: "A region's own page link opens the drawing at that region." },
  { section: "Links", id: SETTING_IDS.zoomCap, label: "Zoom limit", type: "select", options: [["100", "100%"], ["150", "150%"], ["200", "200%"]], help: "Highest zoom when Plexus jumps to a region." },
  { section: "Links", id: SETTING_IDS.linkCtrlClick, label: "Ctrl/Cmd-click opens a link", type: "checkbox", fallback: true, help: "Ctrl or Cmd plus click on a canvas link opens it." },
  { section: "Links", id: SETTING_IDS.linkDblClick, label: "Double-click opens a link", type: "checkbox", fallback: true, help: "A double-click on a linked shape opens its link." },
  { section: "Links", id: SETTING_IDS.linkLongPress, label: "Long press opens a link", type: "checkbox", fallback: true, help: "Press and hold on a linked shape opens its link." },
  { section: "Links", id: SETTING_IDS.linkTarget, label: "Open links in", type: "select", options: [["main", "Main window"], ["sidebar", "Right sidebar"]], help: "Where an opened link shows." },
  { section: "Links", id: SETTING_IDS.linkModShift, label: "Shift-click on a link", type: "select", options: [["sidebar", "Right sidebar"], ["main", "Main window"], ["compass", "Compass"], ["region", "Open the region"], ["none", "Nothing"]], help: "Where a Shift-click opens a link. Compass needs the Compass on." },
  { section: "Links", id: SETTING_IDS.linkModAlt, label: "Alt-click on a link", type: "select", options: [["compass", "Compass"], ["main", "Main window"], ["sidebar", "Right sidebar"], ["region", "Open the region"], ["none", "Nothing"]], help: "Where an Alt-click opens a link. Compass needs the Compass on." },
  { section: "Links", id: SETTING_IDS.linkModMeta, label: "Ctrl/Cmd-click on a link", type: "select", options: [["none", "Nothing"], ["main", "Main window"], ["sidebar", "Right sidebar"], ["compass", "Compass"], ["region", "Open the region"]], help: "Where a Ctrl or Cmd click opens a link." },
  { section: "Links", id: SETTING_IDS.dropModPlain, label: "Dropping a block or page makes", type: "select", options: [["embed", "Embed"], ["link", "Link"], ["label", "Label"]], help: "What a drop onto the canvas makes with no modifier key." },
  { section: "Links", id: SETTING_IDS.dropModShift, label: "Shift-drop makes", type: "select", options: [["label", "Label"], ["embed", "Embed"], ["link", "Link"]], help: "What a drop makes while Shift is held." },
  { section: "Links", id: SETTING_IDS.dropModAlt, label: "Alt-drop makes", type: "select", options: [["link", "Link"], ["embed", "Embed"], ["label", "Label"]], help: "What a drop makes while Alt is held." },
  { section: "Links", id: SETTING_IDS.previewModifier, label: "Preview links only while holding Ctrl/Cmd", type: "checkbox", fallback: false, help: "Off shows the preview after a short hover." },
  { section: "Links", id: SETTING_IDS.pasteRefs, label: "Paste refs as", type: "select", options: [["text", "Text"], ["embed", "Embed"], ["link", "Link"]], help: "What pasting one ((block)) or [[page]] ref does." },
  { section: "Links", id: SETTING_IDS.pasteUrl, label: "Pasted web addresses", type: "select", options: [["ask", "Ask"], ["card", "Link card"], ["text", "Plain text"]], help: "What pasting a web address onto the canvas does." },
  { section: "Links", id: SETTING_IDS.pasteMultiline, label: "Paste several lines", type: "select", aliases: { each: "lines" }, options: [["ask", "Ask"], ["one", "As one text"], ["lines", "Each line its own text"]], help: "What pasting text with several lines does." },
  { section: "Embeds", id: SETTING_IDS.inlineDisplay, label: "Region refs inside text", type: "select", options: [["thumbnail", "Thumbnail"], ["link", "Link"]], help: "How a region ref shows when its block has other text." },
  { section: "Embeds", id: SETTING_IDS.figureHeight, label: "Image height (px)", type: "number", fallback: 280, min: 80, max: 1200, help: "Tallest a region image grows in a block." },
  { section: "Embeds", id: SETTING_IDS.thumbHeight, label: "Thumbnail height (px)", type: "number", fallback: 72, min: 24, max: 400, help: "Height of a region thumbnail inside text." },
  { section: "Embeds", id: SETTING_IDS.darkCrops, label: "Match dark theme", type: "checkbox", fallback: true, help: "Inverts region crops on a dark Roam theme." },
  { section: "Embeds", id: SETTING_IDS.showBacklinks, label: "Show backlinks on canvas", type: "checkbox", fallback: true, help: "A count beside each region or node that is referenced." },
  { section: "Embeds", id: SETTING_IDS.captionDisplay, label: "Caption under crops", type: "select", options: [["written", "When written"], ["always", "Always"], ["never", "Never"]], help: "When the caption under a crop is shown." },
  { section: "Embeds", id: SETTING_IDS.captionMode, label: "Caption mode", type: "select", options: [["auto", "Auto"], ["ask", "Ask"], ["none", "None"]], help: "How a new region gets its caption." },
  { section: "Embeds", id: SETTING_IDS.pinSize, label: "Pin size", type: "select", defaultIndex: 1, options: [["4", "4%"], ["8", "8%"], ["12", "12%"]], help: "Pin side as a percent of the image's shorter side." },
  { section: "Embeds", id: SETTING_IDS.numberPins, label: "Number pins", type: "checkbox", fallback: false, help: "Fills each new pin's caption with the next number." },
  { section: "Embeds", id: SETTING_IDS.embedWrap, label: "Wrap embedded text at (characters)", type: "number", fallback: 0, min: 0, max: 500, help: "0 keeps each line as written." },
  { section: "Embeds", id: SETTING_IDS.embedLimit, label: "Page embed length (characters)", type: "number", fallback: 200, min: 1, max: 2000, help: "How much of a page an embed shows before it is cut." },
  { section: "Embeds", id: SETTING_IDS.embedStripQuote, label: "Remove leading > from embedded text", type: "checkbox", fallback: false, help: "Drops the quote sign at the start of a line." },
  { section: "Embeds", id: SETTING_IDS.embedStripComments, label: "Hide comments in embedded text", type: "checkbox", fallback: true, help: "Drops %%...%%, <!-- ... --> and {{comment}} from embedded text." },
  { section: "Embeds", id: SETTING_IDS.embedTaskGlyphs, label: "Show TODO and DONE as checkboxes", type: "checkbox", fallback: true, help: "Shows a task as a checkbox in canvas text. The block keeps its task." },
  { section: "Embeds", id: SETTING_IDS.embedHoverBar, label: "Hover bar on drawing embeds", type: "checkbox", fallback: true, help: "Show, Lens, Quick look and Open over an embed on hover." },
  { section: "Embeds", id: SETTING_IDS.thumbRename, label: "Renaming a thumbnail frame", type: "select", options: [["always", "Rename the thumbnail too"], ["ask", "Ask first"], ["never", "Keep the old thumbnail"]], help: "What happens to a thumbnail when its frame is renamed." },
  { section: "Presenting", id: SETTING_IDS.printSize, label: "Print page size", type: "select", options: [["letter", "Letter"], ["a4", "A4"], ["16:9", "16:9 slide"]], help: "Page size used when printing slides." },
  { section: "Presenting", id: SETTING_IDS.printMargin, label: "Print margin (mm)", type: "number", fallback: 10, min: 0, max: 30, help: "White space around each printed page." },
  { section: "Presenting", id: SETTING_IDS.laserColor, label: "Laser pointer color", type: "color", help: "Colour of the pointer in a presentation." },
  { section: "Presenting", id: SETTING_IDS.laserDecay, label: "Laser fade (ms)", type: "number", fallback: 1000, min: 300, max: 3000, help: "How long the pointer mark takes to disappear." },
  { section: "Presenting", id: SETTING_IDS.laserLength, label: "Laser trail length", type: "select", defaultIndex: 1, options: [["short", "Short"], ["medium", "Medium"], ["long", "Long"]], help: "How long the pointer's tail is." },
  { section: "New drawings", id: SETTING_IDS.drawingName, label: "New drawing page name", type: "text", fallback: DEFAULT_DRAWING_NAME, help: "Title after Drawings/. Tokens: {date}, {page}, {n}." },
  { section: "New drawings", id: SETTING_IDS.defaultTemplate, label: "Default template for new drawings", type: "freetext", fallback: "", placeholder: "Blank", help: "A name from Plexus/Templates or a starter. Blank makes a blank drawing." },
  { section: "New drawings", id: SETTING_IDS.openMode, label: "Open drawings in", type: "select", options: [["edit", "Edit"], ["view", "View only"], ["zen", "Zen"]], help: "Edit, view only, or no toolbar." },
  { section: "New drawings", id: SETTING_IDS.penOnOpen, label: "Pen mode on open", type: "select", options: [["never", "Never"], ["touch", "On touch or pen devices"], ["always", "Always"]], help: "Starts a drawing with pen mode on. Your drawing is not changed." },
  { section: "New drawings", id: SETTING_IDS.offerFrameworks, label: "Offer frameworks on blank drawings", type: "checkbox", fallback: true, help: "A blank drawing offers a starting layout." },
  { section: "New drawings", id: SETTING_IDS.emptyWelcome, label: "Empty drawing welcome", type: "checkbox", fallback: true, help: "Shows the Plexus emblem, drawing rank and shortcuts on blank drawings." },
  { section: "New drawings", id: SETTING_IDS.cardHome, label: "New note cards go", type: "select", options: [["drawing", "Under the drawing"], ["notes", "Under the drawing's Notes"], ["page", "On the drawing's page"], ["daily", "On today's page"]], help: "Where the block behind a new note card is made." },
  { section: "New drawings", id: SETTING_IDS.cardBackTemplate, label: "Card back template", type: "freetext", fallback: "", placeholder: "Summary::\\nSource::\\nRelated::", help: "Blocks for a new card back. \\n starts a line, two spaces nest it." },
  { section: "Advanced", id: SETTING_IDS.mmTagColors, label: "Mind map tag colors", type: "freetext", fallback: "", placeholder: "urgent=#ffc9c9, done=#b2f2bb", help: "Node colour by #tag, for example urgent=#ffc9c9." },
  { section: "Advanced", id: SETTING_IDS.cardAltArrows, label: "Card Alt+arrows", type: "checkbox", fallback: true, help: "Selects the nearest card. Ignored while typing." },
  { section: "Advanced", id: SETTING_IDS.cardParent, label: "Card Shift+Tab", type: "checkbox", fallback: true, help: "Selects the parent card. Ignored while typing." },
  { section: "Advanced", id: SETTING_IDS.cardCopy, label: "Card copy link", type: "checkbox", fallback: true, help: "Copies the card's block link. Ignored while typing." },
  { section: "Advanced", id: SETTING_IDS.cardSidebar, label: "Card open in sidebar", type: "checkbox", fallback: true, help: "Opens the card block in the sidebar. Ignored while typing." },
  { section: "Advanced", id: SETTING_IDS.cardQuickLook, label: "Card quick look", type: "checkbox", fallback: true, help: "Opens a quick look at the card. Ignored while typing." },
  { section: "Advanced", id: SETTING_IDS.conflictAutoMerge, label: "Merge automatically when another window saves over my changes", type: "checkbox", fallback: false, help: "Merges both sets of changes right away without showing the banner." },
];

export const SETTING_FIELDS = FIELDS;

// Read-only. Native keys are listed only once measured (spec section 13); at present none are.
const NATIVE_SHORTCUTS = [["Back", "Alt+←"], ["Edit embed", "F2"]];

// The open section is remembered until Roam reloads. One section is open at a time; a filter shows every match.
let openSection = "Canvas";

export function openSettingsDialog({ doc, get = () => undefined, set = () => {}, onChanged = () => {}, onOpenShortcuts, zIndex = 100000, dark = false, mac } = {}) {
  const existing = open.get(doc);
  if (existing) {
    try { existing.focus(); } catch (error) { console.warn("[plexus] settings focus failed", error); }
    return existing.handle;
  }

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };

  const d = el("dialog", `plexus-portal plexus-settings${dark ? " plexus-settings--dark" : ""}`);
  const stop = (e) => e?.stopPropagation?.();
  for (const type of STOP_EVENTS) d.addEventListener(type, stop);

  const norm = (f, v) => {
    if (f.type === "number") return String(clampInt(v, f.fallback, f.min, f.max));
    if (f.type === "select") return selectValue(f, v);
    if (f.type === "text") return drawingNameOf(v);
    if (f.type === "freetext") return typeof v === "string" ? v : f.fallback;
    if (f.type === "color") return laserColorOf(v);
    return v == null ? f.fallback : !!v;
  };
  const stored = (f) => {
    let v;
    try { v = get(f.id); } catch { v = undefined; }
    return norm(f, v);
  };
  const defaultOf = (f) => norm(f, undefined);
  const current = (f, input) => {
    if (f.type === "number") return String(clampInt(input.value, f.fallback, f.min, f.max));
    if (f.type === "select") return selectValue(f, input.value);
    if (f.type === "text") return drawingNameOf(input.value);
    if (f.type === "freetext") return String(input.value ?? "");
    if (f.type === "color") return laserColorOf(input.value);
    return !!input.checked;
  };

  const inputs = [];
  const sections = [];
  d.append(el("div", "plexus-settings-title", "Plexus settings"));
  const filter = el("input", "plexus-settings-filter");
  filter.type = "search";
  filter.placeholder = "Filter settings";
  filter.setAttribute?.("aria-label", "Filter settings");
  d.append(filter);
  const body = el("div", "plexus-settings-body");
  d.append(body);

  const buildInput = (f) => {
    let input;
    if (f.type === "select") {
      input = el("select", "plexus-settings-input");
      for (const [value, text] of f.options) {
        const o = el("option", null, text);
        o.value = value;
        input.append(o);
      }
      input.value = stored(f);
    } else if (f.type === "text" || f.type === "freetext") {
      input = el("input", "plexus-settings-input");
      input.type = "text";
      if (f.placeholder) input.placeholder = f.placeholder;
      input.value = stored(f);
    } else if (f.type === "color") {
      input = el("input", "plexus-settings-input");
      input.type = "color";
      input.value = stored(f);
    } else if (f.type === "number") {
      input = el("input", "plexus-settings-input");
      input.type = "number";
      input.min = String(f.min);
      input.max = String(f.max);
      input.value = stored(f);
    } else {
      input = el("input", "plexus-settings-input");
      input.type = "checkbox";
      input.checked = stored(f);
    }
    input.setAttribute?.("data-setting", f.id);
    return input;
  };

  const changedCount = (section) => section.fields.reduce((n, [f, input]) => n + (current(f, input) === defaultOf(f) ? 0 : 1), 0);

  for (const name of SECTIONS) {
    const mine = FIELDS.filter((f) => f.section === name);
    if (!mine.length) continue;
    const wrap = el("div", "plexus-settings-sechead");
    const head = el("div", "plexus-settings-section", name);
    head.setAttribute?.("role", "button");
    head.setAttribute?.("tabindex", "0");
    const reset = el("button", "plexus-settings-reset", "Reset this section");
    reset.type = "button";
    const confirm = el("div", "plexus-settings-confirm");
    confirm.hidden = true;
    const confirmText = el("span", "plexus-settings-confirm-text");
    const yes = el("button", "plexus-settings-reset", "Reset");
    yes.type = "button";
    const no = el("button", "plexus-settings-reset", "Keep");
    no.type = "button";
    confirm.append(confirmText, yes, no);
    wrap.append(head, reset, confirm);
    body.append(wrap);
    const section = { name, wrap, head, reset, confirm, confirmText, yes, no, rows: [], fields: [] };
    sections.push(section);
    for (const f of mine) {
      const row = el("label", "plexus-settings-row");
      const text = el("span", "plexus-settings-text");
      const dot = el("span", "plexus-settings-dot");
      dot.setAttribute?.("aria-hidden", "true");
      dot.setAttribute?.("title", "Changed from the default");
      const label = el("span", "plexus-settings-label");
      label.append(dot);
      label.append(el("span", "plexus-settings-label-text", f.label));
      text.append(label);
      text.append(el("span", "plexus-settings-help", f.help));
      const input = buildInput(f);
      row.append(text, input);
      body.append(row);
      const entry = { row, haystack: `${name} ${f.label} ${f.help ?? ""}`.toLowerCase() };
      section.rows.push(entry);
      section.fields.push([f, input]);
      const refreshDot = () => { dot.hidden = current(f, input) === defaultOf(f); };
      refreshDot();
      inputs.push([f, input, refreshDot]);
      input.addEventListener("input", refreshDot);
      input.addEventListener("change", refreshDot);
    }
  }

  const isMac = mac ?? /mac|iphone|ipad/i.test(String(doc?.defaultView?.navigator?.platform ?? ""));
  const shortcutWrap = el("div", "plexus-settings-sechead plexus-settings-keys-head");
  const shortcutHead = el("div", "plexus-settings-section", "Shortcuts");
  const editShortcutsBtn = el("button", "plexus-settings-reset plexus-settings-edit-keys", "Keyboard shortcuts\u2026");
  editShortcutsBtn.type = "button";
  editShortcutsBtn.addEventListener("click", (e) => {
    e?.stopPropagation?.();
    try { onOpenShortcuts?.(); } catch (error) { console.warn("[plexus] open shortcuts failed", error); }
  });
  shortcutWrap.append(shortcutHead, editShortcutsBtn);
  body.append(shortcutWrap);
  const shortcutRows = [];
  const NATIVE_IDS = { Back: "back", "Edit embed": "edit-embed" };
  const readCustomKeys = () => {
    try { return parseCustomKeys(get(SETTING_IDS.customKeys)); } catch { return {}; }
  };
  const keyTextFor = (id, fallback) => {
    const overrides = readCustomKeys();
    if (Object.hasOwn(overrides, id)) return overrides[id] ? formatHotkey(overrides[id], { mac: isMac }) : "Off";
    return fallback;
  };
  const shortcutSpecs = [
    ...HOTKEYS.map((h) => ({ id: h.id, label: h.label, fallback: hotkeyFor(h.id, { mac: isMac }) })),
    ...NATIVE_SHORTCUTS.map(([label, keys]) => ({ id: NATIVE_IDS[label], label, fallback: keys })),
  ];
  for (const item of shortcutSpecs) {
    const keys = keyTextFor(item.id, item.fallback);
    const row = el("div", "plexus-settings-row plexus-settings-shortcut");
    const kbd = el("kbd", "plexus-settings-kbd", keys);
    row.append(el("span", "plexus-settings-label", item.label), kbd);
    body.append(row);
    shortcutRows.push({ item, row, kbd, haystack: `shortcuts keys ${item.label} ${keys}`.toLowerCase() });
  }
  const refreshShortcuts = () => {
    for (const entry of shortcutRows) {
      const keys = keyTextFor(entry.item.id, entry.item.fallback);
      entry.kbd.textContent = keys;
      entry.haystack = `shortcuts keys ${entry.item.label} ${keys}`.toLowerCase();
    }
  };
  const shortcutNote = el("div", "plexus-settings-note", "Change any key with Keyboard shortcuts… above. Mind map and Capture note work anywhere in Roam; the other keys work while a drawing is open.");
  body.append(shortcutNote);
  const empty = el("div", "plexus-settings-empty", "No settings match");
  empty.hidden = true;
  body.append(empty);

  // Narrows rows as you type; every word must appear in the section, label or help line.
  // With no words only the open section shows its rows.
  const applyFilter = () => {
    const words = String(filter.value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const show = (entry) => !words.length || words.every((w) => entry.haystack.includes(w));
    let any = false;
    for (const section of sections) {
      let count = 0;
      const folded = !words.length && section.name !== openSection;
      for (const entry of section.rows) {
        const ok = show(entry);
        entry.row.hidden = !ok || folded;
        if (ok) count++;
      }
      section.head.hidden = count === 0;
      section.wrap.hidden = count === 0;
      section.head.setAttribute?.("aria-expanded", String(!folded));
      section.reset.hidden = !!words.length || folded;
      if (words.length || folded) section.confirm.hidden = true;
      if (count) any = true;
    }
    let shortcutCount = 0;
    for (const entry of shortcutRows) {
      const ok = show(entry);
      entry.row.hidden = !ok;
      if (ok) shortcutCount++;
    }
    shortcutHead.hidden = shortcutCount === 0;
    shortcutWrap.hidden = shortcutCount === 0;
    shortcutNote.hidden = !!words.length;
    if (shortcutCount) any = true;
    empty.hidden = any;
  };
  filter.addEventListener("input", applyFilter);

  // Writes the fields that differ from the stored value; onChanged fires once after all writes settle.
  // `only` is one input, a list of inputs, or nothing for every field.
  const commit = (only) => {
    const wanted = only ? (Array.isArray(only) ? only : [only]) : null;
    const writes = [];
    for (const [f, input] of inputs) {
      if (wanted && !wanted.includes(input)) continue;
      try {
        const value = current(f, input);
        if (value === stored(f)) continue;
        writes.push(Promise.resolve(set(f.id, value)).catch((error) => console.warn("[plexus] settings write failed", f.id, error)));
      } catch (error) {
        console.warn("[plexus] settings write failed", f.id, error);
      }
    }
    if (!writes.length) return Promise.resolve();
    return Promise.all(writes).then(() => {
      try { onChanged(); } catch (error) { console.warn("[plexus] settings onChanged failed", error); }
    });
  };

  // A text or free-text field is committed on Close and Esc only, so a half-typed name is never saved.
  for (const [f, input] of inputs) if (f.type !== "text" && f.type !== "freetext") input.addEventListener("change", () => { if (f.type === "number") input.value = current(f, input); commit(input); });

  for (const section of sections) {
    const toggle = () => {
      openSection = openSection === section.name ? null : section.name;
      applyFilter();
    };
    section.head.addEventListener("click", toggle);
    section.head.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault?.();
      toggle();
    });
    section.reset.addEventListener("click", () => {
      const n = changedCount(section);
      section.confirmText.textContent = n
        ? `Put ${n} ${n === 1 ? "setting" : "settings"} in ${section.name} back to ${n === 1 ? "its default" : "their defaults"}?`
        : `Everything in ${section.name} is already at its default.`;
      section.yes.hidden = n === 0;
      section.confirm.hidden = false;
    });
    const { yes, no } = section;
    no.addEventListener("click", () => { section.confirm.hidden = true; });
    section.confirm.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault?.();
      section.confirm.hidden = true;
    });
    yes.addEventListener("click", () => {
      const touched = [];
      for (const [f, input] of section.fields) {
        const value = defaultOf(f);
        if (f.type === "checkbox") input.checked = value;
        else input.value = value;
        touched.push(input);
      }
      for (const [, input, refreshDot] of inputs) if (touched.includes(input)) refreshDot();
      section.confirm.hidden = true;
      commit(touched);
    });
  }
  applyFilter();

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    commit();
    open.delete(doc);
    for (const type of STOP_EVENTS) d.removeEventListener?.(type, stop);
    filter.removeEventListener?.("input", applyFilter);
    d.removeEventListener?.("cancel", close);
    d.removeEventListener?.("close", close);
    try { if (typeof d.close === "function") d.close(); } catch (error) { console.warn("[plexus] settings close failed", error); }
    d.remove?.();
  };

  const actions = el("div", "plexus-settings-actions");
  const closeButton = el("button", "plexus-toolbar-button", "Close");
  closeButton.type = "button";
  closeButton.addEventListener("click", close);
  actions.append(closeButton);
  d.append(actions);
  d.addEventListener("cancel", close);
  d.addEventListener("close", close);

  doc.body.append(d);
  if (typeof d.showModal === "function") d.showModal();
  else {
    d.setAttribute?.("open", "");
    if (d.style) d.style.zIndex = String(zIndex);
  }

  const handle = { close, refreshShortcuts };
  const focusFilter = () => { try { filter.focus?.(); } catch (error) { console.warn("[plexus] settings focus failed", error); } };
  focusFilter();
  open.set(doc, { handle, focus: focusFilter });
  return handle;
}
