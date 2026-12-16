// One table for the whole script API: every public method with a one-line description and its argument list.
// spec().described, listMethods() and validate("call", { method, args }) all read it, so they cannot drift apart.
// Argument list: "name:type, other?:type" with types string, number, boolean, array, object, function, ids (an id or an
// array of ids) and any. A trailing "?" on the name marks an optional argument.

const T = (description, args = "") => Object.freeze({ description, args });

export const METHOD_GROUPS = Object.freeze(["api", "scene", "builder", "geometry", "color", "selectionActions", "panel", "latex", "mindmap"]);

export const METHODS = Object.freeze({
  // ---- RoamPlexus ----
  isAvailable: T("True when the graph is open and Plexus can work."),
  create: T("Creates a drawing block: { uid | pageUid | parentUid, name | title, where, template, elements }.", "options?:object"),
  dropSubgraph: T("Adds a snapshot payload to the open drawing.", "payload:object"),
  open: T("Opens a drawing or region block by uid; options region, frame, sidebar.", "uid:string, options?:object"),
  thumbnail: T("A thumbnail image of a drawing block.", "uid:string, options?:object"),
  renderRef: T("A region, frame or drawing as png (blob) or svg (text): ref \"((uid))\", { drawing, frame } or { drawing, ids }; closed svg is raster.", "ref:any, options?:object"),
  regionsOf: T("The regions saved under a drawing, with labels.", "uid:string"),
  linksOf: T("The links drawn in a saved drawing.", "uid:string"),
  framesOf: T("The frames of a saved drawing.", "uid:string"),
  marginLinksOf: T("The note links of a drawing, read only: [{ note, target, label, quote, onCanvas }] for the notes on it tied to blocks.", "uid:string"),
  drawingsOn: T("The drawing block uids on a page.", "pageUid:string"),
  scene: T("The scene object of an open drawing, or null.", "uid:string"),
  describe: T("Compact description of a drawing, open or closed: frames, shapes, regions, cards and arrows with ((uid)) cites.", "uid:string"),
  build: T("A builder that makes elements off-screen; commit(uid) adds them to the open drawing.", "options?:object"),
  whenOpen: T("Resolves with the scene of a drawing once it is open and loaded; options mode (edit, view or zen), sidebar, timeoutMs.", "uid:string, options?:object"),
  "latex.toSvg": T("A formula as { svg, width, height } via Roam's KaTeX or Plexus Extras; DEPENDENCY_UNAVAILABLE when neither can draw.", "tex:string, options?:object"),
  "panel.open": T("Shows the side panel of the open drawing, on a tab when one is given.", "tabId?:string"),
  "panel.close": T("Closes the side panel."),
  "panel.isOpen": T("True while the side panel is showing."),
  "panel.registerTab": T("Adds a tab { id, title, render, icon, order, persist, onRestore } to the side panel; returns a remove function.", "tab:object"),
  "panel.setFloating": T("Undocks the side panel into a movable, resizable window (true) or docks it again (false).", "floating:boolean"),
  "panel.isFloating": T("True while the side panel floats as its own window."),
  "panel.activeTab": T("The id of the tab the side panel shows, or null."),
  "panel.tabs": T("The tabs the side panel offers: [{ id, title, active, persist }]."),
  "panel.restoreState": T("The saved panel state (docked or floating, bounds, tab); reopens the panel when it was open."),
  getPagePDFDimensions: T("Page and content size in PDF points for A3-A6, Letter, Legal, Tabloid, Ledger, HD, screen or { width, height }.", "pageSize?:any, orientation?:string, margin?:number"),
  createPDF: T("A PDF file (Uint8Array, or a Blob with output blob) from SVG pages or pictures; options pageSize, margin, scale.", "pages:array, options?:object"),
  attachSuggester: T("Adds the [[ (( and # suggester to a text box or textarea; returns { detach }.", "input:object, options?:object"),
  "mindmap.inspect": T("The mind maps of a drawing (one when rootUid is given): root, layout, options and node positions.", "drawingUid:string, rootUid?:string"),
  "mindmap.addChild": T("Adds a block under a mind map node; the open map draws it. Resolves the new block uid.", "rootUid:string, parentUid:string, text?:string"),
  "mindmap.addSibling": T("Adds a block after a mind map node; resolves the new block uid.", "rootUid:string, siblingUid:string, text?:string"),
  "mindmap.toggleFold": T("Folds or unfolds a mind map node (open given, else the opposite of now). Resolves { ok, open }.", "rootUid:string, uid:string, open?:boolean"),
  "mindmap.setLayout": T("Sets a map's layout: right, left, down, up, radial, both, org, updown, cause, fishbone or flow.", "drawingUid:string, rootUid:string, layout:string"),
  "mindmap.relayout": T("Lays a mind map out again in the open drawing.", "drawingUid:string, rootUid:string"),
  "mindmap.config": T("Reads a map's options, or merges a patch into them (undefined clears a key).", "drawingUid:string, rootUid:string, patch?:object"),
  "mindmap.toMarkdown": T("The outline under a mind map root as a markdown bullet list.", "rootUid:string, options?:object"),
  "mindmap.fromMarkdown": T("Adds a markdown outline as blocks under a mind map node (options.parentUid, the root by default).", "rootUid:string, markdown:string, options?:object"),
  cloneElements: T("Copies of elements with new ids and remapped bound text, containers, bindings, groups and frames.", "elements:any, options?:object"),
  boundText: T("The bound text of a container or arrow, or null.", "elements:array, target:any"),
  newId: T("A new element id."),
  measureText: T("Width, height and line count of a text with the current measurer.", "text:string, options?:object"),
  wrapText: T("Inserts line breaks so no line is wider than a pixel width.", "text:string, maxWidth:number, options?:object"),
  refreshTextSize: T("A copy of a text element with its size recomputed.", "element:object, options?:object"),
  templates: T("Starter templates and the templates saved on the Plexus/Templates page."),
  readDrawing: T("Saved elements of a drawing by block uid, whether or not it is open.", "uid:string"),
  icons: T("Names of the built-in icons that match a search; all-purpose set when empty.", "query?:string, options?:object"),
  on: T("Subscribe to viewmode, linkhover, canvascolor, paste, drop, scene or create; a paste or drop handler may return false to stop Plexus.", "name:string, handler:function, options?:object"),
  hook: T("Runs a hook: paste { uid, text, types }, drop { uid, types, files, text }, linkhover; false when a handler vetoed it.", "name:string, detail?:any"),
  execute: T("Runs an agent tool by name: execute({ tool, args }).", "request:object"),
  commands: T("The command list: id, label, group, and when/hint where set."),
  run: T("Runs a command by id; answers fills its forms and picks.", "id:string, options?:object"),
  spec: T("Version, events, hooks, method names and one-line descriptions."),
  help: T("A short text on how to use the API."),
  listMethods: T("Every method with its group and one-line description."),
  validate: T("Checks apiVersion, event, method, or a call: validate(\"call\", { method, args }).", "name:string, value?:any"),
  addEventListener: T("Listen for change, editor-open, editor-close, scene, paste, drop or link-click.", "type:string, handler:function"),
  removeEventListener: T("Stops a listener added with addEventListener.", "type:string, handler:function"),
  // ---- selection bar ----
  "selectionActions.add": T("Adds a provider(ctx) that returns { id, label, title, run } actions for the selection bar; returns a remove function.", "provider:function"),
  // ---- geometry ----
  "geometry.bounds": T("Bounding box { x, y, width, height } of elements.", "elements:array"),
  "geometry.largest": T("The element with the largest bounding box.", "elements:array"),
  "geometry.maxGroups": T("Top-level groups of elements.", "elements:array"),
  "geometry.commonGroup": T("The innermost group id shared by all elements, or null.", "elements:array"),
  "geometry.sameGroup": T("Elements sharing a top-level group with one element.", "element:object, elements:array, options?:object"),
  "geometry.inFrame": T("Elements inside a frame.", "frame:object, elements:array, options?:object"),
  "geometry.inArea": T("Elements inside or touching a rectangle.", "elements:array, rect:object, options?:object"),
  "geometry.intersectLine": T("Points where a segment crosses an element's outline.", "element:object, a:object, b:object, options?:object"),
  "geometry.blobPoints": T("Closed wobbly outline points for a box and seed.", "options:object"),
  "geometry.commonEdge": T("The shared or facing edge of two elements or boxes: { p1, p2, midpoint, length, sideA, sideB, gap }.", "a:object, b:object, options?:object"),
  // ---- color ----
  "color.parse": T("Reads hex, rgb(), hsl(), a CSS colour name or transparent into { r, g, b, a }.", "value:any"),
  "color.hex": T("A colour as #rrggbb (or #rrggbbaa).", "value:any"),
  "color.rgb": T("A colour as an rgb() string.", "value:any"),
  "color.hsl": T("A colour as an hsl() string.", "value:any"),
  "color.name": T("A CSS colour name as hex.", "value:string"),
  "color.rgbToHsl": T("RGB to { h, s, l }.", "value:any"),
  "color.hslToRgb": T("HSL to { r, g, b }.", "value:any"),
  "color.lighten": T("Adds lightness points (0 to 1) to a colour.", "value:any, amount:number"),
  "color.darken": T("Removes lightness points (0 to 1) from a colour.", "value:any, amount:number"),
  "color.saturate": T("Adds saturation points (0 to 1).", "value:any, amount:number"),
  "color.desaturate": T("Removes saturation points (0 to 1).", "value:any, amount:number"),
  "color.mix": T("Mixes two colours by a ratio (share of the second).", "a:any, b:any, ratio?:number"),
  "color.alpha": T("A colour with the given opacity (0 to 1).", "value:any, alpha:number"),
  "color.luminance": T("WCAG relative luminance.", "value:any"),
  "color.contrast": T("WCAG contrast ratio of two colours.", "a:any, b:any"),
  "color.readable": T("Light or dark text colour that reads best on a background.", "background:any"),
  "color.palette": T("The colours Excalidraw offers for canvas, fill or stroke.", "kind?:string"),
  "color.cm": T("Chainable colour object: lighten, darken, mix, alphaTo, contrast, stringHEX.", "value:any"),
  // ---- scene ----
  "scene.elements": T("Copies of the live elements."),
  "scene.appState": T("Scroll, zoom, selection, theme and size of the view."),
  "scene.addLatex": T("Adds a LaTeX formula image { x, y, display, size, color }; DEPENDENCY_UNAVAILABLE when no renderer can draw.", "tex:string, options?:object"),
  "scene.add": T("Adds elements as one undo step; options select, at, position (top/bottom), zIndex, repositionCursor.", "elements:array, options?:object"),
  "scene.update": T("Patches one element and returns the new copy; options repositionCursor, scrollIntoView.", "id:string, patch:object, options?:object"),
  "scene.toClipboard": T("Copies elements (the selection by default) as excalidraw/clipboard JSON; returns { ok, payload, copied }.", "ids?:ids, options?:object"),
  "scene.remove": T("Deletes elements and their bound text; returns how many.", "ids:ids, options?:object"),
  "scene.addChart": T("Adds a chart made from { nodes, edges } JSON; options layout, at.", "json:object, options?:object"),
  "scene.describe": T("The same description as RoamPlexus.describe for the open drawing."),
  "scene.select": T("Selects elements by id.", "ids:array"),
  "scene.zoomTo": T("Fits the view to elements (all when none given); options margin, select.", "ids?:array, options?:object"),
  "scene.zoomToFit": T("Fits the view to the whole drawing.", "options?:object"),
  "scene.exportSvg": T("SVG of elements; options theme, background, padding, rect, margin, exportWithGrid, gridSize for this export only.", "ids?:array, options?:object"),
  "scene.exportPng": T("PNG blob of elements; options scale, theme, background, padding, rect, margin, exportWithGrid, gridSize.", "ids?:array, options?:object"),
  "scene.moveToIndex": T("Moves elements to a position in the stacking order.", "ids:ids, index:number"),
  "scene.bringToFront": T("Moves elements to the top of the stack.", "ids:ids"),
  "scene.sendToBack": T("Moves elements to the bottom of the stack.", "ids:ids"),
  "scene.forward": T("Moves elements one step up the stack.", "ids:ids"),
  "scene.backward": T("Moves elements one step down the stack.", "ids:ids"),
  "scene.bounds": T("Bounding box of the elements (all when no ids).", "ids?:ids"),
  "scene.largest": T("The element with the largest bounding box.", "ids?:ids"),
  "scene.maxGroups": T("Top-level groups of the elements; a loose element is a group of one.", "ids?:ids"),
  "scene.commonGroup": T("The innermost group id all the given elements share, or null.", "ids?:ids"),
  "scene.sameGroup": T("The elements that share a top-level group with one element.", "id:string, options?:object"),
  "scene.inFrame": T("The elements inside a frame.", "frameId:string, options?:object"),
  "scene.intersectLine": T("Where a line segment crosses an element's outline.", "id:string, a:object, b:object, options?:object"),
  "scene.inArea": T("Elements inside or touching a rectangle; options margin, intersect, withBound.", "rect:object, options?:object"),
  "scene.pointer": T("Last pointer position in scene coordinates, or null."),
  "scene.center": T("Centre of the visible canvas in scene coordinates."),
  "scene.images": T("Images of the drawing, or of one element id or file id.", "target?:string"),
  "scene.refreshText": T("Recomputes a text element's size from its text and re-centres bound text.", "id:string, options?:object"),
  "scene.onChange": T("Calls back once per animation frame while the drawing changes; returns an unsubscribe function.", "callback:function"),
  "scene.group": T("Puts elements in one new group (a bound text follows its container); returns the group id.", "ids:array"),
  "scene.ungroup": T("Dissolves the outermost group of each element; returns how many groups went.", "ids:array"),
  "scene.addMermaid": T("Adds a mermaid flowchart as shapes and arrows at a point; returns the new ids.", "text:string, options?:object"),
  "scene.addIcon": T("Adds a built-in icon as one group of lines; options at, size, color; returns { groupId, ids }.", "name:string, options?:object"),
  "scene.importSvg": T("Adds SVG source as editable lines and shapes; options at, scale; returns { groupId, ids }.", "text:string, options?:object"),
  "scene.addImage": T("Adds an image from { dataUrl | url | file }; options at, width, height, fetch.", "options:object"),
  "scene.imageOriginalSize": T("Natural pixel size { width, height } of an image element, read from its file.", "id:string"),
  "scene.resetImageRatio": T("Gives an image its natural proportions, keeping its width and centre.", "id:string"),
  "scene.selected": T("The selected elements; a selected frame brings its children unless frameChildren is false.", "options?:object"),
  "scene.inView": T("The elements that touch the visible part of the canvas."),
  // ---- builder ----
  "builder.style": T("Sets or reads the style used for the next elements (15 keys).", "patch?:object"),
  "builder.fill": T("Fill style for the next shapes: hachure, cross-hatch, solid or zigzag.", "value:any"),
  "builder.strokeStyle": T("Line style for the next shapes: solid, dashed or dotted.", "value:any"),
  "builder.sharpness": T("Corner style: sharp or round.", "value:any"),
  "builder.font": T("Font family by id or name (excalifont, virgil, helvetica, cascadia, nunito).", "value:any"),
  "builder.fontSize": T("Font size for the next text.", "value:number"),
  "builder.textAlign": T("Text alignment: left, center or right.", "value:string"),
  "builder.opacity": T("Opacity 0 to 100 for the next shapes.", "value:number"),
  "builder.roughness": T("Roughness 0 to 2 for the next shapes.", "value:number"),
  "builder.strokeWidth": T("Line width for the next shapes.", "value:number"),
  "builder.angle": T("Rotation in radians for the next shapes and text.", "value:number"),
  "builder.canvas": T("Canvas theme, background colour and grid size to use when exporting what the builder makes.", "patch?:object"),
  "builder.blob": T("A closed, slightly wobbly outline in a box; the same seed gives the same shape.", "x:number, y:number, width:number, height:number, options?:object"),
  "builder.rect": T("A rectangle.", "x:number, y:number, width:number, height:number, options?:object"),
  "builder.ellipse": T("An ellipse.", "x:number, y:number, width:number, height:number, options?:object"),
  "builder.diamond": T("A diamond.", "x:number, y:number, width:number, height:number, options?:object"),
  "builder.text": T("Text at a point; options wrapAt, width, height, textAlign, box (box, ellipse, diamond, blob), boxPadding.", "x:number, y:number, text:string, options?:object"),
  "builder.box": T("A shape with a bound label; options type, x, y, width, height, boxPadding, textAlign.", "text:string, options?:object"),
  "builder.sticky": T("A sticky note with a label that fits; options x, y, width, height, fontSize, textAlign.", "text:string, options?:object"),
  "builder.frame": T("A frame; options name and children (ids that go inside).", "x:number, y:number, width:number, height:number, options?:object"),
  "builder.line": T("A line through points; options label puts text at its middle.", "x:number, y:number, points:array, options?:object"),
  "builder.arrow": T("An arrow bound between two shapes, or through free points when given an array.", "from:any, to?:any, options?:object"),
  "builder.arrowThrough": T("An arrow through free points with any arrowhead kind; options from, to, label.", "points:array, options?:object"),
  "builder.connect": T("Bound arrow with fromSide, toSide, via points, padding, heads and label.", "from:string, to:string, options?:object"),
  "builder.label": T("A label on a line (loose text) or an arrow (bound text); returns the text id.", "id:string, text:string, options?:object"),
  "builder.group": T("Gives elements one new group id; returns it.", "ids:array"),
  "builder.embed": T("A card for a page or block: ((uid)), a block uid or [[Page title]]; options x, y, width, height, label.", "target:string, options?:object"),
  "builder.size": T("Width and height of an element made by this builder.", "id:string"),
  "builder.place": T("Moves an element made by this builder.", "id:string, x:number, y:number"),
  "builder.layout": T("Lays elements out as a row, column, grid or tree.", "ids:array, kind:string, options?:object"),
  "builder.elements": T("The finished elements, ready to commit."),
  "builder.ids": T("The ids of everything made so far."),
  "builder.has": T("True when the builder made an element with this id.", "id:string"),
  "builder.commit": T("Adds the builder's elements to the open drawing as one undo step; returns the ids.", "uid?:string"),
});

