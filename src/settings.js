import { CAPTION_DISPLAYS, parseOverrides, serializeOverrides, withOverride } from "./model/refdisplay.js";
import { FLIP_BACK_LABELS } from "./model/flip-draw.js";
import { formatKeySpec, parseCustomKeys, resolveKey, serializeCustomKeys } from "./model/keymap.js";

export const SETTING_IDS = Object.freeze({
  openInSidebar: "open-in-sidebar",
  figureHeight: "figure-height",
  thumbHeight: "thumb-height",
  inlineDisplay: "inline-display",
  darkCrops: "dark-crops",
  refOverrides: "ref-overrides",
  regionGalleries: "region-galleries",
  cacheOnDisk: "cache-on-disk",
  cacheLimitMb: "cache-limit-mb",
  showBacklinks: "show-backlinks",
  captionDisplay: "caption-display",
  captionMode: "caption-mode",
  pinSize: "pin-size",
  numberPins: "number-pins",
  debug: "debug",
  zoomCap: "zoom-cap",
  animation: "animation",
  regionLanding: "region-landing",
  pasteRefs: "paste-refs",
  cardHome: "card-home",
  drawingName: "drawing-name",
  defaultTemplate: "default-template",
  dockWidth: "dock-width",
  printSize: "print-size",
  printMargin: "print-margin",
  laserColor: "laser-color",
  laserDecay: "laser-decay",
  mmTagColors: "mm-tag-colors",
  themeFollow: "theme-follow",
  fitOnOpen: "fit-on-open",
  cardAltArrows: "card-alt-arrows",
  cardParent: "card-parent",
  cardCopy: "card-copy",
  cardSidebar: "card-sidebar",
  cardQuickLook: "card-quick-look",
  previewModifier: "preview-modifier",
  minimap: "minimap",
  compass: "compass",
  dblclickText: "dblclick-text",
  canvasMenu: "canvas-menu",
  wheelInvert: "wheel-invert",
  fitOnResize: "fit-on-resize",
  fsSidebarRoom: "fs-sidebar-room",
  zoomMin: "zoom-min",
  zoomMax: "zoom-max",
  dynamicStyle: "dynamic-style",
  laserLength: "laser-length",
  embedWrap: "embed-wrap",
  embedLimit: "embed-limit",
  embedStripQuote: "embed-strip-quote",
  embedStripComments: "embed-strip-comments",
  embedTaskGlyphs: "embed-task-glyphs",
  linkCtrlClick: "link-ctrl-click",
  linkDblClick: "link-dbl-click",
  linkLongPress: "link-long-press",
  linkTarget: "link-target",
  linkModShift: "link-mod-shift",
  linkModAlt: "link-mod-alt",
  linkModMeta: "link-mod-meta",
  dropModPlain: "drop-mod-plain",
  dropModShift: "drop-mod-shift",
  dropModAlt: "drop-mod-alt",
  thumbRename: "thumb-rename",
  openMode: "open-mode",
  pasteMultiline: "paste-multiline",
  autoShape: "auto-shape",
  selectionBar: "selection-bar",
  toolsDock: "tools-dock",
  toolsDockLayout: "tools-dock-layout",
  toolbarPins: "toolbar-pins",
  fitZoomMax: "fit-zoom-max",
  penOnOpen: "pen-on-open",
  offerFrameworks: "offer-frameworks",
  emptyWelcome: "empty-welcome",
  browseAssetGroups: "browse-asset-groups",
  browseInsertWidth: "browse-insert-width",
  canvasFind: "canvas-find",
  zoomStep: "zoom-step",
  gestureKeys: "gesture-keys",
  pasteUrl: "paste-url",
  markerFrames: "marker-frames",
  markerOnlyHidden: "marker-only-hidden",
  markerTitlesHidden: "marker-titles-hidden",
  toolbarLabels: "toolbar-labels",
  linkGlyphs: "link-glyphs",
  outlineMarks: "outline-marks",
  conflictGuard: "conflict-guard",
  conflictAutoMerge: "conflict-auto-merge",
  linkBrackets: "link-brackets",
  libraryTarget: "library-target",
  libraryButton: "library-button",
  mdImageDefaults: "md-image-defaults",
  embedHoverBar: "embed-hover-bar",
  texRenderer: "tex-renderer",
  customKeys: "custom-keys",
  duplicateNumbering: "duplicate-numbering",
  toolbarPens: "toolbar-pens",
  exportDefaults: "export-defaults",
  exportPair: "export-pair",
  exportFormat: "export-format",
  flipBack: "flip-back",
  exportBacks: "export-backs",
  liftKeepPhotos: "lift-keep-photos",
  cardAttribute: "card-attribute",
  cardBackTemplate: "card-back-template",
  midpointSnap: "midpoint-snap",
  penStabilizerPreview: "pen-stabilizer-preview",
  frameRendering: "frameRendering",
  fitOnResizeMode: "fit-on-resize-mode",
  inputDevice: "input-device",
  middleDragZoom: "middle-drag-zoom",
  rememberedChoices: "remembered-choices",
  figureWidth: "figure-width",
  cacheRetentionDays: "cache-retention-days",
  pasteCanvasAs: "paste-canvas-as",
  mindMapFoldKeepsNested: "mind-map-fold-keeps-nested",
  outlineHeadings: "outline-headings",
  outlineHeadingDepth: "outline-heading-depth",
  outlineTemplate: "outline-template",
  outlineEdgeLabels: "outline-edge-labels",
  outlineForkOrder: "outline-fork-order",
  outlineEmbeds: "outline-embeds",
  outlineAskOptions: "outline-ask-options",
  presentEditZoom: "present-edit-zoom",
  presentFade: "present-fade",
  printIncludeFrames: "print-include-frames",
  occlusionCardTemplate: "occlusion-card-template",
});

