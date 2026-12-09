# Plexus

Region refs and crops for Roam's native Excalidraw.

Plexus turns part of a `{{[[excalidraw]]}}` drawing into a real Roam block (a "region"). A region renders as a cropped image wherever it appears: inline, in `((uid))` refs, and in embeds. Click the crop to open the drawing full-screen, zoomed to the region with a brief spotlight. Shift-click opens it in the right sidebar. Links in a region's caption are real Roam refs, so the region shows up in those pages' linked references.

## Create a region

1. Open a drawing full-screen (the expand icon on the drawing).
2. Select the elements you want, then press **Region** in the Plexus bar at the bottom of the editor. For part of a picture, select one image, press **Image region**, and drag a rectangle over it.
3. Plexus adds the region block under the drawing and copies `((uid))` to your clipboard. Paste it anywhere.

The caption defaults to the text inside the selection. Edit it like any block.

## Install

Roam Depot, Developer Extension URL:

```
https://svyk.github.io/roam-plexus
```

## Region syntax

Regions live as children of one collapsed `{{[[plexus-regions]]}}` block, the last child of the drawing block.

```
{{[[plexus-region]]: k=area d=<drawingUid> ids=<id>,<id> pad=10}} caption
{{[[plexus-region]]: k=rect d=<drawingUid> el=<imageElementId> f=<rx>,<ry>,<rw>,<rh>}} caption
```

`area` crops to the bounds of the listed elements plus padding. `rect` crops an image element to a fractional rectangle. `img` and `view` are reserved for Plexus Diagram. The button is left alone.

## Commands

The command palette holds two Plexus entries:

- Plexus: Commands... opens a searchable list of every Plexus action: 242 commands, your recent ones first, search ranked by labels that start with the query, then word starts, then the rest. The core commands cover new drawings, regions, mind maps, embeds, note cards, presenting, printing, audits, restore, templates, cache and settings. The groups below are added on top.
- Plexus: Mind map (Alt+Shift+M).

| Group | For | Examples |
|---|---|---|
| Arrows | Connect shapes and shape the arrows | Connect shapes, Make arrows elbow, Add next step…, Cycle arrowheads |
| Arrange | Spacing and sizing of the selection | Space evenly…, Same size…, Box with padding…, Box each group… |
| Lines | Turn shapes, freehand and lines into each other | Shape to line, Join lines, Taper stroke…, Pie wedge… |
| Text | Split, join and fit text | Split text into lines, Text to sticky notes, Font size up, Text on arc… |
| Style | Colours, strokes and fills | Adjust colours…, Darken fill, Stroke width…, Fill pattern… |
| Generate | Make shapes from rules or data | Year calendar…, Repeat selection…, Plot function…, Chart from table… |
| Select and view | Selection tools, view modes, zoom | Lasso select, Select similar, Zen mode, Zoom to… |
| Frames | Move between and tidy frames | Go to frame…, Next frame, Number frames…, Frames in a grid… |
| Images | Change an image on the canvas | Duplicate image as copy, Image to original size, Replace image…, Fit image to frame |
| Shape library | Keep and reuse shapes | Save selection as library…, Add selection to library, Import library file…, Insert from library file… |
| Import | Bring in SVG and icons | Import SVG…, Image to shapes, Insert icon…, Insert icon as image… |
| Frameworks | Thinking frameworks | Thinking framework…, Find framework…, Framework list as text |
| Links | Link shapes to pages, blocks and URLs | Link shapes to page…, Open link, Open link in sidebar, List links… |
| Paste | Clipboard to shapes | Paste as code block, Paste URL as link card, Paste lines as cards…, Paste table as grid… |
| Pens | Presets for the freehand tool | Pen preset…, Highlighter pen, Fine liner pen, Previous pen |
| Compass | Work with Roam Compass | Add Compass neighbours, Find page with Compass…, Compass trail to canvas, Show selection in Compass |
| Boards | Work with Plexus Diagram boards | Send selection to board…, Show on board…, Embed card from board…, Board to drawing… |
| Agent | Hand the selection to an agent | Copy selection for agent, Agent instructions |