const entries = Object.entries(METHODS);
const groupOf = (name) => (name.includes(".") ? name.slice(0, name.indexOf(".")) : "api");

export const methodNames = () => entries.map(([name]) => name);

// { api: [{ name, description }], scene: [...], builder: [...], geometry: [...], color: [...], selectionActions: [...] }
export function listMethods() {
  const out = Object.fromEntries(METHOD_GROUPS.map((g) => [g, []]));
  for (const [name, def] of entries) out[groupOf(name)].push({ name, description: def.description });
  return out;
}

function parseArgs(text) {
  return text.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
    const [rawName, type] = part.split(":");
    const optional = rawName.endsWith("?");
    return { name: optional ? rawName.slice(0, -1) : rawName, optional, type: (type || "any").trim() };
  });
}
const PARSED = new Map(entries.map(([name, def]) => [name, parseArgs(def.args)]));

const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const TYPE_CHECKS = {
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  boolean: (v) => typeof v === "boolean",
  array: (v) => Array.isArray(v),
  object: (v) => isPlain(v),
  function: (v) => typeof v === "function",
  ids: (v) => typeof v === "string" || (Array.isArray(v) && v.every((id) => typeof id === "string")),
  any: () => true,
};

// validate("call", { method, args }): checks the number and type of the arguments without running anything.
export function validateCall(call) {
  if (!isPlain(call) || typeof call.method !== "string") return { ok: false, error: "call needs { method, args }" };
  const params = PARSED.get(call.method);
  if (!params) return { ok: false, error: `Unknown method ${call.method}` };
  const args = call.args === undefined ? [] : call.args;
  if (!Array.isArray(args)) return { ok: false, error: "args must be an array" };
  if (args.length > params.length) return { ok: false, error: `${call.method} takes at most ${params.length} argument${params.length === 1 ? "" : "s"}` };
  for (let i = 0; i < params.length; i += 1) {
    const p = params[i];
    const v = args[i];
    if (v === undefined || v === null) {
      if (p.optional || p.type === "any") continue;
      return { ok: false, error: `${call.method}: ${p.name} is required` };
    }
    if (!TYPE_CHECKS[p.type]?.(v)) return { ok: false, error: `${call.method}: ${p.name} must be ${p.type === "ids" ? "an id or an array of ids" : `a ${p.type}`}` };
  }
  return { ok: true, data: { method: call.method, args: structuredCloneSafe(args) } };
}

function structuredCloneSafe(args) {
  try { return structuredClone(args); } catch { return args; }
}