const DEFAULTS = Object.freeze({
  [SETTING_IDS.openInSidebar]: false,
  [SETTING_IDS.figureHeight]: "280",
  [SETTING_IDS.thumbHeight]: "72",
  [SETTING_IDS.inlineDisplay]: "thumbnail",
  [SETTING_IDS.darkCrops]: true,
  [SETTING_IDS.refOverrides]: "{}",
  [SETTING_IDS.regionGalleries]: "[]",
  [SETTING_IDS.cacheOnDisk]: true,
  [SETTING_IDS.cacheLimitMb]: "100",
  [SETTING_IDS.showBacklinks]: true,
  [SETTING_IDS.captionDisplay]: "written",
  [SETTING_IDS.captionMode]: "auto",
  [SETTING_IDS.pinSize]: "8",
  [SETTING_IDS.numberPins]: false,
  [SETTING_IDS.debug]: false,
  [SETTING_IDS.zoomCap]: "100",
  [SETTING_IDS.animation]: "system",
  [SETTING_IDS.regionLanding]: false,
  [SETTING_IDS.pasteRefs]: "text",
  [SETTING_IDS.cardHome]: "drawing",
  [SETTING_IDS.drawingName]: "Drawing {date}",
  [SETTING_IDS.defaultTemplate]: "",
  [SETTING_IDS.dockWidth]: "320",
  [SETTING_IDS.printSize]: "letter",
  [SETTING_IDS.printMargin]: "10",
  [SETTING_IDS.laserColor]: "#e03131",
  [SETTING_IDS.laserDecay]: "1000",
  [SETTING_IDS.mmTagColors]: "",
  [SETTING_IDS.themeFollow]: true,
  [SETTING_IDS.fitOnOpen]: false,
  [SETTING_IDS.cardAltArrows]: true,
  [SETTING_IDS.cardParent]: true,
  [SETTING_IDS.cardCopy]: true,
  [SETTING_IDS.cardSidebar]: true,
  [SETTING_IDS.cardQuickLook]: true,
  [SETTING_IDS.previewModifier]: false,
  [SETTING_IDS.minimap]: true,
  [SETTING_IDS.compass]: true,
  [SETTING_IDS.dblclickText]: true,
  [SETTING_IDS.canvasMenu]: true,
  [SETTING_IDS.wheelInvert]: false,
  [SETTING_IDS.fitOnResize]: false,
  [SETTING_IDS.fsSidebarRoom]: true,
  [SETTING_IDS.zoomMin]: "10",
  [SETTING_IDS.zoomMax]: "3000",
  [SETTING_IDS.dynamicStyle]: "none",
  [SETTING_IDS.laserLength]: "medium",
  [SETTING_IDS.embedWrap]: "0",
  [SETTING_IDS.embedLimit]: "200",
  [SETTING_IDS.embedStripQuote]: false,
  [SETTING_IDS.embedStripComments]: true,
  [SETTING_IDS.embedTaskGlyphs]: true,
  [SETTING_IDS.linkCtrlClick]: true,
  [SETTING_IDS.linkDblClick]: true,
  [SETTING_IDS.linkLongPress]: true,
  [SETTING_IDS.linkTarget]: "main",
  [SETTING_IDS.linkModShift]: "sidebar",
  [SETTING_IDS.linkModAlt]: "compass",
  [SETTING_IDS.linkModMeta]: "none",
  [SETTING_IDS.dropModPlain]: "embed",
  [SETTING_IDS.dropModShift]: "label",
  [SETTING_IDS.dropModAlt]: "link",
  [SETTING_IDS.thumbRename]: "always",
  [SETTING_IDS.openMode]: "edit",
  [SETTING_IDS.pasteMultiline]: "ask",
  [SETTING_IDS.autoShape]: false,
  [SETTING_IDS.selectionBar]: true,
  [SETTING_IDS.toolsDock]: "auto",
  [SETTING_IDS.toolsDockLayout]: "island",
  [SETTING_IDS.toolbarPins]: "[]",
  [SETTING_IDS.fitZoomMax]: "100",
  [SETTING_IDS.penOnOpen]: "never",
  [SETTING_IDS.offerFrameworks]: true,
  [SETTING_IDS.emptyWelcome]: true,
  [SETTING_IDS.browseAssetGroups]: "",
  [SETTING_IDS.browseInsertWidth]: "0",
  [SETTING_IDS.canvasFind]: true,
  [SETTING_IDS.zoomStep]: "",
  [SETTING_IDS.gestureKeys]: "{}",
  [SETTING_IDS.pasteUrl]: "ask",
  [SETTING_IDS.markerFrames]: true,
  [SETTING_IDS.markerOnlyHidden]: false,
  [SETTING_IDS.markerTitlesHidden]: false,
  [SETTING_IDS.toolbarLabels]: "under",
  [SETTING_IDS.linkGlyphs]: true,
  [SETTING_IDS.outlineMarks]: true,
  [SETTING_IDS.conflictGuard]: true,
  [SETTING_IDS.conflictAutoMerge]: false,
  [SETTING_IDS.linkBrackets]: "show",
  [SETTING_IDS.libraryTarget]: "auto",
  [SETTING_IDS.libraryButton]: "Plexus library",
  [SETTING_IDS.mdImageDefaults]: "{}",
  [SETTING_IDS.embedHoverBar]: true,
  [SETTING_IDS.texRenderer]: "roam",
  [SETTING_IDS.customKeys]: "{}",
  [SETTING_IDS.duplicateNumbering]: true,
  [SETTING_IDS.toolbarPens]: "fine,pen,marker",
  [SETTING_IDS.exportDefaults]: "{}",
  [SETTING_IDS.exportPair]: false,
  [SETTING_IDS.exportFormat]: "png",
  [SETTING_IDS.flipBack]: "Notes block",
  [SETTING_IDS.exportBacks]: false,
  [SETTING_IDS.liftKeepPhotos]: true,
  [SETTING_IDS.cardAttribute]: "",
  [SETTING_IDS.cardBackTemplate]: "",
  [SETTING_IDS.midpointSnap]: false,
  [SETTING_IDS.penStabilizerPreview]: true,
  [SETTING_IDS.frameRendering]: "",
  [SETTING_IDS.fitOnResizeMode]: "",
  [SETTING_IDS.inputDevice]: "trackpad",
  [SETTING_IDS.middleDragZoom]: false,
  [SETTING_IDS.rememberedChoices]: "{}",
  [SETTING_IDS.figureWidth]: "0",
  [SETTING_IDS.cacheRetentionDays]: "0",
  [SETTING_IDS.pasteCanvasAs]: "text",
  [SETTING_IDS.mindMapFoldKeepsNested]: false,
  [SETTING_IDS.outlineHeadings]: "off",
  [SETTING_IDS.outlineHeadingDepth]: "2",
  [SETTING_IDS.outlineTemplate]: "{{text}}",
  [SETTING_IDS.outlineEdgeLabels]: "off",
  [SETTING_IDS.outlineForkOrder]: "reading",
  [SETTING_IDS.outlineEmbeds]: false,
  [SETTING_IDS.outlineAskOptions]: true,
  [SETTING_IDS.presentEditZoom]: "keep",
  [SETTING_IDS.presentFade]: "0",
  [SETTING_IDS.printIncludeFrames]: "",
  [SETTING_IDS.occlusionCardTemplate]: "{{question}} {{tag}}",
});

export const CAPTION_MODES = Object.freeze(["auto", "ask", "none"]);
export const PIN_SIZES = Object.freeze([4, 8, 12]);
export const ZOOM_CAPS = Object.freeze(["100", "150", "200"]);
export const ANIMATIONS = Object.freeze(["system", "on", "off"]);
export const PASTE_REFS = Object.freeze(["text", "embed", "link"]);
export const CARD_HOMES = Object.freeze(["drawing", "notes", "page", "daily"]);
export const DEFAULT_DRAWING_NAME = "Drawing {date}";
export const PRINT_SIZES = Object.freeze(["letter", "a4", "16:9"]);
export const DEFAULT_LASER_COLOR = "#e03131";
export const DYNAMIC_STYLES = Object.freeze(["none", "colourful", "grey"]);
export const LASER_LENGTHS = Object.freeze(["short", "medium", "long"]);
export const LINK_TARGETS = Object.freeze(["main", "sidebar"]);
export const LINK_MOD_ACTIONS = Object.freeze(["main", "sidebar", "compass", "region", "none"]);
export const DROP_MOD_ACTIONS = Object.freeze(["embed", "link", "label"]);
export const THUMB_RENAMES = Object.freeze(["always", "ask", "never"]);
export const OPEN_MODES = Object.freeze(["edit", "view", "zen"]);
export const PASTE_MULTILINES = Object.freeze(["ask", "one", "lines"]);
export const PEN_ON_OPEN = Object.freeze(["never", "touch", "always"]);
export const TOOLS_DOCKS = Object.freeze(["auto", "always", "off"]);
export const TOOLS_DOCK_LAYOUTS = Object.freeze(["island", "rail", "grid"]);
export const PASTE_URLS = Object.freeze(["ask", "card", "text"]);
export const TOOLBAR_LABELS = Object.freeze(["under", "icons", "names"]);
export const LINK_BRACKETS = Object.freeze(["show", "hide"]);
export const TEX_RENDERERS = Object.freeze(["roam", "extras"]);
export const LIBRARY_BUTTONS = Object.freeze(["Plexus library", "Excalidraw library"]);

