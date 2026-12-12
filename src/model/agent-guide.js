import { C, HAND_FONT } from "./starter/kit.js";

// px_guide (CLI-01, CLI-04, CLI-38, CLI-44, CLI-45, CLI-46, CLI-48): short how-to text for a model that calls the Plexus
// tools. Written for these tools. Keep the whole guide under GUIDE_BUDGET characters.
export const GUIDE_BUDGET = 14000;
export const WORKFLOW_BUDGET = 1000;

const T = (title, lines) => ({ title, text: lines.join("\n") });

export const TOPICS = Object.freeze({
  "first-drawing": T("First drawing", [
    "Boxes and links (flowchart, org chart, process, concept map): prefer px_draw_graph (topic 'graph'); no coordinates to compute. Free placement and sketches: px_apply.",
    "1. px_create_drawing with page (a page title) and, if you like, ops. With ops it opens the new drawing full-screen and fits it in view.",
    "2. px_read_scene: keep the revision.",
    "3. px_apply with uid, expectedRevision, a new requestId and ops. All ops in one call are one undo step.",
    "4. px_look: you get a picture and the layout problems. Fix what you see before you say it is done.",
    "Example ops for two boxes and an arrow:",
    '[{"op":"add","element":{"id":"a","type":"rectangle","x":0,"y":0,"label":"Mix"}},',
    ' {"op":"add","element":{"id":"b","type":"rectangle","x":280,"y":0,"label":"Fill"}},',
    ' {"op":"connect","from":"a","to":"b"}]',
    "Ids you choose (a, b) are only valid inside one call; the reply maps them to real ids.",
  ]),
  workflow: T("Workflow", [
    "Read: px_status, then px_list_drawings. px_describe is the cheap first look (frames, labels, arrows, cards, regions). px_read_scene (limit, cursor) and keep its revision.",
    "Open: px_open_drawing { uid }, or ask the person to open the drawing full-screen. Creating, opening or mapping while another drawing is open closes it first (result closed: uid); tell the person.",
    "Write: px_apply { uid, expectedRevision, requestId, ops }. Try dryRun: true first when unsure.",
    "Lost the reply? px_result { requestId } returns the stored receipt without writing again.",
    "Check: px_look (picture plus layout problems; px_check_layout the problems only; px_export_image for a file). Fix what it shows, with a new revision and requestId.",
    "Stale revision: read again, resend. A failure carries code and recover.",
  ]),
  rules: T("Rules", [
    "Do:",
    "- Read before you write, and send the revision you read as expectedRevision.",
    "- Use one new requestId per px_apply. Reuse it only to retry the identical call.",
    "- Pass uid on every write. No tool guesses which drawing you mean.",
    "- Ask for less: limit, ids, selectedOnly, a selection export, dryRun first for a big change.",
    "- Use the ids a reply gives you. Ids you choose in ops are only valid inside that one call.",
    "Do not:",
    "- Invent a uid, element id or file id. Read it from px_list_drawings, px_read_scene or a reply.",
    "- Write a closed drawing, or hand-write {{[[excalidraw]]}} blocks.",
    "- Retry a failed write blindly. Read recover, read the drawing, then decide.",
    "- Run a command that returned NEEDS_PERSON. Tell the person which command and why, and carry on with the rest.",
    "After a drawing is made, call px_look and fix what you see before telling the person it is done.",
  ]),
  shapes: T("Shapes", [
    "Canvas ops (px_apply): rectangle, ellipse, diamond, frame, text, line, arrow, sticky. Give x, y; width/height optional with label. Edit a label by its labelId. sticky wraps text and sizes itself. Locked elements refuse edits until {locked:false}.",
    "Fields: roundness 'round' (rounded corners, smooth lines), fontFamily hand|normal|code, textAlign, verticalAlign. Tidy a selection afterwards: op select, then px_run_command pack.layout.layered-right, layered-down, tree or radial (they act on the selected shapes, 2 or more).",
    'Example: {"op":"add","element":{"type":"sticky","x":0,"y":0,"text":"Check the seals"}}',
    "Library shapes (px_shape_requests -> px_library_add) — Visual notes house style:",
    `- Strokes: ink ${C.ink} (primary), subtle ${C.subtle}, muted ${C.muted}, teal ${C.teal}, blue ${C.blueInk}, red ${C.redInk}, amber ${C.amberInk}.`,
    `- Fills: yellow ${C.yellow}, blue ${C.blue}, green ${C.green}, coral ${C.coral}, sand ${C.sand}, paper ${C.paper}, transparent (${C.none}).`,
    "- Stroke widths: 2 for main outlines, 1 for interior detail, 4 for bold emphasis. Roughness: 1 (hand-drawn).",
    `- Font: Excalifont (fontFamily ${HAND_FONT}), sizes 14-20, lineHeight 1.25. Use short generic placeholder text (e.g. 'Title', 'Key idea', 'Step 1'), never lorem ipsum or private data.`,
    "- Size & grouping: longest side 60 to 400 px, origin near (0, 0), every element in the shape shares one groupId.",
    "- Native types only: rectangle, ellipse, diamond, line, arrow, freedraw, text (points start at [0,0]). No images or frames.",
    "- Original drawings only: compose every shape from scratch with native primitives; never copy or trace third-party or copyrighted artwork.",
    "- Workflow: call px_shape_requests to list open requests, build elements, then call px_library_add (pass requestUid to mark the request DONE and link Shape:: ((uid))).",
  ]),
  arrows: T("Arrows", [
    "connect joins two shapes with a bound arrow: {op:'connect', from, to, fromSide?, toSide?, kind?, heads?, label?}.",
    "Sides: top, right, bottom, left, auto (default). kind: straight, curved, elbow (default elbow when a side is named). heads: end, both, none.",
    "from and to may be ids from earlier ops in the same call. You cannot connect to a label or to an arrow.",
    "Example: " + '{"op":"connect","from":"a","to":"b","fromSide":"right","toSide":"left","label":"then"}',
    "A free arrow is an add: give x, y and points as [x, y] pairs, the first one [0, 0]. An add with start and end ids also binds.",
    "startArrowhead and endArrowhead set the ends (arrow, triangle, dot, bar, or null for none); roundness 'round' curves a line. A pen stroke is type freedraw with points.",
    "Deleting a shape unbinds its arrows; the arrows stay.",
  ]),
  text: T("Text", [
    "Free text: type text, x, y, optional fontSize. Do not pass width or height; text sizes itself.",
    "Fields: fontFamily hand|normal|code, textAlign left|center|right, verticalAlign top|middle|bottom.",
    "Line breaks are \\n. Keep a label short; a long label overflows its shape and px_check_layout reports TEXT_OVERFLOW.",
    "Example: " + '{"op":"add","element":{"type":"text","x":0,"y":-40,"text":"Line 2","fontSize":28}}',
  ]),
  images: T("Images", [
    "Workflow for a drawing with many pictures:",
    "1. px_read_scene with detail 'images': one row per picture (id, fileId, MIME, size, state, label, tags). No pixels.",
    "2. px_export_image svg with images 'placeholder' (grey boxes with labels) to see the layout cheaply.",
    "3. Ask for the originals only for the ids you need: images 'placeholder' with originalIds, or maxBytes to let Plexus shrink to fit.",
    "Labels and tags are descriptive notes, not proof of what a picture shows; look at the original before you rely on one.",
    "Place a picture: " + '{"op":"image","src":"data:image/png;base64,...","x":0,"y":0,"anchor":"top-left","scale":0.5}',
    "or reuse a picture already in the drawing: " + '{"op":"image","fileId":"<fileId>","x":300,"y":0}',
    "Name it: " + '{"op":"imageMeta","id":"<image id>","label":"Swab site 4","tags":["swab","north"]}',
    "src must be a base64 PNG, JPEG, GIF, WebP or SVG data URL. The whole call is limited to 2 MiB, so a picture is at most about 1.5 MB.",
    "A PNG export takes theme, padding, area, selection and a maxPixels budget; the receipt says if the scale was lowered.",
  ]),
  layers: T("Layers and groups", [
    "Order is creation order: later ops sit on top. A frame holds the elements whose frameId is its id.",
    "Moving a frame moves what is in it. Deleting a frame frees its children.",
    "group puts shapes together: {op:'group', ids:[...]} (at least two). The reply lists groups with the new groupId.",
    "ungroup takes ids (their outermost group) or a groupId: {op:'ungroup', ids:[...]}.",
    "Example: " + '[{"op":"add","element":{"id":"f","type":"frame","x":0,"y":0,"width":500,"height":300,"label":"Line 1"}},{"op":"add","element":{"type":"rectangle","x":20,"y":40,"frameId":"f","label":"Tank"}}]',
  ]),
  icons: T("Icons", [
    "px_find_icons { query } lists icon names (Lucide). Then place one with an op:",
    '{"op":"icon","name":"flask-conical","at":{"x":0,"y":0},"size":48}',
    "An icon is a picture: it takes the stroke colour you pass as color (default dark) and does not recolour later.",
    "The command 'Insert icon…' also exists, but it is a command: use px_list_commands with query 'icon' and answers.",
  ]),
  library: T("Library files", [
    "px_inspect_library takes the text of a library file and reports item count, per-item size, groups, bound text, missing images and a hash.",
    "px_shape_requests lists open requests on Plexus/Shape requests; px_library_add validates, normalises and writes a shape to Plexus/Libraries/<Name> (see topic 'shapes').",
    "Use px_list_commands with query 'library' for the commands that import or insert library shapes; they need a person.",
  ]),
  graph: T("Graph", [
    "px_draw_graph draws anything with boxes and links (flowchart, org chart, process map, concept map) from nodes and edges. It lays them out for you: do not compute coordinates.",
    "Nodes: id, label, shape (rectangle, ellipse, diamond for a decision). Edges: from, to, label. A loop back is an edge to an earlier node.",
    "Example: nodes start, check (diamond 'OK?'), fix, done; edges start to check, check to done labelled yes, check to fix labelled no, fix to check.",
    "Layout kind: layered (default), tree, radial or grid; direction right, down, left or up.",
    "Without uid it makes a new drawing (give page or name); with uid it adds to the open drawing. Then px_look.",
  ]),
  mindmap: T("Mind map", [
    "px_mindmap makes a live mind map from a Roam block (its children) or a page: Tab adds a child, Enter a sibling, and the map stays editable.",
    "Prefer it to px_draw_graph when the person's outline already exists in Roam or they want a map they keep editing. Use px_draw_graph for a fixed diagram with arrows between any shapes.",
    "Pick the layout (left, right or both sides). Then px_look.",
  ]),
  "charts-tables": T("Charts and tables", [
    "Chart from table: px_run_command id 'pack.generate.chart', answers [{data:'Month,North,South\\nJan,12,15', type:'bars', header:'auto', title:''}]. type is bars, lines or radar; header is auto, yes or no; the first column is the labels.",
    "Paste table as grid: id 'pack.paste.table', answers [{text:'<csv, tsv or markdown table>', header:'auto'}].",
    "Both draw at the centre of the open drawing. Then px_look.",
  ]),
  import: T("Import", [
    "Pick by what you have:",
    "- Boxes and arrows you can describe: build them with px_apply (add, connect, sticky). Editable, one undo step.",
    "- An SVG you wrote or were given: px_run_command 'Import SVG…' (search 'svg'), answers [{svg:'<svg…>', size:400}]. It makes editable shapes; unsupported parts are skipped and the toast says so.",
    "- A PNG or SVG that Plexus exported: 'Import scene from image…', answers [{data:'<svg text or data URL>'}]. It restores the saved shapes.",
    "- A photo or screenshot: the image op. One picture, not editable as shapes.",
    "- Mermaid text works headless: px_run_command id 'pack.mermaid.diagram', answers [{text:'<mermaid>'}]. Flowchart or graph (diamonds, labels, loops, subgraphs), mindmap, gantt, timeline, quadrantChart, erDiagram, stateDiagram-v2. ('Import mermaid' reads a focused block and needs a person.)",
  ]),
  errors: T("Errors", [
    "Every failure is {ok:false, code, error, recover, errorDetail}. Read recover first.",
    "BAD_INPUT: fix the arguments. NOT_OPEN: ask the person to open the drawing, or call px_open_drawing. STALE_REVISION: read again, resend.",
    "BUSY: a write is already running; retry after it returns. NOT_FOUND: wrong id. NEEDS_PERSON: skip that command.",
    "TOO_LARGE: ask for less (inputs over 2 MiB are refused before any work). REFUSED_LINK: link must be null, [[Page]], ((uid)) or http(s). ALREADY_EXISTS: pick another name.",
    "WRITE_REFUSED, WRITE_FAILED, EXPORT_FAILED, UNAVAILABLE, INTERNAL: read the drawing again, retry once, then tell the person.",
    "px_apply says saved: 'saved', 'pending' or 'unknown'. 'pending': Roam usually stores the drawing within a few seconds and always when it closes; px_revision shows it later. Do not tell the person to check.",
  ]),
});

export const TOPIC_NAMES = Object.freeze(Object.keys(TOPICS));

// { ok:true, topic, title, text } or { ok:true, topics:[...] } with no topic; { ok:false } for an unknown topic.
export function guideFor(topic) {
  const name = typeof topic === "string" ? topic.trim().toLowerCase() : "";
  if (!name) return { ok: true, topics: TOPIC_NAMES.map((t) => ({ topic: t, title: TOPICS[t].title })) };
  const found = TOPICS[name];
  return found ? { ok: true, topic: name, title: found.title, text: found.text } : { ok: false, topics: TOPIC_NAMES };
}