Each command is one undo step. A command that needs input opens one small form.

The list exists because each palette entry costs every keystroke you type in Roam: Roam's key handler walks all registered commands, about 0.055 ms each, so 23 entries added about 1.3 ms per key.

Hotkeys are Alt+Shift+R (region), I (image region), P (present), M (mind map), E (embed), N (note card) and O (outline dock). R, I, P, E, N and O work while a drawing is open; M works everywhere and can be changed in Roam Settings > Hotkeys.

## Keys and gestures on the canvas

These work while a drawing is open full-screen. Alt-click, Escape and Enter need the selection tool.

- Alt-click on a stack of shapes selects the next shape down the stack, then the next, and so on.
- Lasso select (command list) draws a freehand loop and selects inside it. Shift adds to the selection. The default is to pick what the loop touches; "Lasso mode..." switches to fully inside for the session. "Lasso select (repeat)" keeps lassoing until you cancel.
- "Wheel zooms" (command list) makes the plain mouse wheel zoom at the pointer. It is off at start and toggles on and off.
- Escape clears the selection.
- Enter on one selected line opens point editing.
- P in the freehand tool goes back to the selection tool.

Escape and Enter do nothing while text is being edited, a menu or dialog is open, or a Plexus form or picker is showing.

## Compass and Plexus Diagram

Both are optional. The Compass and Boards groups use them when they are loaded; otherwise each command shows a toast ("Roam Compass is not available" or "Plexus Diagram is not available") and changes nothing.

- Compass: add a card's neighbours around it (all, or filtered), find a page, send the Compass trail to the canvas, show the selection in Compass, and write a typed relation between two cards. Pages already on the canvas are reused, not added again. The Compass switch in settings turns this group off.
- Boards: send the selection or a frame to a board, show a card on its board, embed a card from a board, turn a board into a drawing, open a board. Cards already on the board are skipped. Board writes happen only after you pick the board.

## Outline dock, drops and links in text

- Outline dock: the toolbar "Outline" button, Alt+Shift+O, or "Toggle outline dock" in the command list docks the drawing block's children beside the full-screen canvas, so you can type bullets while drawing. "Outline dock: show parent" (command list) shows the parent block's children instead. The dock width is dragged from its left edge and remembered.
- Drag a bullet from the dock onto the canvas to place it: no modifier embeds it, Alt links it, Shift places a plain label. Dragging the dock header places the page or block itself.
- Cmd-click (Ctrl-click off macOS) a `[[page]]`, `#tag` or `((block))` written in canvas text to open it; add Shift for the sidebar. Text with several links offers a chooser.
- Compass, when that extension is loaded: "Show in Compass" closes the open drawing and opens it in Compass, or the focused block, or the page. Hold Alt with the link click, or use the Compass button on a chooser row, to open that link. The Compass switch turns this off.

## Frames, slides and printing

- Toolbar "Frames": add a frame (A4, Letter, 16:9, 4:3, 1:1, Mobile), reformat the selected frame, "Slide" (wrap the selection), or add a 2x2 grid or a strip of four.
- Present from here (canvas menu, command list, region and frame refs) starts at a chosen frame. "Present this outline" turns a block's child refs into a deck. Press N for speaker notes ("Add notes" creates the notes block). The laser pointer and pen follow the laser color and fade settings.
- "Print frames..." prints one page per frame; "PNG per frame" downloads one PNG per frame. Page size and margin are in the settings dialog. Real printing in Roam Desktop is worth a check on your machine.
- Embed labels on the canvas follow the source block after a short delay. Pasting canvas elements into a Roam block pastes their text, one bullet per line.

## Diagrams from outlines