// Where "Add selection to library" puts shapes: auto (the one graph library, else ask), ask, This device, or a library name.
export const libraryTargetOf = (value) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return text || "auto";
};

// Alt+Shift only, never a single letter. Roam registers these as command-palette default hotkeys.
export const HOTKEYS = Object.freeze([
  Object.freeze({ id: "region", spec: "alt-shift-r", label: "Create region from selection" }),
  Object.freeze({ id: "image", spec: "alt-shift-i", label: "Create image region" }),
  Object.freeze({ id: "present", spec: "alt-shift-p", label: "Present open drawing" }),
  Object.freeze({ id: "mindmap", spec: "alt-shift-m", label: "Mind map" }),
  Object.freeze({ id: "embed", spec: "alt-shift-e", label: "Embed page or block" }),
  Object.freeze({ id: "note", spec: "alt-shift-n", label: "New note card" }),
  Object.freeze({ id: "dock", spec: "alt-shift-o", label: "Outline dock" }),
  Object.freeze({ id: "capture", spec: "alt-shift-c", label: "Capture note" }),
  Object.freeze({ id: "flip", spec: "alt-shift-f", label: "Flip" }),
]);

// Excalidraw's own kbd wording: "Shift+Alt+R", and "Shift+Option+R" on macOS.
export function formatHotkey(spec, { mac = false } = {}) {
  const formatted = formatKeySpec(spec, { mac });
  if (formatted) return formatted;
  const parts = String(spec ?? "").split("-").filter(Boolean);
  const mods = [];
  let key = "";
  for (const part of parts) {
    const p = part.toLowerCase();
    if (p === "ctrl" || p === "control") mods.push("Ctrl");
    else if (p === "meta" || p === "cmd" || p === "mod") mods.push(mac ? "Cmd" : "Ctrl");
    else if (p === "shift") mods.push("Shift");
    else if (p === "alt" || p === "option") mods.push(mac ? "Option" : "Alt");
    else key = part.length === 1 ? part.toUpperCase() : part;
  }
  const order = ["Ctrl", "Cmd", "Shift", "Alt", "Option"];
  mods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...new Set(mods), key].filter(Boolean).join("+");
}

export function hotkeyFor(id, opts) {
  const overrides = opts?.overrides ?? (opts?.customKeys !== undefined ? parseCustomKeys(opts.customKeys) : null);
  if (overrides) {
    const spec = resolveKey(id, overrides);
    return spec ? formatHotkey(spec, opts) : "";
  }
  const spec = resolveKey(id, null);
  if (spec) return formatHotkey(spec, opts);
  const h = HOTKEYS.find((x) => x.id === id);
  return h ? formatHotkey(h.spec, opts) : "";
}

export const customKeysOf = (value) => serializeCustomKeys(parseCustomKeys(value));

const TOOLBAR_LABELS_MIGRATED = "toolbar-labels-under-v1";

export async function initializeSettings(extensionAPI) {
  if (extensionAPI.settings.canSet === false) return;
  for (const [id, value] of Object.entries(DEFAULTS)) {
    if (extensionAPI.settings.get(id) == null) await extensionAPI.settings.set(id, value);
  }
  // 0.44: labels under the toolbar icons became the default. Earlier versions wrote "icons" as the stored default on
  // first load, so switch that once; a later choice of "icons" sticks.
  if (extensionAPI.settings.get(TOOLBAR_LABELS_MIGRATED) == null) {
    if (extensionAPI.settings.get(SETTING_IDS.toolbarLabels) === "icons") await extensionAPI.settings.set(SETTING_IDS.toolbarLabels, "under");
    await extensionAPI.settings.set(TOOLBAR_LABELS_MIGRATED, true);
  }
}

