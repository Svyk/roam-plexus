// px_guide (CLI-04, CLI-44, CLI-45, CLI-46): short how-to text for a model that calls the Plexus tools.
// Written for these tools. Keep the whole guide under GUIDE_BUDGET characters.
export const GUIDE_BUDGET = 12000;

const T = (title, lines) => ({ title, text: lines.join("\n") });

export const TOPICS = Object.freeze({
  "first-drawing": T("First drawing", [
    "1. px_create_drawing with page (a page title) and, if you like, ops. It opens the new drawing full-screen.",
    "2. px_read_scene: keep the revision.",
    "3. px_apply with expectedRevision, a new requestId and ops. All ops in one call are one undo step.",
    "4. px_check_layout, then px_export_image (svg) to look at the result.",
    "Example ops for two boxes and an arrow:",
    '[{"op":"add","element":{"id":"a","type":"rectangle","x":0,"y":0,"label":"Mix"}},',
    ' {"op":"add","element":{"id":"b","type":"rectangle","x":280,"y":0,"label":"Fill"}},',
    ' {"op":"add","element":{"type":"arrow","start":"a","end":"b"}}]',
    "Ids you choose (a, b) are only valid inside one call; the reply maps them to real ids.",
  ]),
  shapes: T("Shapes", [
    "Types: rectangle, ellipse, diamond, frame, text, line, arrow. Give x and y (top-left). width and height are optional when a label is given.",
    "label puts bound text inside a shape. To change it later, update the text by its labelId.",
    "Style fields: strokeColor, backgroundColor (a colour or 'transparent'), fillStyle, strokeWidth, strokeStyle, roughness, opacity.",
    "Group shapes with groupIds (a shared string). Put shapes in a frame with frameId.",
    "Example: " + '{"op":"add","element":{"type":"ellipse","x":0,"y":0,"label":"Start","backgroundColor":"#a5d8ff"}}',
    "Locked elements refuse changes: update {locked:false} first.",
  ]),
  arrows: T("Arrows", [
    "An arrow with start and end element ids needs no x, y or points; Plexus routes and binds it.",
    "start and end may be ids from earlier ops in the same call. You cannot bind to a label or to the arrow itself.",
    "Free arrow: give x, y and points as [x, y] pairs, the first one is [0, 0] relative to x and y.",
    "A label on an arrow sits at its middle.",
    "Example: " + '{"op":"add","element":{"type":"arrow","start":"a","end":"b","label":"then"}}',
    "Deleting a shape unbinds its arrows; the arrows stay.",
  ]),
  text: T("Text", [
    "Free text: type text, x, y, optional fontSize. Do not pass width or height; text sizes itself.",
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
    "src must be a base64 PNG, JPEG, GIF, WebP or SVG data URL of at most 4 MB.",
  ]),
  layers: T("Layers and groups", [
    "Order is creation order: later ops sit on top. A frame holds the elements whose frameId is its id.",
    "Moving a frame moves what is in it. Deleting a frame frees its children.",
    "Use groupIds to keep a card together: give each member the same string.",
    "Example: " + '[{"op":"add","element":{"id":"f","type":"frame","x":0,"y":0,"width":500,"height":300,"label":"Line 1"}},{"op":"add","element":{"type":"rectangle","x":20,"y":40,"frameId":"f","label":"Tank"}}]',
  ]),
  icons: T("Icons", [
    "px_apply has no icon op. Icons are a command: px_list_commands with query 'icon', then px_run_command with the row's id.",
    "The command asks for a search word and a choice; pass them as answers, one entry per prompt (an object for a form, an id or index for a pick).",
    "A row marked interactive needs a person and cannot be run by a tool.",
  ]),
  library: T("Library files", [
    "px_inspect_library takes the text of a library file and reports item count, per-item size, groups, bound text, missing images and a hash.",
    "It never changes a drawing. Check a file with it before you ask the person to import it.",
    "Use px_list_commands with query 'library' for the commands that import or insert library shapes; they need a person.",
  ]),
  errors: T("Errors", [
    "Every failure is {ok:false, code, error, recover}. Read recover first.",
    "BAD_INPUT: fix the arguments. NOT_OPEN: ask the person to open the drawing. STALE_REVISION: read again, resend.",
    "BUSY: a write is already running; retry after it returns. NOT_FOUND: wrong id. NEEDS_PERSON: skip that command.",
    "TOO_LARGE: ask for less. REFUSED_LINK: link must be null, [[Page]], ((uid)) or http(s). ALREADY_EXISTS: pick another name.",
    "WRITE_REFUSED, WRITE_FAILED, EXPORT_FAILED, UNAVAILABLE, INTERNAL: read the drawing again, retry once, then tell the person.",
    "px_apply says saved: 'saved', 'unsaved' or 'unknown'. 'unsaved' means Roam had not stored it yet; read again before you go on.",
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