- Mind map layouts "Cause" and "Fishbone" turn an outline into a cause map; "Mind map: attribute blocks as edges" draws `Name::` blocks as labelled edges. Drag a node onto another to reparent it, or between siblings to reorder. Alt+Enter toggles a task node; the "Mind map tag colors" setting fills nodes by `#tag`.
- "Cause-and-effect from JSON..." inserts a chart from the Plexus Canvas schema. "Drawing to outline..." writes a drawing's text as an outline under a Plexus block; "Copy as Roam markdown" copies it.
- "Restore an earlier version..." lists this session's changes and versions saved on this device (not kept on encrypted graphs).
- `RoamPlexus.build()` and `scene(uid).addChart()` script the same from other extensions (`apiVersion` 5). `RoamPlexus.commands()` lists the command list and `RoamPlexus.run(id, { answers, timeoutMs })` runs one from a script (`apiVersion` 8); `timeoutMs` defaults to 20 seconds.

## Process flows (MM-12)

Choose "Mind map layout: Flow" to draw an outline as a process flow. The layout is set from the map menu or command list; Alt+L does not cycle into or out of it. Steps follow the outline, so drag only reparents (drop onto a step); every other drop snaps back, and Alt+P (pin) does nothing.

- **Steps.** The root is the start oval. Its child blocks are the main sequence, in outline order, with an arrow from each step to the next. A step's own children continue the sequence right after it, before its next sibling.
- **Decisions.** A step whose text ends with `?`, or that carries `#decision`, is a diamond. Its children are branches. Start a branch with `Yes:` or `No:` (any short label up to 12 characters works) and the label goes on the arrow; the step shows the text without the label. The block keeps the label, and F2 on the canvas edits the text only. A decision with branches has no arrow to the next step; each branch ends with an arrow to the step after the decision, unless the branch ends in a loop or merge reference or in a step tagged `#end`. A `#end` step has no outgoing arrows and is drawn as an oval.
- **Tags kept on the block.** `#decision`, `#end`, `#CCP` (or `#CCP1`), `#hazard`, `#lane/Name` and `#[[lane/Name]]` stay in the block string. The canvas shows the step without them, and F2 leaves them in place. `#CCP` and `#hazard` add a small chip at the step's top-right corner.
- **Loops and merges.** A child block whose whole text is exactly `((uid))` is not a step. It draws a dashed arrow from its parent step to the referenced step. It counts only when it has no children of its own, points at another step in the same flow (or the root), and is not a reference to its own parent block. Otherwise it is drawn as an ordinary step. If the target is folded away, the arrow goes to its nearest visible ancestor. Write and edit these blocks in the outline only.
- **Lanes.** A `Lane:: Name` child block, or an inline `#lane/Name` tag, puts a step in lane Name (the child block wins; with several tags the first counts). A step without a lane stays in the lane of the step before it in the sequence. Lanes are columns, left to right, in order of first appearance, and each is a frame named after the lane. Steps in the same lane flow top to bottom. Lane names are case-sensitive. Each lane frame also gets a region block under the drawing once; removing a lane later keeps its region.
- **Copy and delete.** Copying a branch copies its `((uid))` reference blocks, which still point at the original steps. Alt+Backspace refuses to delete a step that a reference block points to.
- **Keys.** Shift+Tab selects the step's predecessor. Tab adds a branch under a decision, otherwise the next step in its sub-sequence. Enter adds the next sibling. Edits to a branch label on an arrow are reverted; change the `Yes:`/`No:` prefix in the outline.
- "Mind map: attribute blocks as edges" is not used in flow layout.

## Templates and arrange

- "Insert template..." (drawing open) picks from eight built-in starters (HACCP flow, 5-Why, fishbone, Apollo cause map, SIPOC, swimlane, swab-site map, 16:9 slide) and your own templates, and places it at the centre of the view as one undo step. "New drawing from template..." (no drawing open) creates a drawing below the focused block, or on today's page.
- "Save selection as template..." asks for a name, saves the selection as a drawing under `Plexus/Templates` and reopens your drawing. Esc closes the picker without closing the drawing.
- Canvas menu "Plexus: Arrange >" lays out the selection: row, column, grid, equal size, box around, grid of images, frame children, swap two, untangle. Each is one undo step; bound arrows follow, bent arrows keep their shape, and mind-map nodes are skipped.