export function createSettingsPanel({ onChange } = {}) {
  const wrap = (action) => ({
    ...action,
    onChange: () => {
      try { onChange?.(); } catch (error) { console.warn("[plexus] settings onChange failed", error); }
    },
  });
  return {
    tabTitle: "Plexus",
    settings: [
      { id: SETTING_IDS.openInSidebar, name: "Open regions in sidebar", description: "Clicking a region crop opens the drawing in the right sidebar.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.figureHeight, name: "Image height (px)", description: "Maximum height of a region shown as an image.", action: wrap({ type: "input", placeholder: "280" }) },
      { id: SETTING_IDS.figureWidth, name: "Image width (px)", description: "Maximum width of a region shown as an image (0 = automatic, or 80 to 4000).", action: wrap({ type: "input", placeholder: "0" }) },
      { id: SETTING_IDS.thumbHeight, name: "Thumbnail height (px)", description: "Height of a region shown as a thumbnail inside text.", action: wrap({ type: "input", placeholder: "72" }) },
      { id: SETTING_IDS.inlineDisplay, name: "Region refs inside text", description: "How a region ref that shares a block with other text is shown.", action: wrap({ type: "select", items: ["thumbnail", "link"] }) },
      { id: SETTING_IDS.darkCrops, name: "Match dark theme", description: "Invert region crops on a dark Roam theme.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.cacheOnDisk, name: "Cache crops on disk", description: "Store rendered crops in IndexedDB. Ignored on encrypted graphs.", action: { type: "switch" } },
      { id: SETTING_IDS.cacheLimitMb, name: "Cache limit (MB)", description: "Maximum size of the on-disk crop cache.", action: { type: "input", placeholder: "100" } },
      { id: SETTING_IDS.cacheRetentionDays, name: "Cache retention (days)", description: "Drop unused cached crops after this many days (0 = no time limit).", action: { type: "input", placeholder: "0" } },
      { id: SETTING_IDS.showBacklinks, name: "Show backlinks on canvas", description: "Show a reference count beside each region or mind-map node that is referenced elsewhere in Roam.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.captionDisplay, name: "Caption under crops", description: "written: show a region's stored caption when it has one. always: also show a derived label when it has none. never: hide captions. Per-ref override: Plexus: Hide caption / Show caption.", action: wrap({ type: "select", items: ["written", "always", "never"] }) },
      { id: SETTING_IDS.captionMode, name: "Caption mode", description: "auto: fill a new region's caption from its text and source blocks. ask: prompt for it. none: stores no words; links to source blocks are still stored.", action: { type: "select", items: ["auto", "ask", "none"] } },
      { id: SETTING_IDS.pinSize, name: "Pin size (%)", description: "Side of a pin dropped by clicking an image, as a percent of the image's shorter side.", action: { type: "select", items: ["4", "8", "12"] } },
      { id: SETTING_IDS.numberPins, name: "Number pins", description: "Pre-fill each new pin's caption with the next number on that image.", action: { type: "switch" } },
      { id: SETTING_IDS.zoomCap, name: "Zoom limit (%)", description: "Highest zoom when Plexus moves the view to a region.", action: { type: "select", items: ["100", "150", "200"] } },
      { id: SETTING_IDS.animation, name: "Animation", description: "system: follow the operating system's reduced-motion setting. on: always animate. off: never animate.", action: { type: "select", items: ["system", "on", "off"] } },
      { id: SETTING_IDS.regionLanding, name: "Open region links in the drawing", description: "Opening a region's own page link (for example from a shared URL) opens the drawing zoomed to that region.", action: { type: "switch" } },
      { id: SETTING_IDS.pasteRefs, name: "Paste refs as", description: "What pasting a single ((block)) or [[page]] ref onto the canvas does. text: Excalidraw's normal paste. embed: a live embed. link: a text node linked to the ref. Shift+Ctrl+V always pastes plain text.", action: wrap({ type: "select", items: ["text", "embed", "link"] }) },
      { id: SETTING_IDS.cardHome, name: "New note cards go", description: "Where the block behind a new note card is created. drawing: a collapsed container under the drawing. notes: under the drawing's Notes block. page: the last block of the drawing's page. daily: today's daily page.", action: { type: "select", items: ["drawing", "notes", "page", "daily"] } },
      { id: SETTING_IDS.defaultTemplate, name: "Default template for new drawings", description: "A template name from Plexus/Templates, or a starter name. Blank makes a blank drawing.", action: { type: "input", placeholder: "" } },
      { id: SETTING_IDS.drawingName, name: "New drawing page name", description: "Title of a page made by New drawing on a page, after Drawings/. Tokens: {date}, {page}, {n}.", action: { type: "input", placeholder: DEFAULT_DRAWING_NAME } },
      { id: SETTING_IDS.mmTagColors, name: "Mind map tag colors", description: "Node fill by #tag, for example urgent=#ffc9c9, done=#b2f2bb. The first matching tag in a node's text sets its color. Applies at each map's next redraw.", action: { type: "input", placeholder: "urgent=#ffc9c9, done=#b2f2bb" } },
      { id: SETTING_IDS.themeFollow, name: "Canvas theme follows Roam", description: "A full-screen drawing opens dark when Roam is dark, and light when Roam is light.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.dblclickText, name: "Double-click empty canvas adds text", description: "Off leaves a double-click on empty canvas alone. Double-clicking a shape still edits its text.", action: { type: "switch" } },
      { id: SETTING_IDS.canvasMenu, name: "Show the canvas right-click menu", description: "Off hides Excalidraw's right-click menu on the canvas. Plexus commands stay in the command list.", action: { type: "switch" } },
      { id: SETTING_IDS.wheelInvert, name: "Reverse zoom direction", description: "Reverses Ctrl or Cmd plus wheel zoom, and trackpad pinch.", action: { type: "switch" } },
      { id: SETTING_IDS.fitOnOpen, name: "Fit drawing when it opens", description: "Zoom to show every element when a drawing opens full-screen.", action: { type: "switch" } },
      { id: SETTING_IDS.fitOnResize, name: "Fit drawing when the window resizes", description: "Refits after the drawing's area changes size, unless you have panned or zoomed since.", action: { type: "switch" } },
      { id: SETTING_IDS.fsSidebarRoom, name: "Full screen leaves room for the right sidebar", description: "A full-screen drawing stops at the right sidebar while it is open, so the AI chat stays visible and usable.", action: { type: "switch" } },
      { id: SETTING_IDS.zoomMin, name: "Smallest zoom (%)", description: "Lowest zoom allowed, 10 to 100.", action: { type: "input", placeholder: "10" } },
      { id: SETTING_IDS.zoomMax, name: "Largest zoom (%)", description: "Highest zoom allowed, 100 to 3000.", action: { type: "input", placeholder: "3000" } },
      { id: SETTING_IDS.dynamicStyle, name: "Tint the toolbar from the canvas colour", description: "none: leave the toolbar alone. colourful: take the canvas hue. grey: take only its lightness.", action: { type: "select", items: ["none", "colourful", "grey"] } },
      { id: SETTING_IDS.toolbarLabels, name: "Toolbar buttons", description: "under: small label under each icon. icons: icons only, with the name on hover. names: icons with their names beside them.", action: { type: "select", items: ["under", "icons", "names"] } },
      { id: SETTING_IDS.outlineMarks, name: "Show drawing marks in the outline", description: "A small mark after a block or page title that a drawing shows as a card. Click it to open that drawing at the card.", action: { type: "switch" } },
      { id: SETTING_IDS.conflictGuard, name: "Warn when another window saves over my changes", description: "While a drawing is open, notice when another window or device saves it and replaces edits you just made, and offer to bring them back.", action: { type: "switch" } },
      { id: SETTING_IDS.conflictAutoMerge, name: "Merge automatically when another window saves over my changes", description: "Merges both sets of changes right away without showing the banner, and shows a toast with Undo.", action: { type: "switch" } },
      { id: SETTING_IDS.linkGlyphs, name: "Mark linked shapes", description: "A small mark beside shapes and text that link to a page, a block or a web address.", action: { type: "switch" } },
      { id: SETTING_IDS.linkBrackets, name: "Link brackets in canvas text", description: "show: [[Page]] as written. hide: Page, without the brackets, on the canvas, in exports and in the thumbnail. Editing a text shows them; links keep working.", action: { type: "select", items: ["show", "hide"] } },
      { id: SETTING_IDS.flipBack, name: "Drawing back shows", description: "What Flip drawing turns over to. Notes block: the blocks under the drawing's Notes child. All children of the drawing block: every block under the drawing except the ones Plexus keeps for itself.", action: wrap({ type: "select", items: [...FLIP_BACK_LABELS] }) },
      { id: SETTING_IDS.exportBacks, name: "Include backs in exports", description: "Numbers each card that has a back and adds a Notes section after the picture, the printed pages and the outline. The export and print dialogs start from this and can change it for one export.", action: { type: "switch" } },
      { id: SETTING_IDS.liftKeepPhotos, name: "Keep lifted photos", description: "After Lift a photo, uploads the photo and adds it as a child of the sheet's print record, so you can look at what was lifted. Off: the photo is not kept.", action: { type: "switch" } },
      { id: SETTING_IDS.cardAttribute, name: "Card attribute", description: "An attribute name, for example Status. A card whose back has that attribute shows its first value in a small chip at the bottom left. Empty: no chip.", action: wrap({ type: "input", placeholder: "Status" }) },
      { id: SETTING_IDS.cardBackTemplate, name: "Card back template", description: "Blocks added inside each new card back when a shape or card gets its first note. Separate lines with \\n; two spaces at the start of a line nest it under the line above. Roam syntax such as Summary::, [[Page]] or {{[[TODO]]}} is kept; a drawing macro is left out. Blank adds none.", action: { type: "input", placeholder: "Summary::\\nSource::\\nRelated::" } },
      { id: SETTING_IDS.texRenderer, name: "Formula renderer", description: "roam: Roam's own KaTeX, no extra extension. extras: Plexus Extras (MathJax, preamble) when it is installed.", action: { type: "select", items: ["roam", "extras"] } },
      { id: SETTING_IDS.libraryButton, name: "Library button opens", description: "Plexus library: the docked Plexus library tab (synced with the graph). Excalidraw library: Excalidraw's built-in sidebar (this computer only).", action: wrap({ type: "select", items: ["Plexus library", "Excalidraw library"] }) },
      { id: SETTING_IDS.libraryTarget, name: "Add to library puts shapes in", description: "auto: the graph library when there is only one, else ask. ask: choose each time. This device: this computer only. Or a library name.", action: { type: "input", placeholder: "auto" } },
      { id: SETTING_IDS.selectionBar, name: "Show the selection bar", description: "A small bar of quick actions above a selection.", action: { type: "switch" } },
      { id: SETTING_IDS.toolsDock, name: "Show the tools panel", description: "auto: when a command is pinned. always: every drawing. off: never.", action: { type: "select", items: ["auto", "always", "off"] } },
      { id: SETTING_IDS.toolsDockLayout, name: "Tools panel layout", description: "island: floating panel. rail: slim right strip with 5-column Tools grid popout. grid: standalone 5-column Utility / Export / Insert icon grid.", action: { type: "select", items: ["island", "rail", "grid"] } },
      { id: SETTING_IDS.browseAssetGroups, name: "Browse asset groups", description: "Custom Browse filter groups separated by \\n: Name = #tag, Page/*, Attr:: value, or /regex/.", action: { type: "input", placeholder: "Icons = Icons/*\\nDiagrams = #diagram" } },
      { id: SETTING_IDS.browseInsertWidth, name: "Browse insert width (px)", description: "Default target width in pixels for inserted Browse icons and shapes (0 = native size).", action: { type: "input", placeholder: "0" } },
      { id: SETTING_IDS.linkCtrlClick, name: "Ctrl/Cmd-click opens a link", description: "Ctrl or Cmd plus click on a canvas link opens it.", action: { type: "switch" } },
      { id: SETTING_IDS.linkDblClick, name: "Double-click opens a link", description: "Double-click on a linked element opens the link.", action: { type: "switch" } },
      { id: SETTING_IDS.linkLongPress, name: "Long press opens a link", description: "Press and hold on a linked element opens the link.", action: { type: "switch" } },
      { id: SETTING_IDS.linkTarget, name: "Open links in", description: "main: the main window. sidebar: the right sidebar.", action: { type: "select", items: ["main", "sidebar"] } },
      { id: SETTING_IDS.linkModShift, name: "Shift-click on a link", description: "main: main window. sidebar: right sidebar. compass: Compass. region: the region. none: no change.", action: { type: "select", items: ["sidebar", "main", "compass", "region", "none"] } },
      { id: SETTING_IDS.linkModAlt, name: "Alt-click on a link", description: "main: main window. sidebar: right sidebar. compass: Compass. region: the region. none: no change.", action: { type: "select", items: ["compass", "main", "sidebar", "region", "none"] } },
      { id: SETTING_IDS.linkModMeta, name: "Ctrl/Cmd-click on a link", description: "main: main window. sidebar: right sidebar. compass: Compass. region: the region. none: no change.", action: { type: "select", items: ["none", "main", "sidebar", "compass", "region"] } },
      { id: SETTING_IDS.dropModPlain, name: "Dropping a block or page makes", description: "What a drop onto the canvas makes with no modifier key.", action: { type: "select", items: ["embed", "link", "label"] } },
      { id: SETTING_IDS.dropModShift, name: "Shift-drop makes", description: "What a drop makes while Shift is held.", action: { type: "select", items: ["label", "embed", "link"] } },
      { id: SETTING_IDS.dropModAlt, name: "Alt-drop makes", description: "What a drop makes while Alt is held.", action: { type: "select", items: ["link", "embed", "label"] } },
      { id: SETTING_IDS.embedWrap, name: "Wrap embedded text at (characters)", description: "0 keeps each line as written.", action: { type: "input", placeholder: "0" } },
      { id: SETTING_IDS.embedLimit, name: "Page embed length (characters)", description: "How much of a page an embed shows before it is cut.", action: { type: "input", placeholder: "200" } },
      { id: SETTING_IDS.embedStripQuote, name: "Remove leading > from embedded text", description: "Drops the quote sign at the start of an embedded line.", action: { type: "switch" } },
      { id: SETTING_IDS.embedStripComments, name: "Hide comments in embedded text", description: "Drops %%...%%, <!-- ... --> and {{comment}} from embedded text. Nothing is changed in the block.", action: { type: "switch" } },
      { id: SETTING_IDS.embedTaskGlyphs, name: "Show TODO and DONE as checkboxes", description: "Shows a task as a checkbox glyph in canvas text and embedded text. The block keeps its task.", action: { type: "switch" } },
      { id: SETTING_IDS.embedHoverBar, name: "Hover bar on drawing embeds", description: "A small bar of actions (Show, Lens, Quick look, Open) over a drawing or region embed on hover. Alt+scroll still opens the lens.", action: { type: "switch" } },
      { id: SETTING_IDS.thumbRename, name: "Renaming a thumbnail frame", description: "always: the thumbnail follows the new name. ask: prompt first. never: keep the old thumbnail.", action: { type: "select", items: ["always", "ask", "never"] } },
      { id: SETTING_IDS.laserLength, name: "Laser trail length", description: "How long the presenter laser trail is.", action: { type: "select", items: ["short", "medium", "long"] } },
      { id: SETTING_IDS.openMode, name: "Open drawings in", description: "edit: normal. view: read-only. zen: no toolbar.", action: { type: "select", items: ["edit", "view", "zen"] } },
      { id: SETTING_IDS.pasteMultiline, name: "Paste several lines", description: "ask: choose each time. one: one text. lines: each line its own text.", action: { type: "select", items: ["ask", "one", "lines"] } },
      { id: SETTING_IDS.fitZoomMax, name: "Fit zoom limit (%)", description: "Highest zoom when a drawing is fitted to its contents, 10 to 3000.", action: { type: "input", placeholder: "100" } },
      { id: SETTING_IDS.penOnOpen, name: "Pen mode on open", description: "never: leave it off. touch: on when the device has a pen or touch screen. always: on for every drawing.", action: { type: "select", items: ["never", "touch", "always"] } },
      { id: SETTING_IDS.offerFrameworks, name: "Offer frameworks on blank drawings", description: "A new empty drawing offers a starting layout.", action: { type: "switch" } },
      { id: SETTING_IDS.emptyWelcome, name: "Empty drawing welcome", description: "Shows the Plexus emblem, drawing rank and quick shortcuts when a drawing opens blank.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.canvasFind, name: "Cmd/Ctrl+F searches the canvas", description: "Off leaves the key to Roam and the browser.", action: { type: "switch" } },
      { id: SETTING_IDS.zoomStep, name: "Wheel zoom step (%)", description: "How much one wheel notch zooms. Blank keeps the native step.", action: { type: "input", placeholder: "" } },
      { id: SETTING_IDS.pasteUrl, name: "Pasted web addresses", description: "ask: choose each time. card: a link card. text: plain text.", action: { type: "select", items: ["ask", "card", "text"] } },
      { id: SETTING_IDS.autoShape, name: "Turn rough shapes into clean ones", description: "A freehand shape is redrawn as a clean one when you lift the pen.", action: { type: "switch" } },
      { id: SETTING_IDS.duplicateNumbering, name: "Duplicate continues numbers", description: "Duplicating a text or shape starting with a list marker (1., a), Step 1) advances the copy.", action: { type: "switch" } },
      { id: SETTING_IDS.debug, name: "Debug logging", description: "Log Plexus diagnostics to the console.", action: { type: "switch" } },
      { id: SETTING_IDS.cardAltArrows, name: "Card Alt+arrows", description: "Selects the nearest card. Does nothing while editing text, and does nothing when the selection is not one card anchor.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.cardParent, name: "Card Shift+Tab", description: "Selects the parent card. Does nothing while editing text, and does nothing when the selection is not one card anchor.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.cardCopy, name: "Card copy link", description: "Copies the card's block link. Does nothing while editing text, and does nothing when the selection is not one card anchor.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.cardSidebar, name: "Card open in sidebar", description: "Opens the card block in the sidebar. Does nothing while editing text, and does nothing when the selection is not one card anchor.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.cardQuickLook, name: "Card quick look", description: "Opens a quick look of the card. Does nothing while editing text, and does nothing when the selection is not one card anchor.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.toolbarPens, name: "Pens on the toolbar", description: "Pen ids shown as pen slots on the bottom toolbar, separated by commas, up to 5. Blank shows none. Built-in ids: fine, pen, marker, brush, pencil, highlighter.", action: { type: "input", placeholder: "fine,pen,marker" } },
      { id: SETTING_IDS.exportPair, name: "Keep export image as a light and dark pair", description: "Keep export image writes two pictures on close, one light and one dark, instead of one.", action: { type: "switch" } },
      { id: SETTING_IDS.exportFormat, name: "Keep export image as", description: "The kind of picture Keep export image writes: png, svg, or both.", action: { type: "select", items: ["png", "svg", "both"] } },
      { id: SETTING_IDS.midpointSnap, name: "Snap arrows to shape midpoints", description: "After an arrow is bound to a shape, snap its end onto the middle of the face it approaches from.", action: { type: "switch" } },
      { id: SETTING_IDS.penStabilizerPreview, name: "Pen stabilizer preview", description: "Show a live steadied path while drawing with a pen whose Steadiness is above 0.", action: { type: "switch" } },
      { id: SETTING_IDS.inputDevice, name: "Scroll wheel input device", description: "trackpad: wheel scrolls. mouse: wheel zooms. auto: detect each scroll.", action: { type: "select", items: ["trackpad", "mouse", "auto"] } },
      { id: SETTING_IDS.middleDragZoom, name: "Middle-button drag zooms", description: "Dragging vertically with the middle mouse button zooms the canvas instead of panning.", action: { type: "switch" } },
      { id: SETTING_IDS.pasteCanvasAs, name: "Paste canvas shapes into Roam as", description: "text: paste shape labels as bullets. link: paste a ((region)) link to the copied shapes.", action: { type: "select", items: ["text", "link"] } },
      { id: SETTING_IDS.mindMapFoldKeepsNested, name: "Mind map level fold keeps inner folds", description: "When folding a mind map to a level, leave deeper folded branches closed instead of resetting them.", action: { type: "switch" } },
      { id: SETTING_IDS.occlusionCardTemplate, name: "Occlusion flashcard template", description: "Template for image occlusion cards. Must include {{question}}; also supports {{answer}}, {{label}}, {{tag}}.", action: { type: "input", placeholder: "{{question}} {{tag}}" } },
      { id: SETTING_IDS.previewModifier, name: "Preview links only while holding Ctrl/Cmd", description: "Show a link preview only while Ctrl or Cmd is held. Off keeps the preview after a short hover.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.minimap, name: "Minimap", description: "Show a corner map on a large drawing. Click or drag it to pan.", action: wrap({ type: "switch" }) },
      { id: SETTING_IDS.compass, name: "Compass", description: "Show in Compass from the command list, and with Alt held on a canvas link. Off hides the command, the chooser buttons, and the Alt click.", action: wrap({ type: "switch" }) },
    ],
  };
}

const clampNumber = (value, fallback, min, max) => {
  const n = Number(value);
  const base = value == null || (typeof value === "string" && value.trim() === "") || !Number.isFinite(n) ? fallback : n;
  return Math.round(Math.min(max, Math.max(min, base)));
};

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

// Wheel step in percent: blank keeps the native step, otherwise 1 to 50.
export const zoomStepOf = (value) => {
  if (value == null || (typeof value === "string" && value.trim() === "")) return "";
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(Math.round(Math.min(50, Math.max(1, n)))) : "";
};

export const gestureKeysOf = (value) => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? JSON.stringify(parsed) : "{}";
  } catch {
    return "{}";
  }
};

const on = (value) => value !== false && value !== "false";
const onlyTrue = (value) => value === true || value === "true";

export const toolbarPinsOf = (value) => {
  try {
    return Array.isArray(JSON.parse(value)) ? String(value) : "[]";
  } catch {
    return "[]";
  }
};

export const drawingNameOf = (value) => (typeof value === "string" && value.trim() ? value : DEFAULT_DRAWING_NAME);

export const laserColorOf = (value) => (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : DEFAULT_LASER_COLOR);

// "urgent=#ffc9c9, #done=#b2f2bb" -> Map(lowercase tag -> colour). Only #rgb and #rrggbb colours are kept.
export function parseTagColors(raw) {
  const map = new Map();
  if (typeof raw !== "string") return map;
  for (const part of raw.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const tag = part.slice(0, eq).trim().replace(/^#/, "").toLowerCase();
    const colour = part.slice(eq + 1).trim();
    if (tag && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour)) map.set(tag, colour);
  }
  return map;
}

let overridesMemo = { raw: undefined, value: null };
function memoOverrides(raw) {
  if (overridesMemo.value && overridesMemo.raw === raw) return overridesMemo.value;
  const value = Object.freeze(parseOverrides(raw));
  overridesMemo = { raw, value };
  return value;
}

export function readSettings(extensionAPI) {
  const get = (id) => {
    const value = extensionAPI.settings.get(id);
    return value == null ? DEFAULTS[id] : value;
  };
  return {
    openInSidebar: !!get(SETTING_IDS.openInSidebar),
    figureHeight: clampNumber(get(SETTING_IDS.figureHeight), 280, 80, 1200),
    thumbHeight: clampNumber(get(SETTING_IDS.thumbHeight), 72, 24, 400),
    inlineDisplay: get(SETTING_IDS.inlineDisplay) === "link" ? "link" : "thumbnail",
    darkCrops: !!get(SETTING_IDS.darkCrops),
    refOverrides: memoOverrides(get(SETTING_IDS.refOverrides)),
    regionGalleries: parseRegionGalleries(get(SETTING_IDS.regionGalleries)),
    cacheOnDisk: !!get(SETTING_IDS.cacheOnDisk),
    cacheLimitMb: Number(get(SETTING_IDS.cacheLimitMb)) || 100,
    showBacklinks: !!get(SETTING_IDS.showBacklinks),
    captionDisplay: oneOf(get(SETTING_IDS.captionDisplay), CAPTION_DISPLAYS, "written"),
    captionMode: oneOf(get(SETTING_IDS.captionMode), CAPTION_MODES, "auto"),
    pinSize: PIN_SIZES.includes(Number(get(SETTING_IDS.pinSize))) ? Number(get(SETTING_IDS.pinSize)) : 8,
    numberPins: !!get(SETTING_IDS.numberPins),
    debug: !!get(SETTING_IDS.debug),
    zoomCap: Number(oneOf(String(get(SETTING_IDS.zoomCap)), ZOOM_CAPS, "100")) / 100,
    animation: oneOf(get(SETTING_IDS.animation), ANIMATIONS, "system"),
    regionLanding: !!get(SETTING_IDS.regionLanding),
    pasteRefs: oneOf(get(SETTING_IDS.pasteRefs), PASTE_REFS, "text"),
    cardHome: oneOf(get(SETTING_IDS.cardHome), CARD_HOMES, "drawing"),
    drawingName: drawingNameOf(get(SETTING_IDS.drawingName)),
    defaultTemplate: String(get(SETTING_IDS.defaultTemplate) ?? "").trim().slice(0, 120),
    dockWidth: clampNumber(get(SETTING_IDS.dockWidth), 320, 240, 640),
    printSize: oneOf(get(SETTING_IDS.printSize), PRINT_SIZES, "letter"),
    printMargin: clampNumber(get(SETTING_IDS.printMargin), 10, 0, 30),
    laserColor: laserColorOf(get(SETTING_IDS.laserColor)),
    laserDecay: clampNumber(get(SETTING_IDS.laserDecay), 1000, 300, 3000),
    mmTagColors: parseTagColors(get(SETTING_IDS.mmTagColors)),
    themeFollow: get(SETTING_IDS.themeFollow) !== false && get(SETTING_IDS.themeFollow) !== "false",
    fitOnOpen: get(SETTING_IDS.fitOnOpen) === true || get(SETTING_IDS.fitOnOpen) === "true",
    cardAltArrows: get(SETTING_IDS.cardAltArrows) !== false && get(SETTING_IDS.cardAltArrows) !== "false",
    cardParent: get(SETTING_IDS.cardParent) !== false && get(SETTING_IDS.cardParent) !== "false",
    cardCopy: get(SETTING_IDS.cardCopy) !== false && get(SETTING_IDS.cardCopy) !== "false",
    cardSidebar: get(SETTING_IDS.cardSidebar) !== false && get(SETTING_IDS.cardSidebar) !== "false",
    cardQuickLook: get(SETTING_IDS.cardQuickLook) !== false && get(SETTING_IDS.cardQuickLook) !== "false",
    previewModifier: get(SETTING_IDS.previewModifier) === true || get(SETTING_IDS.previewModifier) === "true",
    minimap: get(SETTING_IDS.minimap) !== false && get(SETTING_IDS.minimap) !== "false",
    compass: get(SETTING_IDS.compass) !== false && get(SETTING_IDS.compass) !== "false",
    dblclickText: on(get(SETTING_IDS.dblclickText)),
    canvasMenu: on(get(SETTING_IDS.canvasMenu)),
    wheelInvert: onlyTrue(get(SETTING_IDS.wheelInvert)),
    fitOnResize: onlyTrue(get(SETTING_IDS.fitOnResize)),
    fsSidebarRoom: on(get(SETTING_IDS.fsSidebarRoom)),
    zoomMin: String(clampNumber(get(SETTING_IDS.zoomMin), 10, 10, 100)),
    zoomMax: String(clampNumber(get(SETTING_IDS.zoomMax), 3000, 100, 3000)),
    dynamicStyle: oneOf(get(SETTING_IDS.dynamicStyle), DYNAMIC_STYLES, "none"),
    laserLength: oneOf(get(SETTING_IDS.laserLength), LASER_LENGTHS, "medium"),
    embedWrap: String(clampNumber(get(SETTING_IDS.embedWrap), 0, 0, 500)),
    embedLimit: String(clampNumber(get(SETTING_IDS.embedLimit), 200, 1, 2000)),
    embedStripQuote: onlyTrue(get(SETTING_IDS.embedStripQuote)),
    embedStripComments: on(get(SETTING_IDS.embedStripComments)),
    embedTaskGlyphs: on(get(SETTING_IDS.embedTaskGlyphs)),
    linkCtrlClick: on(get(SETTING_IDS.linkCtrlClick)),
    linkDblClick: on(get(SETTING_IDS.linkDblClick)),
    linkLongPress: on(get(SETTING_IDS.linkLongPress)),
    linkTarget: oneOf(get(SETTING_IDS.linkTarget), LINK_TARGETS, "main"),
    linkModShift: oneOf(get(SETTING_IDS.linkModShift), LINK_MOD_ACTIONS, "sidebar"),
    linkModAlt: oneOf(get(SETTING_IDS.linkModAlt), LINK_MOD_ACTIONS, "compass"),
    linkModMeta: oneOf(get(SETTING_IDS.linkModMeta), LINK_MOD_ACTIONS, "none"),
    dropModPlain: oneOf(get(SETTING_IDS.dropModPlain), DROP_MOD_ACTIONS, "embed"),
    dropModShift: oneOf(get(SETTING_IDS.dropModShift), DROP_MOD_ACTIONS, "label"),
    dropModAlt: oneOf(get(SETTING_IDS.dropModAlt), DROP_MOD_ACTIONS, "link"),
    thumbRename: oneOf(get(SETTING_IDS.thumbRename), THUMB_RENAMES, "always"),
    openMode: oneOf(get(SETTING_IDS.openMode), OPEN_MODES, "edit"),
    pasteMultiline: oneOf(get(SETTING_IDS.pasteMultiline) === "each" ? "lines" : get(SETTING_IDS.pasteMultiline), PASTE_MULTILINES, "ask"),
    autoShape: onlyTrue(get(SETTING_IDS.autoShape)),
    selectionBar: on(get(SETTING_IDS.selectionBar)),
    toolsDock: oneOf(get(SETTING_IDS.toolsDock), TOOLS_DOCKS, "auto"),
    toolsDockLayout: oneOf(get(SETTING_IDS.toolsDockLayout), TOOLS_DOCK_LAYOUTS, "island"),
    toolbarPins: toolbarPinsOf(get(SETTING_IDS.toolbarPins)),
    fitZoomMax: String(clampNumber(get(SETTING_IDS.fitZoomMax), 100, 10, 3000)),
    penOnOpen: oneOf(get(SETTING_IDS.penOnOpen), PEN_ON_OPEN, "never"),
    offerFrameworks: on(get(SETTING_IDS.offerFrameworks)),
    emptyWelcome: on(get(SETTING_IDS.emptyWelcome)),
    browseAssetGroups: typeof get(SETTING_IDS.browseAssetGroups) === "string" ? get(SETTING_IDS.browseAssetGroups).slice(0, 4000) : "",
    browseInsertWidth: (() => { const n = Number(get(SETTING_IDS.browseInsertWidth)); return Number.isFinite(n) && n > 0 ? Math.round(Math.min(1200, Math.max(48, n))) : 0; })(),
    canvasFind: on(get(SETTING_IDS.canvasFind)),
    zoomStep: zoomStepOf(get(SETTING_IDS.zoomStep)),
    gestureKeys: gestureKeysOf(get(SETTING_IDS.gestureKeys)),
    pasteUrl: oneOf(get(SETTING_IDS.pasteUrl), PASTE_URLS, "ask"),
    markerFrames: on(get(SETTING_IDS.markerFrames)),
    markerOnlyHidden: onlyTrue(get(SETTING_IDS.markerOnlyHidden)),
    markerTitlesHidden: onlyTrue(get(SETTING_IDS.markerTitlesHidden)),
    toolbarLabels: oneOf(get(SETTING_IDS.toolbarLabels), TOOLBAR_LABELS, "under"),
    linkGlyphs: on(get(SETTING_IDS.linkGlyphs)),
    outlineMarks: on(get(SETTING_IDS.outlineMarks)),
    conflictGuard: on(get(SETTING_IDS.conflictGuard)),
    conflictAutoMerge: onlyTrue(get(SETTING_IDS.conflictAutoMerge)),
    linkBrackets: oneOf(get(SETTING_IDS.linkBrackets), LINK_BRACKETS, "show"),
    libraryTarget: libraryTargetOf(get(SETTING_IDS.libraryTarget)),
    libraryButton: oneOf(get(SETTING_IDS.libraryButton), LIBRARY_BUTTONS, "Plexus library"),
    mdImageDefaults: gestureKeysOf(get(SETTING_IDS.mdImageDefaults)),
    embedHoverBar: on(get(SETTING_IDS.embedHoverBar)),
    texRenderer: oneOf(get(SETTING_IDS.texRenderer), TEX_RENDERERS, "roam"),
    customKeys: customKeysOf(get(SETTING_IDS.customKeys)),
    duplicateNumbering: on(get(SETTING_IDS.duplicateNumbering)),
    toolbarPens: typeof get(SETTING_IDS.toolbarPens) === "string" ? get(SETTING_IDS.toolbarPens) : "fine,pen,marker",
    exportDefaults: typeof get(SETTING_IDS.exportDefaults) === "string" ? get(SETTING_IDS.exportDefaults) : "{}",
    exportPair: onlyTrue(get(SETTING_IDS.exportPair)),
    exportFormat: oneOf(get(SETTING_IDS.exportFormat), ["png", "svg", "both"], "png"),
    flipBack: oneOf(get(SETTING_IDS.flipBack), FLIP_BACK_LABELS, FLIP_BACK_LABELS[0]),
    exportBacks: onlyTrue(get(SETTING_IDS.exportBacks)),
    liftKeepPhotos: on(get(SETTING_IDS.liftKeepPhotos)),
    cardAttribute: typeof get(SETTING_IDS.cardAttribute) === "string" ? get(SETTING_IDS.cardAttribute).trim() : "",
    cardBackTemplate: typeof get(SETTING_IDS.cardBackTemplate) === "string" ? get(SETTING_IDS.cardBackTemplate).slice(0, 1000) : "",
    midpointSnap: onlyTrue(get(SETTING_IDS.midpointSnap)),
    penStabilizerPreview: on(get(SETTING_IDS.penStabilizerPreview)),
    frameRendering: get(SETTING_IDS.frameRendering),
    fitOnResizeMode: oneOf(get(SETTING_IDS.fitOnResizeMode), ["off", "unchanged", "always"], ""),
    inputDevice: oneOf(get(SETTING_IDS.inputDevice), ["auto", "mouse", "trackpad"], "trackpad"),
    middleDragZoom: onlyTrue(get(SETTING_IDS.middleDragZoom)),
    rememberedChoices: gestureKeysOf(get(SETTING_IDS.rememberedChoices)),
    figureWidth: (() => { const n = Number(get(SETTING_IDS.figureWidth)); return Number.isFinite(n) && n > 0 ? Math.round(Math.min(4000, Math.max(80, n))) : 0; })(),
    cacheRetentionDays: clampNumber(get(SETTING_IDS.cacheRetentionDays), 0, 0, 3650),
    pasteCanvasAs: oneOf(get(SETTING_IDS.pasteCanvasAs), ["text", "link"], "text"),
    mindMapFoldKeepsNested: onlyTrue(get(SETTING_IDS.mindMapFoldKeepsNested)),
    outlineHeadings: oneOf(get(SETTING_IDS.outlineHeadings), ["off", "roam", "markdown"], "off"),
    outlineHeadingDepth: clampNumber(get(SETTING_IDS.outlineHeadingDepth), 2, 1, 3),
    outlineTemplate: typeof get(SETTING_IDS.outlineTemplate) === "string" ? get(SETTING_IDS.outlineTemplate).slice(0, 400) : "{{text}}",
    outlineEdgeLabels: oneOf(get(SETTING_IDS.outlineEdgeLabels), ["off", "inline", "nest"], "off"),
    outlineForkOrder: oneOf(get(SETTING_IDS.outlineForkOrder), ["reading", "spatial"], "reading"),
    outlineEmbeds: onlyTrue(get(SETTING_IDS.outlineEmbeds)),
    outlineAskOptions: on(get(SETTING_IDS.outlineAskOptions)),
    presentEditZoom: oneOf(String(get(SETTING_IDS.presentEditZoom)), ["keep", "fit", "50", "75", "100", "125", "150", "200"], "keep"),
    presentFade: clampNumber(get(SETTING_IDS.presentFade), 0, 0, 100),
    printIncludeFrames: (() => { const v = get(SETTING_IDS.printIncludeFrames); return v === true || v === "true" ? true : v === false || v === "false" ? false : undefined; })(),
    occlusionCardTemplate: typeof get(SETTING_IDS.occlusionCardTemplate) === "string" && get(SETTING_IDS.occlusionCardTemplate).trim() ? get(SETTING_IDS.occlusionCardTemplate) : "{{question}} {{tag}}",
  };
}

export async function writeSetting(extensionAPI, id, value) {
  try {
    await extensionAPI.settings.set(id, value);
  } catch (error) {
    console.warn("[plexus] settings write failed", id, error);
  }
}

const overrideQueues = new WeakMap();

// patch is {mode?, caption?} (null field removes it). A string is shorthand for {mode}, null for {mode: null}.
export function setRefOverride(extensionAPI, blockUid, refUid, patch) {
  const fields = typeof patch === "string" ? { mode: patch } : patch == null ? { mode: null } : patch;
  const prev = overrideQueues.get(extensionAPI) || Promise.resolve();
  const next = prev.then(async () => {
    try {
      const map = parseOverrides(extensionAPI.settings.get(SETTING_IDS.refOverrides));
      await writeSetting(extensionAPI, SETTING_IDS.refOverrides, JSON.stringify(serializeOverrides(withOverride(map, blockUid, refUid, fields))));
    } catch (error) {
      console.warn("[plexus] setRefOverride failed", error);
    }
  });
  overrideQueues.set(extensionAPI, next);
  return next;
}

const GALLERY_CAP = 200;
const GALLERY_UID_RE = /^[A-Za-z0-9_-]{9}$/;

export function parseRegionGalleries(value) {
  let raw = value;
  if (typeof value === "string") {
    try { raw = JSON.parse(value); } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const uid of raw) {
    if (typeof uid !== "string" || !GALLERY_UID_RE.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
  }
  return out.length > GALLERY_CAP ? out.slice(-GALLERY_CAP) : out;
}

export function withRegionGallery(list, uid, on) {
  const next = parseRegionGalleries(list).filter((item) => item !== uid);
  if (on && typeof uid === "string" && GALLERY_UID_RE.test(uid)) next.push(uid);
  return next.length > GALLERY_CAP ? next.slice(-GALLERY_CAP) : next;
}

const galleryQueues = new WeakMap();

export function setRegionGallery(extensionAPI, uid, on) {
  const prev = galleryQueues.get(extensionAPI) || Promise.resolve();
  const next = prev.then(async () => {
    try {
      const list = parseRegionGalleries(extensionAPI.settings.get(SETTING_IDS.regionGalleries));
      await writeSetting(extensionAPI, SETTING_IDS.regionGalleries, JSON.stringify(withRegionGallery(list, uid, on)));
    } catch (error) {
      console.warn("[plexus] setRegionGallery failed", error);
    }
  });
  galleryQueues.set(extensionAPI, next);
  return next;
}