## Agent tools

Plexus registers tools on `window.RoamExtensionTools` (key `roam-plexus`), so an agent can call them through Tool Hub or Roam MCP `call_extension_tool`.

| Tool | Input | Returns |
|---|---|---|
| `px_list_regions` | `drawing_uid?`, `limit?` | region blocks (read-only) |
| `px_get_region` | `uid` | one region, its caption and backlinks (read-only) |
| `px_list_drawings` | `page?`, `limit?` (max 200) | `{ uid, pageTitle, pageUid, elementCount?, updated? }` |
| `px_read_scene` | `uid?`, `selectionOnly?`, `includeText?` | `{ uid, revision, open, elements, truncated }`; a closed drawing is read from its saved scene |
| `px_revision` | `uid?` | the scene revision, a short hash |
| `px_apply` | `uid?`, `expectedRevision`, `requestId`, `ops` (max 500) | `{ ok, revision, created, updated, deleted, receipt }` |
| `px_get_selection` | none | selected elements with their labels, bounds and revision |
| `px_list_commands` | `query?`, `group?`, `limit?` (max 500) | `{ commands: [{ id, label, group, interactive? }], count, total, truncated }`; `query` needs every word in the label, id or group |
| `px_run_command` | `id`, `answers?` | `{ ok }` or `{ ok: false, error }`; always a scripted run, so nothing opens |
| `px_export_image` | `uid?`, `format` (`png` or `svg`), `selectionOnly?`, `maxWidth?` | PNG data URL of the saved drawing, or SVG of the open one |

`px_apply` writes only the drawing open full-screen, as one undo step through the write guard. Ops are `add`, `update`, `delete`, `move` and `select`. An arrow or line with both `start` and `end` element ids (existing, or added earlier in the same ops) needs no `x`, `y` or `points`; a label is edited through the shape's `labelId`. A `link` is `[[Page]]`, `((block uid))`, an http(s) address or `null`. Bound arrows the ops did not edit follow the shapes they moved. A wrong `expectedRevision` returns `stale` and writes nothing; one invalid op fails the whole call; the same `requestId` again returns the first receipt without writing. "Copy selection for agent" and "Agent instructions" in the command list copy the selection as JSON, or a short guide, to the clipboard.

From a script, `window.RoamPlexus.commands()` returns `[{ id, label, group, interactive? }]` for the command list and `window.RoamPlexus.run(id, { answers, timeoutMs })` runs one, resolving to `{ ok: true }` or `{ ok: false, error }`. A run with an `answers` array is scripted: forms and pickers take the answers in order (an object per form, an id or index per picker), nothing opens, file pickers never open (the command shows a toast and stops), and only one scripted run is active at a time. `timeoutMs` defaults to 20000 and is held between 1000 and 120000. Rows that need a person (a dialog, a file, presenting, exporting, moving to another view) carry `interactive: true`; a scripted run of one returns `{ ok: false, error: "This command needs a person" }` and does nothing. A scripted run never downloads a file or starts the lasso. A run without `answers` is interactive and opens its forms and pickers as usual. `px_run_command` uses the same call with the default timeout and is always scripted: with no `answers`, a command that asks for input stops at its first prompt.

## Development

```
npm ci --ignore-scripts
npm run check
```

Edit `src/`; `extension.js`, `extension.css`, and `deploy/` are generated. See `docs/spec-plexus.md` and `docs/phase1-contract.md`. `docs/spec-obsidian-parity.md` is the parity ledger: every Obsidian Excalidraw behaviour and where Plexus stands on it.

To add a command pack, create `src/packs/<name>.js` that exports `id`, `group` and `commands(env)`, keep the pure logic in `src/model/`, and run `npm run build`, which regenerates `src/packs/index.js`.

## Licensing

MIT. Obsidian Excalidraw and K-Plex are AGPL; only their ideas were used, no code. Bundled icons are from Lucide (ISC); see THIRD_PARTY_NOTICES.md.
