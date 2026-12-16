# Changelog

All notable changes to this project follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.66.0] - 2026-12-16

### Added

- **Margin notes**: select a note on the canvas (a text, or a shape tied to a block) and one or more clippings, run "Link note to highlights", tick the highlights the note is about and give each link a label (default "about"). Each link is written under the note's block as a `label:: ((highlight))` attribute, so other tools can read it, and drawn as a labelled arrow to an invisible anchor over the highlight that moves with its clipping. A plain text note first becomes a block under the drawing's Notes. A link already in the graph is not written or drawn a second time, and a reserved label ("quote") or one with a colon is refused before anything is written. Undo on the canvas takes the arrows away and leaves the links in the graph. A text that already links to a web address or a page is refused instead of relinked, and if writing a link or changing the drawing fails, nothing is linked and no stray note block is left under Notes.
- **Margin notes**: "Draw links from the graph" draws the arrows for links made elsewhere (the outline, another drawing, the margin notes extension) that the drawing does not show yet, and says how many it drew and how many were already there. It never writes to the graph.
- **Margin notes**: select one margin arrow and run "Relabel margin link" to give the link a new label: the note's `old:: ((highlight))` attribute becomes `new:: ((highlight))` and the arrow's label changes with it. A reserved label ("quote"), one with a colon or an empty one is refused with the reason and nothing is written. "Unlink margin link" removes that one link from the graph (the one reference, and its attribute block only when that was its last value) and its arrow from the drawing; the note block, its text, the other links and the anchor on the clipping stay. Undo on the canvas brings back the arrow or its old label and leaves the graph as it is. An arrow whose link is no longer in the graph never stands for another link: Unlink removes only that arrow and says so, and Relabel changes nothing and says so.
- **Margin notes**: `window.RoamPlexus.marginLinksOf(drawingUid)` returns one row per link of the notes on a drawing, `{ note, target, label, quote, onCanvas }`, read from the graph; `onCanvas` says whether the drawing shows an arrow for that link. It is read only. `apiVersion` is 12.
- **Drop chutes**: select a frame and run "Make a drop chute for this frame" to park a `→ name` pill for it. Elements dropped on the pill move into the frame, and the drag and the move are one undo step. The pill follows the frame's name and shows how many elements it has sent since the drawing was opened; a click on it jumps to the frame and offers "Back" to the view you came from. When the frame is deleted the pill turns dashed, says "(deleted)" and takes no drops. A drawing with no chute pays nothing for the feature.
- **Lift a photo…** (experimental): a handwritten note tied by an arrow or a line to highlights in a clipping becomes a note block under the drawing's Notes, with a `label:: ((highlight))` link per highlight (one attribute per label) and a labelled arrow to each. The lift dialog lists each note's links with a tick and a label, says what each link will write, and counts what goes to the graph ("1 note, 2 links"). A link to anything other than a highlight in a clipping stays an arrow only, and lifting the same photo again adds nothing. This is covered by tests and has not yet been checked in a live graph.

### Fixed

- **Lift a photo…**: when writing the PDF highlights fails, the lift now draws nothing and Apply stays open to try again, and highlights that landed before the failure are remembered, so Apply again does not write them a second time. Before, the ink was drawn anyway and a retry could write those highlights twice.

## [0.65.1] - 2026-12-15

### Fixed

- **Lift a photo…**: a thin sliver of highlighter that the photo reader splits off the top or bottom of a band joins that band, so one stroke of highlighter writes one PDF highlight instead of two.

## [0.65.0] - 2026-12-15

### Changed

- **Lift a photo…** runs on the newer shared lift core. It reads the sheet code more reliably on sparse sheets, offers to drop a photo as a lift in about a tenth of a second, and warns with corner handles when the paper corners look wrong (Retry uses the corners you set). Pen ink always lands in the lifted-ink group, even under notes, arrows and sidebars. A closed pen shape no longer becomes a highlight, and an arrow end that points at a blank note stays unbound. Lifting the same photo again adds nothing that the drawing already shows. A photo with too much ink or texture, or a drawing with no printed sheet, now gets a plain message instead of a bad lift.

## [0.64.0] - 2026-12-14

### Added

- **Clippings**: "Clip PDF selection" puts the selected passage of a Roam PDF reader on the open drawing as a picture of the real page region, with the page's highlights, pen notes and typed notes painted over it. Highlights are read from the PDF's home page, and the clip edges settle on white space between lines. It writes the same source pin as Plexus Diagram (an existing pin that overlaps by 90% is reused). Block menu "Plexus: Clip to drawing" on a PDF highlight clips that highlight. "Refresh clipping" redraws selected clippings after highlights or notes change.
- **Print for markup**: "Add lift marks" in the print dialog prints corner marks and a sheet code on each page (20.5 mm margin) and records each sheet, with its print settings, under the drawing block's "Print sheets".
- **Lift a photo…**: reads a photo of a printed sheet, matches the sheet record and shows a preview before anything changes. Apply is one undo step: pen becomes ink, highlighter over a clipping becomes a real PDF highlight on the PDF's page, other highlighter becomes a translucent band, and notes and arrows are linked to what they touch. Lifting the same photo again adds only new marks. A photo of a marked sheet dropped on the drawing offers "Lift onto drawing" or "Insert as picture". "Show or hide lifted ink" toggles the lifted ink; setting "Keep lifted photos" keeps the photo under the sheet record. The lift core is shared with Plexus Diagram.

### Fixed

- Print: frames with names on keep their picture aspect (no vertical squeeze).

## [0.63.0] - 2026-12-14

### Added

- **Compact right-edge Tools rail with 5-column Utility / Export / Insert grid popout**:
  - The slim right-edge `rail` now carries a top **Tools grid** toggle button that pops out a repositionable 5-column **Utility / Export / Insert** quick-grid popup right beside the rail (draggable by its top grip, double-click grip to snap back beside the rail, dismissible via toggle button, click-outside, Escape, or close button) while keeping the slim right-edge strip anchored with quick access to **Tools grid**, **Insert file**, **Embed**, unified **Browse**, pinned commands, and pens.
  - Subscribed Tools layout reflow to `onSidePanelChange` (with a microtask pass after sibling edge-tab updates) so the rail and its popout follow opening/closing Browse immediately, and widened `.plexus-dock-quickgrid` to `186px` so all 5 icon columns fit cleanly without clipping. Standalone `island` and `grid` modes remain unchanged.

### Fixed

- **Stuck `.block-highlight-blue` drag-selection in Drawing Notes and flipped card backs**:
  - Scoped the empty-space `mousedown` `.closest(...)` check in `src/view/flip-draw.js` and `src/view/flip-layer.js` to targets inside `panel`/`root`, fixing dead code where `.closest(".rm-block, .roam-block-container")` climbed past the Notes panel to the drawing's own ancestor `.rm-block`.
  - Relayed `mouseup` from the flipped Drawing Notes panel (and `outer` while flipped) directly onto `document.body` so Roam's wrapper `<div>` above `.excalidraw-outer-container` (`onMouseUp: stopPropagation`) can no longer swallow `mouseup` before Roam's document bubble handler disarms block drag-selection. Added `tabindex="-1"` to `.plexus-flip-panel` and cleared active highlights when switching `Drawing <-> Notes`, switching notes scopes, or closing.

## [0.62.1] - 2026-12-13

### Fixed

- **Empty drawing welcome mount timing**: attach listeners, `ResizeObserver`, and a brief post-open `isLoading` check so the Plexus welcome emblem mounts reliably in Roam once Excalidraw finishes its initial `isLoading` phase, when expanding an inline drawing to fullscreen, or when clearing the last shape off a drawing.

## [0.62.0] - 2026-12-13

### Added

- **Unified Browse Filter popover, compact VRM toolbar & 1-click tile collection toggle**:
  - Compact icon-only toolbar row in Browse with **Filter** popover (checkboxes for asset types, **Has named frames**, and custom **Roam asset groups**, plus `Select all` / `Select none` / `Done`), **Multi-select** mode toggle, **Grid/List** toggle, and **Browse settings**.
  - 1-click **Collection** bookmark button right on every tile (highlights when already collected), without opening the `•••` menu.
- **Roam-native asset groups & default insert width**:
  - Configure custom Roam asset groups (`Name = #tag`, `Page/*`, `Attr:: value`, or `/regex/i`, stored cleanly across both Browse settings and Plexus/Roam settings) and a **Browse insert width (px)** setting that proportionally scales inserted icons and library shapes (including line/arrow points and stroke widths).
- **Compact 5-column Utility / Export / Insert quick-grid for Tools**:
  - New `grid` layout in `tools-dock-layout` (`island`, `rail`, `grid`) and **Tools panel: compact grid** command (`pack.toolsdock.grid`) grouping Utility, Export, and Insert commands into a 5-column icon-only popup grid.
- **Unique Plexus empty-drawing welcome screen**:
  - Blank drawings display a bespoke hand-sketched **Plexus** constellation/astrolabe emblem, read-only graph drawing milestone rank (*Spark of Thought* → *Grand Cartographer*), and 4 clickable Plexus shortcuts (zero support/social clutter). Fully click-through (`pointer-events: none` outside the buttons), adapts to canvas light/dark theme, hides automatically in short embeds, vanishes on the first element, and is toggleable via **Empty drawing welcome** (`empty-welcome`).

## [0.61.0] - 2026-12-13

### Added

- **LaTeX live stroke recolour & selection-bar actions**: selecting a LaTeX formula and changing its stroke colour re-renders the SVG in place after a short debounce (with undo-safe and non-looping tracking), alongside a new **LaTeX colour…** command and **Edit LaTeX** / **Colour** buttons on the selection bar.
- **Compact right-edge vertical rail for Tools**: new `tools-dock-layout` setting (`island` or `rail`), **Tools panel: compact rail** command, and a one-click header toggle that docks Tools as a slim vertical strip along the right edge while tracking open sidebars.
- **One-click Convert to pie slice**: new **Convert to pie slice** command (`pack.lines.pie-slice`, exposed in commands, selection bar, and canvas right-click menu) turns any single selected ellipse (including one with a bound label) immediately into an interactive 270° pie wedge with drag handles and zero dialogs.
- **100,000-shape synced Visual Library & Browse VRM upgrades**:
  - Transparent Roam page sharding (`SHARD_TARGET = 2000` shapes/page, spilling overflow into `Plexus/Libraries/<Name>/__shard_<n>`), seamless across reads, counts, moves, copies, collision-checked renames, and deletes.
  - Lightweight 2-level metadata pull-watch (`WATCH_PATTERN` + `libraryPageFingerprint`) that catches shape, category, keyword, and data-block edits without serializing multi-MB payloads.
  - Exact 1/2/3-gram inverted search index above 5,000 shapes (complete prefix and mid-word substring matches plus instant zero-hit queries), zero-recompute virtual scrolling with `MAX_SCROLL_HEIGHT` guard, adaptive search debouncing, bounded IndexedDB thumb eviction (`THUMB_MAX_ENTRIES = 15,000`), and bounded usage LRU.
  - Cross-device synced Browse favourites and collections on `Plexus/Collections` (`collections-sync.js`) with LWW timestamps, 90-day capped tombstones, echo suppression, and zero writes on open.
  - Drawings **Has frames** filter chip, inline split bottom frame drawer, Library live shape count badge, and compact `<select>` library switcher when >6 graph libraries exist.

## [0.60.0] - 2026-12-13

### Added

- **Read-only date-delta & overdue badges (`GRAPH-9` safe half)**: new **Date badges…**, **Hide date badges**, and **Overdue summary** commands (`datebadges` pack, strictly read-only, zero graph/scene writes, zero idle cost). Reads `Due::` (with read-only `BT_attrDue` fallback), any discovered date attribute, or `Edited` (`:edit/time`) across both regions and linked/embedded canvas cards, rendering viewport-synced outlines and high-contrast pills (`3d overdue`, `Today`, `in 4d`, `Done`, or age `14d ago`) with a bottom-right legend, refresh button, click-to-zoom, and Escape/× dismissal. Completed items (`{{[[DONE]]}}` or finished `Status::`) never read as overdue.
- **Native table-to-chart builder (`EXP-7` upgraded)**: **Chart from table…** now parses Markdown pipe tables (in addition to TSV/CSV/semicolon), auto-prefills tabular clipboard data, adapts automatically to dark canvases, and adds five native chart types — **Stacked bars**, **Horizontal bars**, **Pie**, **Donut**, and **Scatter** — alongside Bars, Lines, and Radar, with optional value labels and high-to-low / low-to-high sorting. New **Chart from selection…** extracts a selected grid of boxes or text into a chart beside the selection in one undo step, and `tableTextFromBlock` reads Roam `{{[[table]]}}` outlines.
- **On-demand read-only canvas graph analysis (`GRAPH-4`)**: new **Shortest path between selected**, **Trace connected flow…** (downstream / upstream / both with hop pills), **Analyse canvas hubs & degree** (with Brandes betweenness centrality capped cleanly at 300 shapes), **Show connected components**, **Find arrow cycles** (iterative Tarjan SCC), and **Clear graph analysis** (`graphanalysis` pack). Renders a viewport-synced dim veil, coloured outlines/edge strokes, badges, and a legend with "Select matching" and Escape/× dismissal — zero scene/graph writes and zero idle listeners.
- **PDF-to-canvas inside Plexus Extras (`EXP-8`, `CMD-069`, `CMD-070`)**: new **Insert PDF pages…** command (`extras` pack) paired with **Plexus Extras 0.3.0** (bundling Apache-2.0 `pdfjs-dist` 4.10.38 self-contained with in-memory worker; core `extension.js` stays 100% zero-dependency). Picks a local PDF (up to 50 MB), lets you pick page ranges (up to 30 pages), sharpness (`1.5x`/`2x`/`3x`), layout (`Column`/`Row`/`Grid`), optional named frames per page, and optional lock for markup, inserting all pages in one undo step.

## [0.59.0] - 2026-12-13

### Added

- **Vector SVG for closed drawings and regions (`API-52`, `API-03`)**: pure zero-dependency `scene-svg.js` renders closed drawings and closed vector regions (`area`, `group`, `frame`, `cframe`, `rect`, `poly`) as real vector SVG (`vector: true, raster: false`) in `RoamPlexus.renderRef`, `px_render_ref`, and `px_export_image`, with optional `{ raster: true }` fallback and automatic raster fallback when a closed drawing contains images without decrypted `files`.
- **Auto-reroute for elbow arrows**: moving or resizing a bound shape through a Plexus command now re-routes attached elbow arrows around both shapes without crossing them and repositions arrow labels.
- **Pen steadiness, pressure curves, and stabilizer preview (`SET-45`)**: pen presets support **Steadiness** (`streamline`, 0–1) and **Pressure curve** (`easing`), plus a passive live steadied-stroke preview overlay while drawing (setting `pen-stabilizer-preview`).
- **Midpoint snap and saved arrow binding (`FORK-38`)**: setting **Snap arrows to shape midpoints** (`midpoint-snap`) snaps newly bound arrow ends onto the approached face midpoint, and toggling arrow binding persists across drawings (`plexus-binding-enabled`).
- **Local file attach and rich zero-network URL cards (`VIEWB-54`)**: `file://`/`ftp://` image placeholders show protocol + filename and open a local file picker on Alt-click or via **Attach local file…** to replace the placeholder in one undo step; pasted/created web URL cards render locally with a deterministic coloured monogram, title, domain/path, protocol badge, and Copy/Open buttons with zero network fetches.
- **Per-frame settings (`CMD-046`)**: **Frame settings…** configures enabled, name, outline, and clip per frame plus global frame rendering; disabled frames are skipped by Next/Previous frame.
- **Canvas authoring & behaviours (`FORK-21`, `SCR-70`, `FORK-25`, `SCR-63`, `SCR-131`, `SCR-62`, `FORK-50`, `FORK-04`, `FORK-15`, `FORK-07`, `SET-35`)**:
  - Draw-to-shape live recognition badge and automatic end binding on drawn lines/arrows; double-tap pen/touch quick text editor and **Quick edit text…**.
  - Interactive drag handles on pie wedges and split-ellipse arcs (with 15° Shift snap and dashed preview).
  - Adaptive `< 0.5 px` curve sampling for Boolean shape operations; live-preview **Speech bubble…** editor with starburst, whisper, and caption styles and angle tail aiming.
  - Configurable **Auto layout…** (algorithm, node/layer gaps, straight/elbow/curved/none routing, alignment, compact packing).
  - Live-preview **Mermaid editor…** with starter snippets, sequence and class diagram support, and in-place diagram frame updates.
  - Drag unlocked shapes through an overlying locked shape; **Remember** button on multiline paste toasts; **Input device…** (`auto`/`mouse`/`trackpad`) and opt-in `middle-drag-zoom`; **Fit on resize…** (`off`/`unchanged`/`always`).
- **Links, cards, Browse, cache TTL, and remembered choices (`CMD-065`, `VIEWB-37`, `CMD-089`, `VIEWB-46`, `VIEWB-3`, `VIEW-19`, `VIEWB-29`, `NEW-06`, `NEW-33`, `VIEWB-35`, `SET-11`, `NEW-19`, `VIEWB-7`, `SET-79`, `SET-74`)**:
  - Link aliases in **Link details…** and **Edit link and alias…**, `[label](url)` and `#tag`/`#[[tag]]` text links, and token-aware embed wrapping (`wrapTokenAware`) that never splits links or tags.
  - Copy-or-move prompt when moving cards/notes whose block lives outside `Notes`; **Render block as image…** and **Paste text as Markdown image…**.
  - **Copy selection as Roam link** (`((region))`) and pasting Excalidraw clipboard shapes into Roam blocks as region links (`paste-canvas-as`).
  - Browse rule filter (`/regex/`, `Attr:: value`, `#tag`) and **Insert into frame…** / insert picker frame selector.
  - Reusable **Remember my choice** on prompts (`remembered-choices`, "Ask again" toast, **Reset remembered choices**).
  - **Drawing thumbnail anchor** option, region ref anchors + apply-to-all copies, render scale/format pickers with adaptive 3x quick look, `figure-width` setting, and `cache-retention-days` cache TTL pruning.
- **Mind map, Writing Machine, slides, print, and occlusion (`SCR-34`, `SCR-25`, `SCR-75`, `REL-10`, `SCR-55`, `NEW-41`, `SCR-59`)**:
  - **Mind map: fold to a level…**, `mind-map-fold-keeps-nested` setting, and **Mind map boundary style…** for `Alt+B` and `Alt+Shift+B` boundaries.
  - **Drawing to outline…** gains Roam/Markdown heading levels, custom templates (`{{title}}`, `{{text}}`, `{{edge}}`, `{{ref}}`, `{{depth}}`), inline/nested arrow labels, cycle-safe spatial fork order, visual front `((uid))` embeds, and an options dialog.
  - **Presenting options…** gains **Edit zoom** (`keep`/`fit`/`50–200%`) and **Fade level** (`0–100`).
  - **Print or save as PDF…** and **Print handouts…** gain a separate **Include frame outlines & names** switch that keeps frame clipping intact.
  - Image occlusion cards support customizable `occlusion-card-template` (`{{question}}`, `{{answer}}`, `{{label}}`, `{{tag}}`).
- **Public API v11, pure-JS PDF writer, floating side panel, agent tools, and library updates (`API-03`, `API-23`, `API-33`, `API-48`, `API-56`, `API-77`, `SCR-12`, `API-80`, `API-95`, `SCR-43`, `CLI-22`, `CLI-34`, `CLI-45`, `NEW-03`)**:
  - `RoamPlexus` v11 adds `exportWithGrid` on SVG/PNG exports, `scene.add`/`scene.update` z-order and `repositionCursor`/`scrollIntoView`, `geometry.commonEdge`, `scene.toClipboard`, pure zero-dependency `createPDF` & `getPagePDFDimensions`, `attachSuggester`, and `RoamPlexus.mindmap`.
  - Side panel gains dock/undock floating mode, header drag, corner resize, viewport clamping, and persisted floating/tab state per graph.
  - `px_export_image` gains `images: "thumbnail"` and `imagePolicy` with `imageReceipt`; `px_guide` adds `contours`, `polygons`, `joins`, and `strokes` topics (19 total); agent errors include `category`, `retryable`, `aliases`, and `px_status` exposes `errorCatalog`.
  - **Check library updates…** compares synced libraries that have a `Source::` link and offers to update or add new shapes on demand.

### Fixed

- **Back-of-the-card stuck blue block selection**: `flip-draw.js`, `flip-layer.js`, and `embeds.js` no longer swallow `mouseup`/`pointerup`, so Roam always finishes block drag-selection; clicking empty panel space or pressing `Escape` while `.block-highlight-blue` is active clears the highlight cleanly without closing the flipped view or leaking `Escape` to Excalidraw.
- **Process-flow loop arrows when folding (P13)**: folding a flow node that hides a loop arrow's source now re-anchors the loop arrow to the nearest folded ancestor instead of dropping it, and restores original arrows cleanly on unfold.

## [0.58.0] - 2026-12-12

### Added

- Nested drawing cards flip in place to their own `Notes` back (or non-internal children when "Drawing back shows" is set to all children), with an **Open drawing** button and an explicit **Flip back (`Esc`)** button on every flipped card header. Labels, peek popups, attribute chips, `Also on:` uses, study decks, and "Include backs" exports all resolve nested drawing backs without leaking `Name::`, `roam/meta::` options, or `{{[[plexus-*]]}}` containers.
- "Backs to outline…" gains **Follow arrows from selection** (ordered spatially top-to-bottom / left-to-right, nesting forks, labeled arrows, and plain heading boxes, cycle-safe, and detecting root entry points when a whole flow is marquee-selected) plus **Include visual fronts** to embed nested drawing fronts alongside their notes.
- Setting **Card back template** (`card-back-template`) seeds newly created card backs with a multiline indented Roam outline (preserving `Summary::`, `[[Page]]`, `#tag`, and `{{[[TODO]]}}` while stripping recursive drawing/Plexus macros). "New note cards go" (`card-home`) gains **Under the drawing's Notes** (`notes`).
- **Plexus: Flip note to drawing** (in Roam's `Cmd+P` Command Palette and Plexus's command list) flips any Roam block or page to its drawing, creating a child drawing full-screen on demand. Flipped drawings add a **Drawing notes | Page notes / Parent notes** switcher with a read-only parent heading, scope dots, and "Open in sidebar".
- **Add back-of-note card…** creates a note under the drawing's `Notes` (seeded from body or Card back template) and places it on the canvas as a live embed card or an annotatable Markdown image.
- **Add card frame…** stamps modular index-card frames (`Card 1×1`, `2×1`, `1×2`, `2×2`), placed beside existing frames with sequential frame orders when slides already exist.
- Canvas right-click menu adds **Plexus: Flip shape** and **Plexus: Flip drawing** with the flip hotkey hint.

### Changed

- **Selection to new drawing…** (Deconstruct) prefills a **Card name** (`Name::`) from the selection and offers to move linked backs (plain links, alias links, bound text, embed cards, and Markdown images under `Notes`) into the new nested drawing's `Notes`. "Delete the new drawing" refuses deletion if user notes or blocks live under the drawing.
- Alias links (`[label](((uid)))`) on shapes and bound text now flip like plain block links.
- Changing "Drawing back shows" or "Card attribute" in Roam Depot or Plexus settings refreshes badges and chips on the open drawing right away.

## [0.57.0] - 2026-12-12

### Added

- "Merge both" on the banner that appears when another window saves over edits made here. It keeps the shapes each side changed, and where both sides changed the same shape it keeps the newer one. A toast says "Merged: N of yours, M of theirs". The setting "Merge automatically when another window saves over my changes" (off by default) merges without the banner and offers Undo.
- "Pin owner and due…" sets an owner and a due date on a comment pin. They are written as `Owner:: [[Name]]` and `Due:: [[Date]]` under the comment block. The pin shows the owner's initials and a short date, red when overdue and grey when done.
- "Comment on region…" adds a Roam comment to a region (from the region chip's right-click menu, the block menu or the command). Region chips and gallery tiles show "N comments"; a click opens the thread in the sidebar.
- `{{[[plexus-sketch-log]]}}` lists the drawings changed on a day (the daily page's date, or today on any other page) as tiles with a line such as "2 regions, 2 backs changed". "Insert sketch log" adds it to today's daily page.
- "Present regions…" and a Present button on gallery blocks show the regions a gallery filter picks as full-screen slides: arrow keys, Space, Home and End step, O opens the region in its drawing, Esc closes. Small crops are shown at up to three times their size instead of stretched.
- Browse: frames dragged onto the canvas land as embed cards of the frame's region (one is made if the frame has none), and images from the Images tab land as copies.
- Mind maps: a block that is only an image, `![](url)`, draws as the picture.
- Setting "Hide comments in embedded text" (on by default) drops `%%…%%`, `<!-- … -->` and `{{comment}}` from embed cards.
- `RoamPlexus.renderRef(ref, { format: "svg" })` also works for a closed drawing or region. The result wraps the picture in an SVG and says `raster: true`; vector SVG still needs the drawing open.
- ftp and file image links draw a labelled placeholder ("FTP link: host", "Local file: name") in closed pictures, and in an open drawing a small mark on the image copies the link.

### Changed

- "Update all uses…" saves "Before updating shape <name>" as a restore point on this device before it changes a drawing, so the step can be undone after a reload (not on encrypted graphs).

## [0.56.0] - 2026-12-12

### Added

- "Update all uses…" for a shape saved in a graph library: every placed copy, in every drawing, open or closed, is swapped for the current version of the shape. Each copy keeps its place, size and rotation, and arrows tied to it stay tied. The open drawing changes as one undo step, and each closed drawing gets "Before updating shape <name>" in "Restore an earlier version…" for the session. Locked copies are skipped. Reach it from the shape's ⋯ menu in Browse, the "Update all" button under "Used in N", or "Update all uses of this shape" with a copy selected.
- Browse: a selection of several kinds (drawings, regions, icons, shapes) dragged onto the canvas, or inserted with + or Enter, lands as one row centred on the drop point and one undo step. Pages and blocks in the same selection still go in. Dragging several tiles shows an "N items" chip.

### Changed

- Region chips, gallery tiles and region labels without a caption read the words inside the region (shape labels first, then free text, then arrow labels) or the frame name, instead of "Drawing · area" or "area 1".
- "Where used" rows show the text of block references instead of `((uid))`.
- The region colour legend sits bottom right, above the zoom controls, clear of the style panel and the minimap.
- In the compare view, arrow labels sit at the middle of the arrow on a background, so lines no longer run through them.

### Fixed

- A drop on the Browse panel itself no longer inserts anything.

## [0.55.0] - 2026-12-12

### Added

- When another window or device saves an open drawing over edits made here (Roam replaces the open scene with the saved one), a banner says "Another window saved over N of your changes" with "Bring mine back" (one undo step), "Keep theirs" (your copy stays in "Restore an earlier version…") and "Compare". New setting "Warn when another window saves over my changes" (conflict-guard), on by default.
- "Compare with an earlier version…": a read-only view of a drawing as of a saved or session version, drawn as outlines, with removed shapes red, changed amber and added green. "Then" and "Now" switch sides, ◀ ▶ and the arrow keys step through versions, wheel and drag zoom and pan, a click on a shape finds it in the drawing, and "Restore this version" restores it. Rows in "Restore an earlier version…" have a Compare button.

### Fixed

- The restore dialog opens above the tools dock.

## [0.54.0] - 2026-12-12

### Added

- "Colour regions by…" colours a drawing's regions by an attribute of their back (Status:: open, Score:: 4) or by how many blocks reference them, optionally in the last N days. Numbers use five YlOrRd steps (whole numbers get whole-number steps), words get one colour each with the rest grey, and a legend with counts sits in the corner; its × or Esc turns it off, as does "Stop colouring regions". Read only.
- Region gallery block `{{[[plexus-gallery]]: filter}}`: the live crops of every region a filter picks, as tiles that open the region. Filters: `[[Page]]`, `#tag`, `Name:: value`, `drawing ((uid))`, or blank for this page, with `limit=N` and `sort=newest|drawing`. Command "Insert region gallery…" adds one below the current block.
- "Where used" lists every block that references the selected shape, its back or the regions it sits in, grouped by page; a row opens in the sidebar.

### Fixed

- Forms open above the tools dock.

## [0.53.0] - 2026-12-12

### Added

- `scene.describe()` and `RoamPlexus.describe(uid)`: a compact description of a drawing, open or closed, with frames, labelled shapes, region labels, embed cards and arrows, each with a `((uid))` citation where a block backs it, plus a short text outline. A region without a caption is named after what it holds; a card without a label takes its block's text.
- Agent tool `px_describe` (json or text), named in the agent guide as the cheap first look.
- `RoamPlexus.renderRef(ref, opts)`: renders a region block, a drawing block, `{ drawing, frame }` or `{ drawing, ids }` to SVG or PNG. An open drawing renders from its live scene (scale 1 to 4, padding, theme); a closed drawing gives PNG from the saved picture, and SVG answers `NEEDS_OPEN`.
- Agent tool `px_render_ref`.

## [0.52.0] - 2026-12-12

### Added

- TODO and DONE show as ☐ and ☑ in embed cards, transcluded text and block-ref words on the canvas. New setting "Show TODO and DONE as checkboxes" (embed-task-glyphs), on by default. The block keeps its macro; a canvas edit that writes back drops the glyph.
- Export drawing: Fixed width and Fixed height (px, 1 to 8192) and Fit (Fit inside or Fill). The picture is centred on a canvas of exactly that size.
- New setting "Default template for new drawings" (default-template). The new drawing commands fill a fresh drawing from that template or starter; "New from template" is unchanged. An unknown name shows one toast.
- "Go to frame…" ranks frames by fuzzy match: typing "flwc" finds "Flowchart".
- "Paste code as image…" (form prompt) and "Edit code image", which copies the code text of a code picture to the clipboard.
- Cold pictures (region crops and closed drawings rendered by Plexus) draw images that have a web address instead of a grey box. A placeholder with the host name shows while the picture loads.

### Fixed

- The embed label refresh keeps the task checkbox and follows TODO to DONE.
- Frame crops draw the frame's name once, at Excalidraw's position, and cover the parts of neighbouring shapes outside the frame.

## [0.51.0] - 2026-12-12

### Added

- Study cards: one card at a time in drawing order. Space flips, arrows move, Shuffle mixes them, Esc stops and restores the view. "Study cards where…" keeps only the cards whose back has an attribute (a name, and optionally a value).
- "Backs to outline…" writes a new page with each card's label and its back as an embed (a block card is one embed). The drawing's Notes come first, without the blocks that are card backs. An attribute filter is optional.
- "Include backs" in the export and print dialogs (setting export-backs): numbered markers on the picture and a notes panel or notes pages. The text size scales with the picture.
- Outline marks for backs and Notes: "Back of "<label>" in <drawing>" and "Notes of <drawing>". Click one to open the drawing full screen, zoomed to the shape and flipped. New command "Open on its drawing". Only the topmost Notes line is marked, and there are no marks inside Plexus panels.
- Back faces: Notes/Children and References tabs with counts; Alt+Shift+F cycles the faces; "Zoom to back" fits the back; "Open as full note"; an "Also on" list when a back is shared; "Pick any block…" uses any block as a back; peek on badge hover; "Flip all" and "Flip all back".
- Roam attribute model: the back header lists the back block's attributes (read from `Name::` child blocks, and from harcs when the graph has them). A front chip shows one chosen attribute (setting card-attribute). Exports print `Name: value`.
- Mind maps: a node whose block is exactly `$$...$$` draws as a formula picture. New command "Reset LaTeX size".

### Fixed

- Region links are not backs: no badge, not studied or exported, and Alt+Shift+F says "This shape links to a region".
- Embedded cards no longer cover Excalidraw's zoom, undo and help controls, the toolbars, the properties panel, the minimap or the Plexus toolbar.
- An open back follows edits to its block, including children added while it is open.

## [0.50.0]

- A full-screen drawing has a breadcrumb bar: Back and Forward between the drawings you opened, the page and parent block (click to open, Shift-click for the sidebar), the drawing's name (click to rename it) and a switcher that searches every drawing in the graph. Opening the page from the bar leaves a "Back to drawing" chip on the page.
- Flip the card: Alt+Shift+F with nothing selected turns the drawing over to its Notes, a child block of the drawing that is made the first time you write there. The Drawing | Notes toggle in the breadcrumb bar shows a dot when the back has text, and Esc turns it back. A setting can show all of the drawing block's children instead.
- Alt+Shift+F on a selected shape shows its back on the canvas: its own note (made under the drawing's Notes block and linked from the shape), the children of an embedded block card or the linked references of an embedded page card. A shape or card whose back has text gets a small folded corner. Shapes that already link to a page or URL keep their link.
- Embedded block and page cards can be edited where they are: double-click or Enter. A page card for a page that does not exist yet shows its title with Make page and Re-link buttons, and fills in once the page exists. Cards render lazily near the view, so big drawings open faster.
- Blocks and pages that a drawing embeds get a small mark in the outline. Click it to open the drawing zoomed to that card; with more than one drawing it lists them. A setting turns the marks off.
- "Link to object…" links the selected shape to another shape you click, through a region; it picks the smallest shape under the pointer, not the frame around it.
- Page fields in Plexus dialogs (Send region to page, Insert page link text) suggest matching pages as you type.
- The modifier keys for opening links and for dropping blocks from the sidebar can be set in the settings, and the drop chip shows what the drop will do. Alt-click on a link in the canvas now opens Compass by default.
- Region refs take a pixel size (`/400x300`), the drawing's Export theme also applies to the kept export image, and the kept image can be PNG, SVG or both.
- Full screen: the minimap moves to the bottom-left corner (right of the shape properties panel while that is open) and the zoom and undo buttons to the bottom right next to help. The Plexus toolbar centres in the space between them.
- Mind map fit leaves room for the toolbars, and the right sidebar that the full-screen button opened closes again when you leave full screen.

## [0.49.0]

- Send region to page: a region of a drawing can be sent to any page as a `Verb:: ((region)) [[date]]` block (command "Send region to page…", the block menu, and the chat tool px_send_region). A page that does not exist yet is made; sending the same region with the same verb twice is refused.
- A link to a region now opens that region inside its drawing, also when the Snip pack is off. New command "Link to region…" links the selected shape to a region. The link tooltip no longer stays on screen after the region opens.
- Embeds can show just the title, a short snippet (the block's text and its first child blocks, or a page's first blocks) or the full content, and "Fit embed to content" sizes the card to what it shows. A card whose block or page was deleted says so and has a Re-link button, and the header arrow opens the embedded block or page.
- px_mindmap reports how many nodes are shown, the total and how many are folded.
- The full-screen sidebar button uses clearer open and close icons.
- Mermaid two-way arrows: the two arrowheads at a shape are at least 24 px apart instead of side by side.

## [0.48.0]

- In a full-screen drawing, Roam's minimize button (and the maximize button on a drawing in the page) moves in from the screen corner and is bigger, so it is easy to hit.
- A new full-screen button opens and closes Roam's right sidebar, so blocks can be dragged from the sidebar onto the drawing. The drawing makes room for the sidebar when it is opened this way, even if the setting for that room is off. The minimap now sits under the corner buttons.
- Graphs drawn from chat: a loop back to a diamond ends on its visible tip, and a loop-back that would run through another box goes round the outside.
- The layout check reports arrows drawn on top of each other along one path (ARROW_OVERLAP). Fan-out and fan-in trunks from one shape are not reported.
- Mermaid flowcharts: in a two-way pair, one arrow stays straight and the other goes round the outside with room for its label.
- Commands run from chat bring what they added into view. If a command drops new shapes on top of what was there, they move right of the old content first. A graph added to an open drawing, and shapes the chat moves, are brought into view too. Shapes under the tools panel or at the screen edge count as out of view.
- A mind map of a big outline opens readable: about 45 nodes are shown, filled level by level with every top-level branch visible, and the rest folded with counts. Over 45 blocks it opens on both sides of the root unless a layout is asked for. The folds are kept with the drawing, and only fresh maps get them.

## [0.47.0]

- A full-screen drawing now stops at Roam's right sidebar while it is open, so the AI chat stays visible and usable beside it (setting: Full screen leaves room for the right sidebar). Keys typed in the sidebar no longer trigger Plexus shortcuts. The tools panel, the selection bar, the Plexus side panel and its Library tab stay inside the drawing too.
- Roam's AI chat can now start a new drawing, open another one or build a mind map while a drawing is open full-screen: Plexus closes the open one first (saving it) and tells the chat which it closed.
- Roam's AI chat can now look at its drawing (new px_look), a new chat-made drawing opens zoomed to fit instead of under the toolbar, a chat edit scrolls into view when it lands off screen, and a fresh write reports "pending" instead of "unsaved" while Roam stores it. The chat guide covers graphs, mind maps, charts, tables and Mermaid.
- Roam's AI chat can now draw a flowchart, tree or concept map from nodes and links without working out any coordinates (px_draw_graph), and build the live mind map from any block or whole page (px_mindmap). When two nodes point at each other, the return arrow goes round the outside instead of lying on top of the first.
- Mermaid flowcharts now draw loops, merges, chains, "A & B" groups, the usual node shapes and link styles, and subgraphs as frames; lines Plexus cannot read are skipped and listed instead of cancelling the whole diagram, and a command that could not draw reports a failure to scripts and agents instead of "ok", including Import mermaid when no Mermaid block is focused.
- A mind map built on a whole page keeps the page title as its root: editing that node shows a note to rename the page in Roam instead of trying to write to the page.
- Agents can set smooth curves (roundness), arrowheads, fonts and text alignment, and draw freehand strokes; the layout check no longer calls short arrow labels too big.

## [0.46.0]

- Presenting a closed drawing whose slides reveal in steps now opens the drawing behind the presenter and closes it afterwards, so hidden shapes no longer leave white stripes through visible ones.
- A bound shape's text changed by a script, an agent or an undo now saves to its Roam block, the same as typing in the shape does.
- Presenting a closed drawing no longer blanks most of the slide when a hidden line, arrow or pen stroke is covered: only the stroke itself is hidden.
- The export dialog now ticks "Remember these for this drawing" when the drawing already has saved export options. Unticking it and exporting clears them ("Export options cleared for this drawing").

## [0.45.0]

- New command "Search inside drawings…" opens Browse on the Drawings tab from anywhere in Roam. The Drawings search now looks inside every drawing: its text, frame names, region captions, hidden tags and notes, and the pages it links. Put words in quotes to match them exactly; `#tag` or `[[Page]]` shows only drawings that link that page.
- Each result shows where it matched ("frame: Sanitation map") with the matched words highlighted. A click opens the drawing and glides to the match; Shift+click opens it in the sidebar. Results rank title, then frame, then text, then caption, then tag, with recent edits first on ties.
- The drawings are read in the background in small batches, so typing stays smooth, and each drawing is read again only after it changes. "Search inside drawings" in the search box menu turns it off to search titles and pages only.
- New **Keyboard shortcuts…** command (also a button at the top of the Shortcuts list in Plexus settings). It lists every Plexus key and every command, grouped as Anywhere in Roam, Open drawing and Mind map, with a search box. Each row shows the key and its default, with Change, Turn off and Reset; Reset all is at the bottom. Change waits for the next key combination: Escape cancels, Backspace clears.
- Any command in All commands can get a key, even one that has none today. Changes apply at once, without a reload.
- A key that another Plexus key in the same group already uses shows a warning with "Use anyway (removes it from …)" or Cancel. Keys that Excalidraw (tool letters, digits, Ctrl/Cmd+Z, C, V and so on) or Roam (Ctrl/Cmd+K, U, P and so on) already use get a warning too.
- Toolbar tooltips, the command list, the right-click menu and the Shortcuts list show your keys.
- The Open button on a region ref's hover bar lists what click, Shift+click, Alt+scroll and Space do.
- Your keys are kept in one setting, `custom-keys`. With nothing changed, every key works as before.
- Sticky notes now keep a fixed 200×200 flat look (no border, 6 soft colours) and scale their text between 12 and 36 px as you type or delete. New commands: "Sticky colour…", "Sticky note date: on/off" (adds a small creation-date footer in the note's group), and "Make sticky note" (turns a selected rectangle with text into one).
- Duplicating a text or shape that starts with a list marker (`1.`, `1)`, `(1)`, `a.`, `a)`, `A.`, `i.`, `I.`, or `Step 1`) advances the marker of whichever of the pair sits later in reading order (after an Alt-drag that is usually the moved original), with multiple copies advancing top to bottom, left to right; pasting from another drawing is left alone. New setting: "Duplicate continues numbers" (on by default).
- Double-clicking within 10 px of a selected arrow's start or end toggles that arrowhead between none and the last-used head without opening the label editor.
- Alt+Arrow selects and Alt+Shift+Arrow adds the next flowchart box in that direction (preferring shapes connected by an arrow, otherwise nearest in a 45° cone) and scrolls it into view, leaving Excalidraw's own handler untouched when nothing qualifies.
- New elements in an open drawing are stamped with their creation time (`customData.plexusCreated`) without marking existing drawings dirty on open, and "Select newest" and "Select by age…" now use it.
- Presenting a slide with masks: click a mask to fade it away, click again to cover it. Space or Right arrow reveals the next mask in reading order before moving on, R reveals all masks on the slide and H covers them again. Nothing is written to the drawing. Turn it off with "Masks: reveal on click" in "Presenting options…".
- "Step order…" can start a step On click, With previous or After previous, with a delay of up to 10 seconds, and can move a slide on by itself after a number of seconds.
- New step effect "Move along path": select one shape and one line or arrow. While presenting, the shape glides along the line and stays at the end. "Hide path while presenting" (on by default) keeps the line off the slides.
- "Make flashcards from masks…" has a "Review with Better Tasks" option. Each card becomes `{{[[TODO]]}} Review: …` with `BT_attrDue:: [[tomorrow]]` and `Plexus review:: 0`, so Better Tasks shows it on the day it is due. Click the card's question picture anywhere in Roam to review it: Show answer, then Again, Hard, Good or Easy, each with its next date. The answer moves the due date in place; the task stays a task. "Stop reviewing" marks it done.
- New command "Review due flashcards…" walks today's due cards one after another.
- Shared library import: "Import library file…" and the new **Import…** button (or dropping a `.excalidrawlib` file) on the Library tab import version 1 and version 2 `.excalidrawlib` files or URLs (including `libraries.excalidraw.com` "Add to Excalidraw" links). The dialog previews the first 24 shapes, guesses a category from the library name, builds search keywords, writes through the bulk writer with progress, skips existing shape names on re-import, and stores `Source::` on the library page.
- Shape usage tracking: shapes inserted from a graph library stamp their block uid and add `((uid))` to the drawing's "Refs in drawing" carrier (and remove it when every element of that shape is deleted). Graph-library tiles show **Used in N** (counted by distinct drawing pages in one batched pull per visible window); clicking it lists the drawings and opens one (Shift+click for the sidebar).
- Make a shape from words: "Ask for a new shape…" writes a `{{[[TODO]]}} Shape request:` block on `Plexus/Shape requests` with `Category::` and `Library::` children. New agent tools `px_shape_requests` and `px_library_add` let an external agent list open requests, validate and normalise shapes to the Visual notes house style, save them with the bulk writer, and mark requests `{{[[DONE]]}}` with `Shape:: ((uid))`. `px_guide` topic `shapes` documents the Visual notes palette and style rules.
- Live bound shapes: bind any rectangle, ellipse, diamond, sticky note or note card to a Roam block with **Bind shape to block…**, create a block under `Notes` from a shape with **Make block from shape**, or bind several shapes at once with **Bind selection to blocks…**. The shape's label follows the block's plain words, and its fill and stroke follow `Status::` (text or page ref), Better Tasks `BT_attrStatus::`, and `{{[[TODO]]}}`/`{{[[DONE]]}}` via a per-drawing colour map (**Status colours…**). Editing the shape's text writes back to the block while keeping its `{{[[TODO]]}}` prefix, its links and its children (a block with bold, code, embeds or other formatting the shape cannot show is left alone, with a note), **Set status…** updates the status child in place, a clickable link dot opens the block (Shift+click for sidebar), and **Unbind shape** removes the binding and backlink ref.
- Pens on the bottom toolbar: up to five pen slots, shown as coloured dots with the pen's short name. A click picks the freehand tool with that pen. Setting "Pens on the toolbar" chooses them (fine liner, pen and marker to start). Right-click a slot to change, edit or remove it; "Add pen to toolbar…" adds one.
- "Edit pen…" sets a pen's name, colour, width, opacity, stroke style, taper (start, end, both ends, thick-thin-thick) and "Smooth strokes" (light or strong), with a live preview. It opens from the command list, a toolbar slot, and a right-click on a pen in the tools panel. Taper and smoothing are applied when you lift the pen.
- "Export drawing…" has an Area: the whole drawing, the selection, a frame, or a box you draw on the canvas. The picture is cropped to that area plus the padding; shapes crossing the edge are cut, not dropped. The Script API's `exportSvg` and `exportPng` crop to `rect` too.
- The export dialog shows the output size in pixels and the display's pixel scale, with a "Match screen" button. The last format, scale, padding, background, theme and area become the default for every drawing; "Remember these for this drawing" now keeps format and area too.
- Setting "Keep export image as a light and dark pair": "Keep export image" then keeps a light and a dark picture (`drawing-light`, `drawing-dark`) and updates both on close.
- Presenting an open drawing no longer zooms onto single shapes during reveal steps: every step keeps the whole frame, so shapes stay where they are and a shape moving along a path lands in the right place.

## [0.44.0]

- The Library button is now a tab halfway down the right edge of a drawing, clear of the minimap and Roam's full-screen arrows. It opens the Library tab of the side panel and moves to the panel's edge, so a second click closes it. With "Library button opens" set to `Excalidraw library`, Excalidraw's own button stays as before.
- The bottom toolbar shows a short name under each icon. Setting "Toolbar buttons" has a new `under` value (now the default, also for installs that had the old default stored), next to `icons` and `names`.
- Hovering a toolbar button shows a tooltip after a quarter of a second, with the name, the shortcut and one line on what it does; moving to the next button switches at once. The More menu, the floating tools panel and the Library tab use the same tooltips.
- The floating tools panel keeps clear of the Library tab.

## [0.43.0]

- Starter library "Visual notes" grows to 200 hand-drawn shapes in 13 categories: Book page, Layouts, Containers, Arrows, Diagrams, Charts, People, Ideas and thinking, Objects and tools, Nature and places, Technology, Science and health, Symbols and marks. New are book-on-a-page layouts (2, 3 and 4 columns, Cornell notes, timeline page), charts (bar, line, pie, gauge, table), more people and poses, objects, nature, technology, science and symbol shapes. Every shape has search words.
- **Add to my graph** on the built-in chip copies the whole starter library to `Plexus/Libraries/Visual notes` in a few seconds. Running it again adds only shapes you do not have. Once every shape is in your graph the built-in chip hides; when some are missing it reads "Visual notes (built-in)" with "Add N missing to my graph".
- New library format, written straight to the graph without opening each drawing: a collapsed block with the shape name, `Category:: [[Shapes/<Category>]]`, `Keywords:: words`, and the drawing compressed in a code block (about 0.7 KB a shape). Each `Shapes/<Category>` page lists its shapes in linked references, and Roam search finds shapes by name and keyword. Libraries in the old format keep working; "Plexus: Upgrade library storage" converts one in place.
- Libraries scale to thousands of shapes: the Library tab loads only names, categories and keywords, draws previews from the real shapes as they scroll into view and keeps them on the device, and keeps only the visible tiles on the page. A library can hold 10,000 shapes. Large copies stay under Roam's limit of 1,500 writes a minute, waiting when they reach it, so a big copy never stops halfway.
- Library search covers name, keywords and category: `#arrows` or `[[Shapes/Arrows]]` filters by category, and category chips with counts sit under the library chips. "All" searches every library at once.

## [0.42.0]

- The Library button in a drawing opens the Plexus Library tab instead of Excalidraw's own library, which keeps shapes on one computer only. Click it again to close the panel. Setting "Library button opens" (`Plexus library` by default, or `Excalidraw library`) brings the old sidebar back.
- Library tab: chips along the top switch between your graph libraries, built-in libraries and "This computer"; it remembers the last one. **Add selection** saves the selected shapes to the chosen library; with no library yet it asks for a name in place ("My shapes") and creates it. Libraries live on `Plexus/Libraries/<Name>` pages and sync through the graph.
- Built-in starter library "Visual notes (starter)": 70 hand-drawn shapes for a book on a page and other visual notes (book cover, chapter card, key-idea ribbon, quote card, takeaways, containers, connectors, diagrams such as Venn, pyramid, iceberg, 2x2 matrix and timeline, people, and 24 icons). All native shapes you can recolour and edit. "Copy all to my library…" or "Copy to…" puts them in a graph library.
- Excalidraw's own "Add to library" on the canvas menu saves to your graph library, or opens the Library tab to pick or name one. "Saved on this computer only" shows only with `Excalidraw library`.

## [0.41.1]

- Fixed: clicking a reference in a drawing's reference list (the number on a shape or frame) did nothing when the reference was a picture of the drawing; the whole row now opens it, Shift+click in the sidebar.
- Fixed: Roam's right-click menu on a reference in that list closed before "Jump to block" or "Open in sidebar" could run.
- Fixed: the Snip scissors on a drawing in the outline covered Roam's full-screen button; it now sits to its left.

## [0.41.0]

- Snip: cut a part of a drawing into a block ref you can paste anywhere. Shift+Alt+S, the toolbar's Snip button, "Snip part of drawing" on the canvas menu, or the scissors on the hover bar of a drawing or region picture in the outline. Drag a box (Shift keeps it square, Space moves it, Escape cancels; edges snap to nearby shapes unless Alt is held). It writes a region block with the new kind `k=box`, puts `((uid))` on the clipboard along with a picture for other apps, and a toast offers "Insert on today's page", "Insert below" (from the outline) and "Undo". Snipping the same box twice reuses the block. Click a snip anywhere to open the drawing and glide from the whole drawing into that part, with one pulse on arrival; Shift+click opens it in the sidebar. A snip pasted onto another drawing redraws when its source changes. Every region kind now glides the same way.
- Block refs in canvas text show the block's words: free text, shape and arrow labels, sticky notes and mind map nodes, with other words around the ref or several refs in one text. The words refresh when the block changes. Editing a text shows the `((uid))` again. The "Refs in drawing" carrier block keeps the backlinks, and Cmd/Ctrl-click opens the block.
- Fill and colours: "Fill tool" (G) fills the enclosed area under the click, with a tinted preview while hovering; clicking a fill recolours it, and an open area says "That area is not closed". "Pick colour" (Shift+Alt+D, Alt+click for background) samples the canvas. The new Colours tab in the side panel lists every colour in the selection or drawing, including colours inside SVG pictures, and remaps one everywhere in a single undo step; "Remap colours" opens it. "Next accent" rotates a colour scheme's accents across the selection.
- Frame suggester: in the `((` list, a drawing block drills (Right arrow or Alt+Right) into "Frames and regions" with cropped thumbnails and "Used in N blocks"; Left arrow or Backspace on an empty filter goes back. Picking a region inserts its ref; picking a frame without a region block makes one. Roam's own `((` list gets the same drill row. `[` and `((` wrap selected canvas text.
- Annotate an image from its block: right-click an image in a block, or run "Plexus: Annotate image" on a focused block. It makes a child drawing with the picture locked behind a pen, and opening the same image again reuses it. The picture gets an "Annotated" badge, a hover preview of the drawing, and a click to switch between original and annotated.
- "Selection to new drawing…" has "Replace with nested drawing" (on by default): the shapes move into the new drawing at once and a live nested card takes their place, one undo step, with arrows kept on the card. A nested card opens on Enter or double-click. Undo restores the shapes, and the toast offers "Delete the new drawing".
- Mind map: "Link two mind map nodes…" (Alt-drag) draws a curved dashed cross-link with a label you edit in place; "Task date and priority…" (Alt+D) adds a date chip and priority dot; "Decorate mind map node…" adds an icon or emoji; "Flip mind map node to embed" (Alt+E); "Mind map: toggle auto layout" and "Rearrange mind map" (Alt+R); "Mind map input" (Alt+I) docks an input at the bottom of the canvas; Alt+C, Alt+X and Alt+V copy, cut and paste a branch (outline text for Roam, JSON for another map). These keys work only with a mind map node selected.
- Slides: the Slides tab of the side panel shows live thumbnails in order, with step counts, speaker notes, named decks, "Fit frame to screen" and drag or Alt+Up/Down reordering; click presents from the start, Alt+click from that slide, and the slide being presented is highlighted. "Step order…" adds exit steps (disappear, fade out, slide out). Holding Space pauses the "Present with timer…" countdown, and a ring shows the time left.
- Print: "Printable layout…" opens a page builder strip at the bottom with Add page right, Add page below, Rotate page, Remove page, Number pages (by frame name or 1..n), "Print empty pages" and a live page count; each page prints at its own size and orientation in one PDF. The old grid is now "Cover with pages…".
- Inspector and layers: the Inspect tab of the side panel follows the selection with x, y, width, height, angle, stroke width, opacity, roundness and font size (blank when mixed; "+20" or "-20" changes several shapes by that much; drag a label to scrub). Layer rows and the selection get group, ungroup, delete, order, lock and quick move to another layer.
- Hidden tags: "Tag shapes…" adds tags and a note to shapes without drawing them; Find on canvas (Cmd/Ctrl+F) matches them, "Select by tag…" selects them, and tags written as `#page` or `[[Page]]` give the drawing a backlink through the "Refs in drawing" carrier ("Refresh tag page links" rewrites it now).
- An empty drawing in a block shows a card, "Empty drawing. Click to draw."
- Fixed: a drawing closed while a text was being edited reopened with that text hidden and every edit-gated pass (block-ref words, link brackets, snip, fill) paused; the stale edit is now ended on open.
- Fixed: region pictures of drawings with a shape poking out of its frame showed "Open the drawing to render this region"; they render now.
- Fixed: the empty drawing card was dark text on a dark theme; it takes the block's text colour.
- Command list: 437 commands.
- docs/spec-obsidian-parity.md: 351 rows Shipped, 98 Had, 104 Partial, 0 Not yet and 280 Left out of 833.

## [0.40.0]

- LaTeX through Roam's own KaTeX: "LaTeX formula…", "Edit LaTeX formula", markdown image formulas and the script API (`scene.addLatex`, `RoamPlexus.latex.toSvg`) draw with the KaTeX Roam uses for `$$…$$` on pages, so formulas work without Plexus Extras, chemistry (`\ce{}`) and `\color` included. The picture is a plain SVG with the KaTeX fonts inside, so PNG export and thumbnails keep working. A TeX mistake shows KaTeX's message. New setting "Formula renderer": roam (default) or extras; when the chosen one cannot run, the other is used. The formula records which renderer drew it. "Edit LaTeX preamble" still needs Plexus Extras.
- On a dark canvas, formulas and markdown images invert like the strokes around them, as Excalidraw does for every picture.
- Lens Keep writes into the graph: it saves the kept view as a region block (the shown region with the kept padding, captioned "(padding N)") right after the region it came from, and rewrites the embed block's `((uid))` to the new region. The embed's size, caption and width choices move with it. A notice offers Undo, which puts the block back and removes the region if nothing else uses it. Keeping the same padding again reuses the block. Sliding all the way out still keeps the whole drawing as a choice on that embed.
- Command list: 415 commands.

## [0.39.0]

- Markdown image panel: "Edit markdown image…" opens a "Markdown image" tab in the side panel with Roam's own editor for the block, so Roam's shortcuts (undo, `((` search, Cmd+Enter) work there and Excalidraw ignores them. Controls: width, font, font size, text colour, background, border, padding, corners and CSS. "Set as default" stores the look for new images (setting "Markdown image defaults"). Formulas (`$$…$$`) are drawn through Plexus Extras; without it they show as text and the panel says why. Tables draw as a grid.
- "Markdown image to live embed" and "Live embed to markdown image" swap a picture and the live card of the same block in place, one undo step each; the look is kept for the way back.
- Browse on any page: Shift+Alt+B (or "Plexus: Browse drawings" in Roam's command palette) opens Browse beside the main window with Drawings, Frames, Regions, Icons and Pages tabs. A drawing's drill button lists its frames and saved regions as cropped thumbnails, with a breadcrumb back. Insert (Enter, the + button or drag) puts a drawing, region, page or block reference at the caret of the block being edited; a frame goes into a block of its own after it; an icon is uploaded and goes in as an image. Tiles say "Used in N blocks" when something uses them.
- Embed hover bar: hovering a region embed in the outline shows Show (which region, frame or whole drawing), Lens, Quick look, Open in sidebar, Open drawing and Copy ref. Setting "Embed hover bar" turns it off. The lens zooms out around the region inside the embed (slider or Alt+scroll), with a mini-map to jump and marks on linked shapes; Keep makes that padding stick for the embed.
- Capture note: "Capture note…" (Alt+Shift+C outside a drawing, the command list inside one) picks a target page (search, today, recent pages, a date word such as "tomorrow", or a new title), Visual or Outline, an optional relation and a title. Visual adds a frame named with the title and time to the page's drawing, creating the drawing if needed, and opens it ready to type. Outline adds a block. Both get `Relation::` and `Captured:: [[today]]`, and today's daily page gets a timed line referencing the capture with `Page::`. "Undo last capture" removes all of it.
- Marker frames: a marker is a dashed outline that holds nothing, has its own title and never exports. "Frame to marker", "Marker to frame", "Marker title…", "Fit frame to screen…", "Hide marker frames" and "Hide marker titles". Markers count as frames for slides, links and lookup; Present offers Frames and markers, Frames only or Markers only. PNG, SVG, print, clipboard and thumbnails leave markers out.
- Shape libraries and sync: named libraries live on graph pages and sync to every computer signed in to the graph; "This device" is Excalidraw's own library and stays on one computer. Setting "Save shapes to" picks the default target. Excalidraw's own Add to library now shows "Saved on this computer only" with a Move action, and "Move device shapes…" moves shapes into a named library. The Library tab groups "In this graph" and "On this computer" with a cloud or laptop mark, the save chooser says where shapes are stored, Resource information has a "Stored" row, and the tab follows changes made on another computer.
- Fixed: Shift+Alt+C inside a drawing stays Excalidraw's Copy as PNG.
- Command list: 415 commands.
- docs/spec-obsidian-parity.md: 333 rows Shipped, 98 Had, 122 Partial, 0 Not yet and 280 Left out of 833.

## [0.38.0]

- Link brackets: with setting "Link brackets in canvas text" set to hide, text on the canvas shows `[[Page]]` as Page, and so do PNG and SVG exports and Roam's thumbnail. The words as written stay in the element, so opening a text to edit it shows the brackets again and links keep working. Split, join, sticky note, mind map edits and every link reader use the words as written. Changing a setting in the Roam Depot panel now applies at once.
- Pages tab in Browse: search pages, blocks and daily pages ("yesterday", "next friday" and "Dec 3" find the daily page). Chips for Pages, Blocks and Days; with Roam Strata loaded, a Strata toggle searches by meaning. With an empty box it lists today's page and recent pages. Click or drag a row onto the canvas to add a page or block card; a page already on the canvas pulses instead of being added twice. The All tab searches pages too, and a Pages button sits on the toolbar beside Embed.
- "Add pages it links to" and "Add pages that link here": select one page or block card and add its neighbours in a column, joined by arrows. Pages named only inside `{{ }}` (TODO, excalidraw) are skipped.
- Named shape libraries: a library is a page `Plexus/Libraries/<Name>` with one block per shape. "New shape library…", "Save selection to library…", "Rename shape library…" and "Delete shape library…", and a library chooser on the Library tab. A shape's menu moves, copies, removes or renames it between libraries and "This device". Writing a shape to a page goes through Roam's editor, so the drawing closes and reopens and its undo history starts again.
- Resource information: the last row of every Browse tile's menu, or `i` on a focused tile. It shows the name, kind, page or library, last edit, size and element count, with Open and Copy reference.
- LaTeX: page `Plexus/LaTeX preamble` holds `\newcommand` and other macros for every formula ("Edit LaTeX preamble" opens it). Plexus Extras 0.2.0 has 32 MathJax packages, adding bussproofs, cases, empheq, colortbl, bbox and more; an unknown macro renders red instead of failing. Scripts call `scene.addLatex(tex, { x, y, display, size, color, preamble })` and `RoamPlexus.latex.toSvg(tex, options)`; errors come back as `TEX_ERROR`, `PREAMBLE_ERROR`, `RENDER_FAILED` or `DEPENDENCY_UNAVAILABLE`. Plexus 0.38.0 needs Extras 0.2.0 for the preamble.
- API: `scene.elements()` and `readDrawing` give each text element a `rawText` with the words as written.
- Command list: 404 commands.
- docs/spec-obsidian-parity.md: 324 rows Shipped, 98 Had, 129 Partial, 0 Not yet and 282 Left out of 833.

## [0.37.0]

- Toolbar: the bottom bar is one row of icons in three groups: Create (Region, Image region, Frames, Embed, Note, Mind map), View (Present, Regions, Outline, Back) and Panels (Browse, Tools, All commands). Each button names itself and its shortcut on hover. When the canvas is narrow, groups move into a More menu instead of wrapping. Setting "Toolbar buttons" shows names beside the icons. Frame region, From crop and Edit embed moved to the selection bar, where they show for the selection they apply to.
- Tools panel: the tools dock is now a panel with sections of icon buttons: Pinned, Insert, Arrange, Export and View, then the pens. Right-click a button to pin or unpin it. Drag it by the grip, collapse it, or close it. The Tools button on the bar shows or hides it for the session. The selection bar and the command list show an icon for each command.
- Browse: "Browse…" opens on an All tab that searches drawings, frames, icons, shapes and images at once. Chips narrow it to one type, and a toggle switches between grid and list. Drag a drawing, an icon or a shape from the panel onto the canvas to place it where you drop it. Saved shapes show a name, are searchable by it, and can be renamed. Tiles with no stored preview say "No preview".
- Markdown images: "Markdown image from block…" draws a block and its children on the canvas as an image linked to the block, with headings, bold, italic, highlight, strike, code, page links, tags and block refs. "Edit markdown image…" edits the block text, width and style and writes the block back. "Refresh markdown images" redraws images whose block changed; this also runs when a drawing opens. "Markdown image to text" turns one into drawing text.
- Link marks: a small mark beside each shape that links to a page, a block or a web address. A click on the mark opens the link; Shift-click opens it in the sidebar. "Toggle link marks" hides them for the session, and setting "Mark linked shapes" turns them off. Setting "Link brackets in canvas text" set to hide drops `[[ ]]` from text in SVG exports; the saved text keeps its brackets.
- Image mask: select one image and one or more closed shapes and run "Mask image with shapes…" to clip the image to them, with an optional soft edge. "Remove image mask" brings back the original picture.
- Plexus Extras: a second, optional Roam extension at `https://svyk.github.io/roam-plexus/extras/` that holds MathJax, so Plexus itself stays free of large libraries. With it, "LaTeX formula…" inserts a formula with a live preview, and "Edit LaTeX formula" changes one. Its setting "LaTeX formulas" is Off, Ask each time, Allow for 30 minutes or Always. Without it, the commands explain what to install; a scripted run returns `DEPENDENCY_UNAVAILABLE`.
- Command list: 395 commands.
- Fixed: the toolbar, chips, toasts and the frames menu follow Roam's theme, not the Mac's dark setting.
- Fixed: side panel tabs wrap instead of running together.
- Forms take extra buttons, so "Open block in sidebar" is a button on the markdown image form.
- docs/spec-obsidian-parity.md is re-read: 318 rows Shipped, 98 Had, 135 Partial, 0 Not yet and 282 Left out of 833.

## [0.36.0]

- Command list: with no query it shows recent commands, then "For this selection", then the groups. "For this selection" leads with the selection bar's default actions for that kind of selection, then ranks rows by how well they fit what is selected. Rows show a hint, their hotkey, and why they do not apply. Pin up to 12 commands from the list. Search knows synonyms and falls back to letters in order. The list is wider and builds 60 rows at a time.
- Selection bar and tools dock: a bar of quick actions above a selection (text, image, frame, arrow, one shape, several shapes), with "More" opening the command list. Scripts add actions with `RoamPlexus.selectionActions.add`. The dock shows your pinned commands and a pen strip: a click applies a pen, a click on the active pen restores the earlier style, a second click within 500 ms opens its settings. Clicks on either keep keyboard focus on the canvas, and the bar keeps clear of the native panels. Settings "Show the selection bar" and "Show the tools dock".
- Per-drawing options: a drawing keeps its thumbnail frame, open mode and export choices as `Name::` blocks under one collapsed `roam/meta::` child. "Drawing options…", "Use frame as thumbnail", "Clear drawing thumbnail" and "Open mode for this drawing…" edit them. A saved open mode applies once the scene has loaded. The gallery tile and frame list crop to the thumbnail frame.
- Export: "Export drawing…" has background, theme, padding, scale, selection only and embed scene, and starts from the drawing's own options. PNG and SVG carry the scene, and "Import scene from image…" reads it back. "Download as SVG" and "Insert SVG as a block" are new. "Remove old versions…" keeps the newest 5, 10 or 20 saved versions.
- Links and embeds: "Copy link to group", "Copy link to frame", "Copy link to frame, clipped", "Copy link to area" and "Copy link…" (alias, padding, open at 100%). A clipped frame ref shows exactly the frame and hides what lies outside it. "Open text as link", "Link details…" and a chooser for a shape with several links. Settings for Ctrl/Cmd-click, double-click and long press on a link, and "Open links in".
- Embeds: "Quick look at drawing…" zooms from 25% to 800% and also works from an open editor. Embeds resize by a drag handle or Alt+Arrow. "Embed display options…" picks a region, whole drawing or a frame, and previews padding live. "Embed latest drawing…", "Open drawing from image", "Embed details…", "Embed at 100%", "Fit embed to view", "Narrow to block…", "Narrow to heading…", "Reload embed", "Open embed in browser", "Copy embed source". Embed text follows the settings for wrap, length and quote removal. A nested drawing that would repeat an ancestor shows an "Already shown above" card.
- Cards and notes: "Add note behind shape…", "Pick note…", "Open note behind shape", "Move note to its own page…", "Text to block…", "Card to its own page…", "Selection to new drawing…". Web addresses paste or drop as link cards or linked text without a network request; "Paste several lines" asks whether to keep one text or split.
- Canvas: settings for double-click text, the right-click menu, reversed wheel zoom, fit on open and resize, zoom limits, a fit zoom limit, pen mode on open, a canvas tint and live theme follow. "Zoom limits…", "Toggle fit on resize", "Canvas tint…", "Wheel zoom step…" and "Gesture keys…". Cmd/Ctrl+F searches the canvas, W wraps or unwraps a selection, Alt+W toggles text wrapping, Alt+Arrow selects the nearest shape. "Relation ends…", "Select newest", "Select by age…", "Toggle link text", "Blob". The settings dialog has a filter, help text, a dot on changed rows, collapsible sections and a reset per section.
- Files and images: "Insert file…" (pictures, PDFs and other files), "Keep a copy of web image", "Annotate image", "Crop image to shape…", "Invert in dark mode" and "Match images to theme", which follow a theme flip. Dropping one `.excalidraw` file adds it, replaces the scene, or cancels.
- Layout: "Align left", "Align centre", "Align right", "Align top", "Align middle", "Align bottom", "Distribute horizontally", "Distribute vertically", "Centre in frame", "Auto layout…" with layered, tree and radial layouts.
- Shapes and sketch tools: "Combine…" (union, intersect, subtract, exclude), "Speech bubble…", "Stroke to shape", "Auto shape: on/off", "Fill region…", "Tidy handwriting", "Palm guard: on/off".
- Mind map: layouts Radial, Left, Up, Down and Up and down, spacing, saved looks, fold to level 1, 2 or 3, node colours, palette colours, box and group, a subtree outline, add-and-follow nodes and "Connect as tree".
- Slides and presenting: "Slide sorter…" reorders, skips and times slides, and skipped slides are left out of every presenter. "Present…", "Present with timer…", "Slide order from path", "Step order…" with effect and speed, "Presenting options…" for transition, dim and max zoom. E leaves the show to edit, F goes full screen. With the laser on, a click on a linked shape opens its link. Slide notes appear under the slide heading in "Drawing to outline…".
- Print and PDF: "Print or save as PDF…" prints frames, the selection or the whole drawing, 1, 2, 3, 4 or 6 per page with notes, page ranges, tiling and crop marks. "Print handouts…" and "Printable layout…".
- Flashcards from masks: "Add mask", "Mask from selection", "Show or hide masks", "Make flashcards from masks…", "Remove flashcards…".
- Frameworks: 74 thinking frameworks in 8 groups in one grouped picker. An empty drawing offers a chip "Start from a framework…".
- Mermaid: gantt, timeline, quadrant, ER, state and mindmap diagrams draw as native shapes. "Copy as Mermaid mindmap".
- Side panel: "Browse…" docks a panel beside the drawing with Drawings, Frames, Images, Icons and Library tabs, favourites and collections. "Layers" is a tab with a layer tree, hide, lock, rename and drag reorder.
- Colour schemes: "Colour scheme…", "Save colours as scheme…" and "Remove colour scheme…", with eight built-in schemes.
- Script API 10: `scene.group`, `addMermaid`, `addIcon`, `importSvg`, `addImage`, `zoomTo`, `exportPng`, `cloneElements`, `geometry` and `color` helpers, `listMethods()`, `validate("call", …)`, the `panel` and `selectionActions` groups, `whenOpen` with a `mode`, hooks for `paste`, `drop`, `linkhover`, `viewmode` and `canvascolor`, and more `build()` options.
- Agent tools: `px_status`, `px_create_drawing`, `px_open_drawing`, `px_check_layout`, `px_inspect_library`, `px_find_icons`, `px_result` and `px_guide` are new. `px_apply` takes `dryRun`, and ops for sticky notes, connectors with sides, groups, icons and images. `px_read_scene` pages and filters. Every tool replies in one envelope with stable error codes.
- Placement: the tools dock starts at the right edge of the canvas, the minimap sits under the top-right controls, and the bottom toolbar stays between the zoom and help controls and moves when the canvas changes size. The selection bar keeps clear of the properties panel, the top-right controls, the minimap and the breadcrumbs. A second mind map root lands in a free spot.
- Dark mode: breadcrumbs, the zoom percentage, side panel tabs and layer toggles are readable under Roam's dark theme.
- Fixed: the settings dialog title and filter box keep their height, and select boxes in forms no longer cut text off.
- Fixed: W on a frame also releases its locked children. Mind map branch groups nest the same way whichever branch is grouped first. Reordering layers marks the moved elements as changed, and dragging one member of a group into a frame takes the whole group.
- Fixed: importing a scene drops broken elements, unsafe links and files that are not images or are over 10 MiB.
- Fixed: `scene.remove` clears bindings and frame membership that pointed at the removed elements. `scene.group` and the `px_apply` group op refuse frames and members from different frames, take a whole existing group, and keep the group together in the layer order. `scene.add`, `scene.update` and `build()` refuse unsafe links and numbers that are not finite. A `px_apply` update that moves a frame moves its children.
- Fixed: the print dialog draws its page thumbnails. The side panel closes when the drawing closes. Escape in a panel text box clears the box before it closes the panel. A default-placed tools dock moves left of the side panel when the panel opens. The font size rows apply to a box with a label. A canvas setting that cannot be saved says so and holds for the session.
- Fixed: a form taller than the window scrolls instead of squashing its labels, and its buttons stay in view. The print dialog lays its fields out in two columns and keeps the page strip and the buttons in view. The reason on a dimmed command row is never cut mid-phrase.
- Fixed: the slide sorter saves its changes when the drawing closes, and says so when it cannot. A renamed thumbnail frame is followed at close. A typed relation written twice makes one entry. "Make flashcards from masks…" skips masks that already have a card and removes the blocks of a run that could not finish.
- Changed: "Selection to new drawing…" no longer removes the originals at once. The shapes place themselves when the new drawing opens, and with "Keep the originals" off they leave the source drawing the next time it opens.
- Changed: clearing a drawing option or a drawing name is refused while other blocks are nested under its block, with a message that says to move them out first.
- Added for packs: `env.onEditorClosing(handler)` runs while the scene is still loaded, before the drawing closes.
- Changed: "Layers", "Browse…" and the other panel openers need a person, so `RoamPlexus.run` with `answers` and `px_run_command` refuse them.
- Faster: the `"scene"` event does no work when nothing listens for it or the scene has not changed. The tools dock no longer walks the scene on hover.
- Changed: Space on a focused drawing embed opens the quick look; Enter or Shift+Space opens the editor.
- Changed: `px_apply` and `px_run_command` need a `uid`. A write no longer guesses the open drawing.
- Changed: the agent tools refuse arguments over 2 MiB with `TOO_LARGE`.
- docs/spec-obsidian-parity.md is re-read: 301 rows Shipped, 98 Had, 129 Partial, 10 Not yet and 295 Left out of 833.
- The palette stays two entries. The command list is 386: 299 pack rows plus 87 core rows, counted by importing the pack list and registry and counting the core rows in `src/extension.js`, which matches what the built extension reports.

## [0.35.0]

- Command packs: the command list grows from 86 to 242. New groups are Arrows, Arrange, Lines, Text, Style, Generate, Select and view, Frames, Images, Shape library, Import, Frameworks, Links, Paste, Pens, Compass, Boards and Agent. Each command is one undo step. A command that needs input opens one small form.
- The command list shows your recent commands first and ranks search results: a label that starts with the query, then word starts, then the rest.
- Compass, when loaded: add a card's neighbours around it, find a page, send the Compass trail to the canvas, show the selection in Compass. Cards already on the canvas are reused.
- Plexus Diagram, when loaded: send the selection or a frame to a board, show a card on its board, embed a card from a board, turn a board into a drawing. Cards already on the board are skipped.
- Links: link shapes to a page, a block or a web address; open a link in the main window or the sidebar; select, copy and list linked shapes.
- Paste: clipboard text as a code block, a link card, linked cards from lines, or a grid from a table.
- Pens: presets set width, opacity and colour for the freehand tool. The earlier values come back when you leave the tool. Custom pens are kept in the browser.
- Frames: go to, next, previous, rename, number, fit to contents, arrange in a grid. Images: duplicate, original size, restore proportions, invert colours, replace, fit to frame. Shape library: save, add, import and insert library files.
- Import SVG as shapes, turn an image into shapes, and insert icons (Lucide, ISC licence).
- Keys while a drawing is open: Escape clears the selection. Enter on a selected line edits its points. Alt-click walks down a stack of shapes.
- Arrows bound to shapes follow when a command moves or resizes those shapes. A curved or bent arrow moves whole when both its shapes move together.
- Agent tools read scenes, apply revision-checked edits, add arrows by endpoint ids, run commands and export images. `window.RoamPlexus.commands()` and `run(id, { answers })` are API 8. A run with answers opens nothing: the 51 commands that need a person are marked `interactive: true` and refuse it, and `px_run_command` always runs this way. `px_apply` takes page, block and http(s) links only.
- Fixed: copying a drawing as SVG no longer switches the canvas to the light theme or out of view and zen mode.
- docs/spec-obsidian-parity.md lists every Obsidian Excalidraw behaviour and where Plexus stands on it.
- The palette stays two entries. The command list is 242.
- Key handlers with no drawing open: +0.001 ms per key. Synthetic key events on the capture path, three rounds, loaded 0.029, unloaded 0.028.

## [0.34.0]

- Show in Compass is in the command list when Compass is loaded and the switch is on. It opens the open drawing, or the focused block, or the page. The drawing closes first. Block menus use the same open; with the switch off they toast that Compass is off.
- Alt+Cmd-click (Alt+Ctrl off macOS) on a `[[page]]`, `#tag` or `((block))` in canvas text opens that link in Compass. A chooser row has a Compass button. Without Compass, Alt changes nothing.
- A Compass switch in settings, on by default, hides the command, the buttons, and the Alt click. The palette stays two entries.

## [0.33.1]

- validate accepts apiVersion 6 and 7. The frozen apiVersion stays 7. Anything else still fails with apiVersion must be 7.

## [0.33.0]
- img and view region blocks are reserved. The button stays as Roam wrote it. regionsOf labels those two kinds Plexus Diagram · region.
- apiVersion is 7. A caller that checks a minimum version still works.
- The palette stays two entries.

## [0.32.0]
- Nest drawing creates a child drawing under the open one and opens it. A breadcrumb lists the page and each ancestor drawing. A crumb opens that drawing. The name is the Name child, or Drawing.
- Inbox tray lists at most twenty-four children of the drawing that are not already on the canvas. Name, mermaid, and region containers stay out. Choosing a row embeds that block.
- A text element whose text is a block ref copies that block's words into the element. The uid stays on the element. The block is not written. Refresh runs when the editor opens.
- Comment pin writes a child block and a text pin. The thread is that block's children. A reply adds a child. The block is the only writer.
- The palette stays two entries. The command list is 86.
- Typing, editor closed, five rounds: +0.051 ms/key. Loaded mean 12.023. Unloaded mean 11.972.

## [0.31.0]
- Export mermaid writes one mermaid block under the drawing. Its one child starts with flowchart. Import mermaid lays out rectangles and arrows from that child. Other diagrams are left alone. Paste leaves the scene empty. No mermaid library is loaded.
- Expand on a card adds at most twelve backlinks, children, outgoing refs, or parents. Both parents count. Cards already on the canvas are skipped. New cards sit to the right, with a labelled arrow.
- Listeners cover editor open and close, a scene change, paste, drop, and a cancelable link click. spec, help, and validate describe the current API. apiVersion stays 6.
- The palette stays two entries. The command list is 82.
- Typing, editor closed, five rounds: +0.164 ms/key. Loaded mean 12.074. Unloaded mean 11.909.

## [0.30.0]
- Drawing gallery lists at most forty drawings, newest first. A tile uses the crop cache only. A miss stays blank. Choosing a row opens that drawing.
- Frame list shows the open drawing's frames. Choosing one scrolls to it. The outline dock stays the Roam children.
- Hide covers a frame on screen. It does not write opacity. The saved scene and the export stay as they were. Closing the editor drops the covers.
- The palette stays two entries. The command list is 80.
- Typing, editor closed, five rounds: +0.108 ms/key. Loaded mean 12.115. Unloaded mean 12.007.

## [0.29.0]
- A block with several images uses S to pick the next one, in string order. One image ignores S.
- A rotated drawing image keeps its angle. The region is stored in that image's box.
- Two or more links in a region caption open a chooser. One link still opens the region. Links of those links stay out.
- A sticky note is yellow, with bound text. A number stamp writes the next number. Stack places one copy underneath.
- The palette stays two entries. The command list is 78.
- Typing, editor closed, five rounds: +0.086 ms/key. Loaded mean 11.871. Unloaded mean 11.785.

## [0.28.0]
- A mind map node is a rectangle or an ellipse, its edge a line or an arrow, and its palette default, ink, or leaf.
- An indented paste becomes child blocks. A drawing is refused. At most forty.
- A block ref draws a dashed line. At most twelve.
- A plus adds a child. A badge shows the folded count. Tab and fold stay.
- Both sides alternates left and right. Org chart widens the sibling gap. Alt+L keeps five.
- A link opens that outline beside this map.
- Contrast picks black or white ink from the fill.
- One plain text follows the region caption. Markup and conflict write nothing.
- Native keys already add the next shape. No command.
- The palette stays two entries. The command list is 75.
- Typing, editor closed, five rounds: +0.129 ms/key. Loaded mean 12.118. Unloaded mean 11.989.

## [0.27.0]
- A task card embeds a to-do or done block. A checkbox swaps the Roam macro. The rest of the text stays. Better Tasks attribute blocks are shown and not written.
- A live query node renders the query. A pull watch on each named page, at most four, repaints. A query with no page stays a snapshot.
- A page card shows the attributes you name. Enter writes that attribute. An existing page is reused. Better Tasks attributes are shown and not written.
- Hovering an embed draws lines to other embeds on this canvas that mention each other. Lines leave with the pointer. At most twelve.
- The palette stays two entries. The command list is 67.
- Typing, editor closed, five rounds: -0.038 ms/key. Loaded mean 11.903. Unloaded mean 11.941.

## [0.26.0]
- Selected text becomes a page or a block. A prompt confirms the title. An existing title is reused. It becomes an embed or a link, and arrows follow. An image becomes a block and leaves the canvas. Turn back restores the text.
- This page lists images and drawings. Enter fits inside 480 by 360. Shift+Enter is the pixel size or the drawing bounds. The file address is reused and linked to the source. addFiles is not called. A drawing inserts an embed.
- One Name child, written or deleted by a prompt. Props stay. The open drawing shows the name.
- The palette stays two entries. The command list is 64.
- Typing, editor closed, five rounds: -0.201 ms/key. Loaded mean 11.808. Unloaded mean 12.009.

## [0.25.0]
- Scene JSON exports the drawing and imports into a new one. Images are refused. Props are not written.
- A tag is written onto selected text and a child page ref is added when it is missing. Show only that tag dims the rest.
- One export image updates on close when the scene changes. A collapsed linked-from list rewrites only when its refs change, and is deleted when empty.
- The palette stays two entries. The command list is 61.
- Typing, editor closed, five rounds: +0.105 ms/key. Loaded mean 11.989. Unloaded mean 11.883.

## [0.24.0]
- Live present tweens the open drawing between frames. Escape restores the view. The image slideshow stays.
- Slide builds hide later steps. Occlusion covers a region until reveal. Export copies, downloads, or inserts an image.
- The palette stays two entries. The command list is 55.
- Typing, editor closed, five rounds: +0.058 ms/key. Loaded mean 11.968. Unloaded mean 11.910.

## [0.23.0]
- A corner minimap on a large drawing. Click or drag it to pan. The pan does not write elements. A small drawing hides it. The minimap switch is remembered.
- The palette stays two entries. The command list stays 53.
- Typing, editor closed, five rounds: +0.112 ms/key. Loaded mean 11.980. Unloaded mean 11.869.

## [0.22.0]

- `dropSubgraph` appends a neighborhood snapshot to the open drawing. Plain text is the default. Links mode writes a page ref. A closed drawing is refused and is not opened. apiVersion stays 6.
- The palette stays two entries. The command list stays 53.
- Typing, editor closed, five rounds: -0.076 ms/key. Loaded mean 11.671. Unloaded mean 11.747.

## [0.21.0]

- Setting "Preview links only while holding Ctrl/Cmd", off by default. Off keeps the 250 ms link preview. On shows that preview only while Ctrl or Cmd is held, and hides it when the key is released.
- The palette stays two entries. The command list stays 53.
- Typing, editor closed, five rounds: +0.133 ms/key. Loaded mean 11.793. Unloaded mean 11.660.

## [0.20.0]

- Typing `[[` or `((` inserts the closer and leaves the caret inside. Selected words stay the alias, and a page pick writes `[words]([[Title]])`. An empty `[[` lists recent pages. A `#` lists referenced pages. Page rows show the ref count. Related appears only when semantic search is enabled.
- A quiet chip on an open mind map. "Outline update pending" after the queue has been busy for 2.5 s. "Could not update the outline" when the last write failed, until a later write succeeds. No second save control.
- The palette stays two entries. The command list stays 53.
- Typing, editor closed, five rounds: +0.077 ms/key. Loaded mean 11.797. Unloaded mean 11.720.

## [0.19.0]

- One selected embed, frame, or region anchor, and not while editing. Alt+arrows select the nearest anchor in a 90-degree cone. Shift+Tab selects its frame parent. Cmd/Ctrl+L copies `((uid))` when that anchor has a block. Alt+Enter opens the block in the sidebar. Space shows a cached crop in the crop popover and does not load app-excalidraw.js. Five settings, on by default. A key with nothing to do is left alone. Plain arrows still nudge.
- On a drawing or region block: Plexus: Open in graph view, and Plexus: Show mentions. Each opens that block's page. A failure only toasts. Drawing pages are not coloured in the graph. The palette stays two entries. The command list stays 53.
- Typing, editor closed, five rounds: -0.096 ms/key. Loaded mean 11.782. Unloaded mean 11.879.

## [0.18.0]

- A page link gets a badge with that page's reference count. Add to canvas inserts one embed beside the badge and no arrow. The citing block stays.
- Where is this cited? is a command-list item. It opens that popover and writes nothing. The palette stays two entries.
- Remove embed (block untouched) deletes only the anchor, then toasts that the block is unchanged. A region anchor that leaves toasts the same. Native Delete stays.
- Cut: toolbar hint and 900 ms pulse.
- Typing, editor closed, five rounds: -0.054 ms/key. Loaded mean 11.897. Unloaded mean 11.950.

## [0.17.0]

- Show as gallery wraps a regions container. Show as list returns to bullets. The container text stays `{{[[plexus-regions]]}}`.
- A block ref can set card size, alignment, bare, and padding. The region block stays as written.
- Create region from selection asks Frame, Group, or Loose shapes when more than one kind is selected. Escape cancels. The palette stays two entries.
- Typing, editor closed, five rounds: +0.097 ms/key. Loaded mean 12.255. Unloaded mean 12.158.

## [0.16.0]

- Canvas theme follows Roam, on by default, with captureUpdate NEVER. Closing the editor restores the stored theme, so edit time stays put. Fit on open is not called.
- Command list: Lock or unlock selection, Unlock all, Copy diagnostics. The palette stays two entries.
- Crop generation bumps when the extension version changes. Disk keys gain nN| when N is above 0.
- Typing, editor closed, five rounds: +0.131 ms/key. Loaded mean 11.991. Unloaded mean 11.860.

## [0.15.0]

- `apiVersion` stays 6. Command list, before Show in Compass: Focus mode, Todo mode, Embed query results, Embed page children, Link selected, Filter regions by tag. The same two palette entries attach on Cmd/Ctrl+P and drop when the palette closes. Alt+Shift+M still starts a mind map.
- Typing with the editor closed: -0.042 ms/key (five interleaved rounds, 42 keys, 5 s settle). Loaded 12.405, 12.019, 12.071, 12.195, 12.062 (mean 12.150). Unloaded 12.217, 12.088, 12.233, 12.195, 12.229 (mean 12.192).
- Focus cycles 1, 2, 3, all, off. Todo lights open TODOs, including embeds. Escape clears the veil. No scene write.
- At most 50 new cards; no block writes. Link selected adds `relates to::` and `((dest))`, toasts Undo, and skips an existing ref. Tag filter only dims outlines.

## [0.14.0]

- `apiVersion` is 6. `linksOf(uid)` and `framesOf(uid)` read `host.drawing(uid)` and return `[]` when the drawing is missing or the pull throws. They do not open an editor and do not load `app-excalidraw.js`.
- `open(drawingUid, {frame: elementId})` opens the drawing, then zooms to that one element. A non-string `frame` is not a region flag; `open(uid, {region: true, sidebar})` is unchanged.
- `regionsOf` starts its label at `Drawing · region`. The label is never the bare word Region.
- Command list gains "Show in Compass", before Region settings. The block-ref menu uses `ref-uid`; the drawing block menu uses `block-uid`. It calls `RoamCompass.focus` when Compass `isAvailable()` is true, otherwise toasts "Compass is not loaded" and writes nothing. The palette stays "Plexus: Commands…" and "Plexus: Mind map".
- Typing with Plexus 0.14.0 and Compass 0.5.0 loaded measured +0.142 ms/key (five interleaved rounds, 42 keys, 5 s settle, editor closed).

## [0.13.0]

- Process flows (MM-12): a sixth mind-map layout, "Mind map layout: Flow" (command list, canvas menu). It is not in the Alt+L cycle, and Alt+L on a flow map toasts and writes nothing. The outline is the source of truth:
  - The root is a start oval. Its child blocks are the main sequence, with an arrow from each step to the next; a step's own children continue the sequence right after it.
  - A step ending in `?`, or tagged `#decision`, is a diamond. Its children are branches: a `Yes:`, `No:` or any `Label:` prefix (up to 12 characters) becomes the label on the arrow and stays in the block. Each branch ends with an arrow to the step after the decision, unless it ends in a loop or merge reference or in a `#end` step (drawn as an oval).
  - A child block that is exactly `((uid))` and points at another step of the same flow draws a dashed arrow from its parent step (a loop or merge). Anything else is drawn as an ordinary step.
  - `Lane:: Name` or `#lane/Name` puts a step in a lane; steps without one inherit the lane of the previous step. Lanes are columns left to right, each a frame with a deterministic id, and each lane frame gets one cframe region block, created once and never removed. `#CCP` / `#CCP1` and `#hazard` add a chip at the step's top-right corner.
  - F2 edits the text between the prefix and the tags and keeps both. Drag only reparents (drop on a step); other drops and Alt+P do nothing. Attribute-block edges are not used in flow layout. Existing right, cause and fishbone maps are unchanged and reconcile to zero writes (golden tests).
- Templates (AUTH-10): "Insert template...", "New drawing from template..." and "Save selection as template..." (command list only; the palette still holds two entries). Eight built-in starters (HACCP flow, 5-Why, fishbone, Apollo cause map, SIPOC, swimlane, swab-site map, 16:9 slide) are generated in memory. User templates live on the page `Plexus/Templates`, one drawing child per named block (up to 50 listed, names up to 60 characters), shown with cached thumbnails. An insert lands at the viewport centre as one guarded write with fresh ids and one undo step. "Save selection" asks for a name in an in-page prompt, writes the elements into a new template drawing, waits for Roam's save, and reopens the original drawing; on any failure it reopens the original, deletes an empty template block and toasts.
- Arrange (AUTH-9): canvas menu "Plexus: Arrange >" with Arrange as row, column and grid, Equal size, Box around, Grid of images, Lay out frame children, Swap two and Untangle (up to 200 elements, deterministic). Each is one guarded write and one undo step, moves groups and frames with their children as units, keeps bound text with its container and re-routes straight bound arrows. Bent or elbow arrows keep their shape (the toast counts them). Mind-map nodes are skipped with "Map nodes follow the outline".
- Canvas menu: items can now have a flyout submenu, opened on hover or click, flipped left and clamped to the viewport, hidden when no child is enabled, and removed on dispose.
- `openDrawing` passes `placeholder` through and `newDrawing({fresh: true})` skips the reuse memo; both are additive.
- Measured (spec section 13): native align and distribute re-route bound arrows while plain `updateScene` moves do not; a map node's `frameId` survives a reconcile; `host.drawing(uid).elements` reads a closed drawing; the paste path re-ids elements and keeps `customData.firebaseUrl`.
- Limits: flow layout has no radial or up/down variants and no attribute edges; a merge target has no primary edge and takes the lane of the step before it; a ref that resolves outside the flow, or that has children, is a plain step; lane regions are not removed with their lane; the save-as-template flow skips images it cannot persist and reports the count; "New drawing from template" needs the editor closed.
- Verified live in Readwisenotes (spec section 13). Save-as-template polls the persisted element count every 40 ms and treats a closed editor as finished before a late write can count as saved. If the write has already landed, the block is kept and the toast is "Template may be incomplete". The editor toolbar hides while an Excalidraw popover is open by a class set only while that editor is mounted. Unload drops leftover portals after the disposers return. Folding a loop target drops the dashed arrow instead of rebinding it (recorded, not blocking). Typing with the editor closed: +0.04 ms/key.

## [0.12.0]

- Restore an earlier version (DATA-1): command list, canvas menu. An in-page dialog lists "This session" (the in-memory write-guard entries: label, time, element count) and "Saved on this device" (an IndexedDB ring, `plexus-snapshots`: at most 20 per drawing, taken when the editor unmounts and at most every 10 minutes while it is open, deduplicated, 20 MB per drawing and 100 MB overall). A restore is one guarded write with one undo step ("Restored - Cmd+Z brings the current version back"); elements missing from the old version are kept as deleted, mind-map elements keep their current state, and restored images whose file is gone stay as placeholders and are counted in the toast. Nothing is opened or written on an encrypted graph, where the saved list reads "Not kept on encrypted graphs". Before a restore, a chart insert or a builder commit, the current scene is snapshotted. Covered by unit tests only: `isEncrypted: true` opens nothing, and dispose closes the connection after in-progress writes. The live encrypted-graph check is not run.
- Builders (API-1): `RoamPlexus.build({style})` creates rect, ellipse, diamond, text, frame, line, box (container with bound text) and real bound arrows with labels, lays them out (row, column, grid, tree) and commits once with `commit(uid?)`. `apiVersion` is 5. See spec section 8.
- Cause-and-effect from JSON (MM-11): command list and canvas menu open a paste box for the Plexus Canvas chart schema and insert it (tree, fishbone or pentagon) at the viewport centre as one undo step. `RoamPlexus.scene(uid).addChart(json, {layout})` does the same.
- Cause maps from an outline (MM-11): the mind-map layouts "Cause" (a tidy tree growing left from the effect) and "Fishbone" (effect as the head, first-level causes as bones above and below a spine). The effect is red with a star in its label (display only), causes are coloured by depth, `#evidence` children get a dashed stroke, and the edge label is "caused by". Set from the command list ("Mind map layout: Right / Cause / Fishbone") or the canvas menu.
- Attribute blocks as edges (MM-7): a bare `Name::` child block whose children are nodes becomes a labelled edge instead of a node. Maps created by 0.12.0 have it on; older maps keep it off until you turn it on ("Mind map: attribute blocks as edges", command list or canvas menu). Toggling writes only the root element's marker, no blocks. `BT_attr*` blocks are never written.
- Task nodes and tag colours (MM-8): a node whose block starts with a `{{[[TODO]]}}` or `{{[[DONE]]}}` macro shows a checkbox (open or done, done drawn at half opacity). Alt+Enter toggles the macro; F2 edits the rest of the text. New setting "Mind map tag colors" (`urgent=#ffc9c9, done=#b2f2bb`): the first matching `#tag` sets the node fill.
- Drag to reparent and reorder (MM-1): dropping a mind-map node on the inner part of another node makes it that node's last child; dropping in the gap between siblings reorders (right, left, cause, down and up layouts); a drop with Cmd/Ctrl held, or outside every target, pins the node as before. A highlight ring shows the target. Each move is one block move through the map's write queue. Dropping a node into its own branch is refused.
- Mind-map keys (MM-2): Alt+Shift+Up/Down reorders among siblings; Shift+Tab selects the parent; Ctrl/Cmd+Alt+Arrow centres the view on a neighbour; Backspace or Delete removes a just-created empty node.
- Drawing to outline (GRAPH-5): "Drawing to outline..." writes the drawing's text, frames (as headings), embeds and links as a bullet tree under a `{{[[plexus-outline]]}}` child of the drawing block, ordered by arrows and reading order. Re-running replaces that container's children. More than 50 blocks asks first, more than 500 refuses. "Copy as Roam markdown" puts the same markdown on the clipboard. Nothing outside the container is written, and drawing props are untouched.
- The command list gains "Restore an earlier version...", "Cause-and-effect from JSON...", "Drawing to outline...", "Copy as Roam markdown", three "Mind map layout" rows and "Mind map: attribute blocks as edges"; the canvas menu gains the same. The command palette still holds exactly two entries. "Restore before last Plexus change" is unchanged.
- One-time changes to maps made before 0.12.0: task nodes redraw with a checkbox prefix, and Better Tasks attribute blocks (`BT_attr*` children) no longer appear as nodes. Existing maps otherwise reconcile to zero writes.
- Undo notes: a mind-map drag is in Excalidraw's history, so Cmd+Z with nothing selected moves the node back and the next pass pins it; undo map moves in the outline. Layout and attribute toggles are not undoable (they write with `captureUpdate: "NEVER"`); each toast says "choose again to change back".
- Alt-drag on a mind-map node duplicates elements in Excalidraw 0.18.0, so the pin gesture is Cmd/Ctrl-drag, not Alt-drag.
- Measured live: to pin a mind-map node, drag it and hold Cmd/Ctrl as you release. Holding Cmd/Ctrl before the drag starts does not grab the node (Excalidraw).
- Measured live: Roam's `fromMarkdown` turns a bullet starting with `# `, `## ` or `### ` into a heading and drops the hashes. A text item starting with "# " is therefore written block by block, so it is not turned into a heading. "Copy as Roam markdown" is unchanged.
- Measured live: on a 200-node map an outline edit's echo costs about 11 ms of Plexus work. The long task around it (about 170 ms) is Roam compressing and saving the 600-element drawing.
- Cut or moved to Later: the flip-side drop (moving a node to the other side of the root), the "Due" attribute for task nodes (Better Tasks has no due-date call and `BT_attr*` must not be written), and "Project to blocks" (cause map to blocks).
- Not verified live: everything in this entry ran against node fakes only. The Phase 12 live gate and the amendment 39 measurements are still open (the `fromMarkdown` corpus, `block.move` order, whether the star and checkbox glyphs render, image refetch after a restore, Cmd-drag release versus text links, whether the OS captures Ctrl+Alt+Arrow, first edit of a builder text with a non-default font family, the 200-node reconcile timings, the encrypted-graph and unload checks).

## [0.11.0]

- Frames and slides: a toolbar "Frames" flyout with six presets (A4, Letter, 16:9, 4:3, 1:1, Mobile), "Reformat selected frame", "Slide" (wrap the selection in a new frame) and 2x2 or strip layouts. Each action is one write. Frame order is kept in step with new frames.
- Print and PNG: "Print frames..." and "PNG per frame" (command list, drawing block menu) render each frame to a page or a PNG. Settings: print page size (letter, a4, 16:9) and margin (0-40 mm).
- Present from here: canvas menu, command list, and the region or frame ref and block menus start the presenter at a chosen frame. "Present this outline" builds a deck from a block's child refs (capped at 100). The presenter has a progress bar, a notes pane (N; "Add notes" is idempotent) and a laser and pen (settings: laser color and fade).
- Embed labels refresh: an embed anchor's label follows its source block. The refresh is debounced, waits while you edit, and is written with `captureUpdate: "NEVER"` so it adds no undo step and Cmd+Z does not revert it. An undo or redo of an older step can bring back an old label; the next refresh corrects it. Only the first 150 embed anchors in a drawing are watched; the rest refresh when the drawing opens.
- Paste from canvas: pasting Excalidraw elements into a Roam block inserts their text (first line in the block, the rest as sibling blocks, capped at 100 lines). Code blocks are left alone. Siblings are created through the Roam API, so Cmd+Z removes the pasted first line but the siblings survive it.
- The command list gains "Present from here", "Present this outline", "Print frames...", "PNG per frame" and "Make slide". The command palette still holds exactly two entries.
- Measured live: "Make slide" takes two undo steps (the first removes the name and order, the second the frame and the children's frame membership). Frames made by "Slide" keep Excalidraw's own id.
- Unverified live: real Roam Desktop printing (iframe print, CSP on the inline style, multiple-download prompt), undo counts for "Make slide" and a preset, whether the wrap-in-frame action updates the scene synchronously, native 2x frame export size, the `rm-block-input` class used by paste, and gate 1 (label writes) and gate 2 (page size via `Page.printToPDF` with `preferCSSPageSize`).
- Not implemented (measure first): the CSP fallback for the print style, the `body > .plexus-print` fallback, the zip fallback for PNG downloads.

## [0.10.0]

- Outline dock (NAV-7): a toolbar "Outline" toggle, Alt+Shift+O, and command-list rows "Toggle outline dock" and "Outline dock: show parent". The dock lists the drawing block's direct children (or its parent's), each in its own Roam editor, beside the full-screen canvas, which is narrowed by the dock width. Width is dragged from the left edge and kept in the `dock-width` setting (240-640, not in the settings dialog). Open state is remembered like the regions layer: a new mount reopens it, the close button clears it. Esc leaves editing, keeps the canvas selection, and leaves no Roam block selection. A footer "+ Add a block" adds a child.
- Drops onto the canvas (AUTH-2): drag a bullet from the main outline, the dock or (once the editor is closed) the sidebar onto the drawing. No modifier places embeds, Alt links, Shift plain labels ("Placed n labels"); a chip near the pointer names the mode. The dock header drags its page or block ref. Dropping the open drawing on itself is refused. File and library drops are untouched. One undo step, same caps as "Place on drawing".
- Clickable tokens in canvas text (NAV-1): Cmd-click (Ctrl-click off macOS) on `[[page]]`, `#tag`, `((block))` or `[label]([[Page]])` opens it; Shift opens it in the sidebar. Text with one link opens it, with several offers a chooser. Element links win over tokens; code, URLs and `{{...}}` are not scanned. Missing pages or blocks toast instead of navigating.
- Dock behaviour, measured live: a top-level dock block cannot be outdented with Shift+Tab (each top-level bullet is its own Roam render root, like a zoomed page). Esc with a Roam menu open ends editing, as Roam does elsewhere. Plain or Shift clicks on links inside the dock navigate like canvas links (minimize first; Shift opens the sidebar) instead of Roam's raw navigation, which would destroy the editor; Cmd/Ctrl/Alt clicks are left alone. Roam undo and redo (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y off macOS) work in dock blocks. With the dock open the toolbar wraps to two rows instead of running past the canvas.
- Tag grammar follows Roam: `word#tag` is a tag, and a trailing dot stays in the tag name (`#tag.` is the page `tag.`).
- No new command-palette entries.
- Not supported: Backspace/Delete on blocks selected in the dock does nothing (the dock swallows keys while it owns a selection, so blocks and canvas elements are never deleted together). Dragging from the right sidebar onto the canvas is not possible while drawing full-screen, because the editor covers the sidebar; the dock is the drag source. The label drag in the dock header may be blocked by its `mousedown` preventDefault in Chrome (unverified).
- Moved to Later: token hover preview.
- Unverified live: the N6 corpus comparison of `findTokens` against Roam's `renderString`; the real-Roam measurements and X5 checks for tokens; which Escape target (`window` or `document`) clears a dock selection (`dock.escapeVia()`) and whether the dock fell back to overlay mode (`dock.mode()`), both still to record in spec section 13.

## [0.9.0]

- New drawings where you are: `Plexus: New drawing here / below` (block menu), `Plexus: New drawing on this page` (page menu), and the slash command `/Sketch here`. The drawing opens at once. On a daily page it is a plain top-level child after the block's top-level ancestor. Locked against a double invoke. Setting "New drawing page name" (`{date}`, `{page}`, `{n}`).
- Embed picker: `Plexus: Embed page or block...` (toolbar "Embed...", canvas menu, Alt+Shift+E) searches pages and blocks, with natural dates ("tomorrow", "next friday", "Sep 30"), a "Today (always today)" row, and a last row "+ Create page" that writes only on an explicit pick. Shift+Enter on a `[[` or `((` pick inside canvas text drops the embed below that text. The "Related" section appears only when Roam semantic search is on; that call is unverified live.
- `[[` picker in canvas text gained the natural-date and "+ Create page" rows (explicit pick only).
- Live "today" embed (`plexus:today`): re-resolves at local midnight and when the tab wakes; `element.link` keeps the creation date.
- Paste refs: setting "Paste refs as" (text / embed / link). A pasted single `((uid))` or `[[Page]]` becomes an embed or a link node when the target exists; Shift keeps text; multi-line pastes pass through. Pasting an outline as nodes is Later.
- Place many blocks: multi-select menu "Plexus: Place on drawing" puts them in a grid as embeds (up to 30) or links (up to 500), one undo step. With no drawing open the list waits (10 minutes) and the canvas menu offers "Place N blocks here".
- Note cards: `Plexus: New note card` (Alt+Shift+N, toolbar "Note", canvas menu) creates a real block (setting "New note cards go": under the drawing, on the page, or on the daily page) and opens it for editing. Esc or Enter on an untouched card deletes only that block and its anchor.
- Default hotkeys: Alt+Shift+R region, I image region, P present, M mind map, E embed, N note. Hints in the canvas menu and toolbar tooltips; a Shortcuts list in the settings dialog.
- EMB-3 (live query node) is dropped: a query rendered through `renderString` is a static snapshot (measured 2026-09-29). It moves to Later.
- Command palette cut from 23 entries to 2 ("Plexus: Commands..." and "Plexus: Mind map"). Roam's own key handler pays about 0.055 ms per keystroke for every registered palette command, which was the whole typing regression (+1.3 ms per key; with palette registration off Plexus measured 12.4 ms against 12.6 ms unloaded). "Plexus: Commands..." opens a searchable list of all 23 actions with their hotkeys. Alt+Shift+R/I/P/E/N now also work through a document-level guard while a drawing editor is open; Alt+Shift+M stays a Roam hotkey.
- Not measured live: slash and multi-select callback arguments, and whether Roam leaves "/Sketch here" in the block. The code accepts either shape.

## [0.8.0]

- Regions layer: a "Regions" toolbar toggle (and `Plexus: Toggle regions layer`) outlines every drawing region in the open editor with a small caption chip. Click selects the region's elements, Shift-click opens the region block in the sidebar. Image kinds are not drawn; the layer is capped at 150 regions.
- `Plexus: Regions for all frames` creates a frame region for each frame that has none (at most 50 per run).
- `Plexus: Audit regions on this page` and `Plexus: Audit regions in graph` list broken regions in an in-page dialog with Open and Repair.
- Block menu: Select on drawing, Update region from selection, Repair region, Copy region link. Canvas menu: Copy drawing ref, Copy drawing embed, Regions for all frames, Restore before last Plexus change, Select text only, Remove element link.
- Write guard: a Plexus scene write that would remove four fifths or more of a drawing of more than 10 elements is refused with an "Apply anyway" toast. `Plexus: Restore before last Plexus change` undoes the last removing write (five per drawing, kept after the editor closes). Mind-map projection writes are guarded but not snapshotted, because the outline is their source of truth.
- Guard exemptions (only add elements, or write no elements): `addViaPaste` (migration, API `add`), `native.insertElements` (embeds), crop-to-region and the refresh paths. The roadmap's list of these as guarded was wrong.
- Automation API v4: `scene(uid).remove(ids, {force})`. Without `force`, a refused removal throws after the toast.
- Opening a region tweens the view (`Animation`: system / on / off; system follows reduced motion), respects a new "Zoom limit" (100 / 150 / 200), and pushes view history. Toolbar Back and Alt+Left (with nothing selected) return to the previous view. The spotlight is two pulses, or static under reduced motion.
- Setting "Open region links in the drawing": a page navigation to a region block opens the region (fresh load, or a push or replace navigation where the browser has the Navigation API; without it only the fresh-load check lands, never on Back or Forward).
- Crops: 2x PNG tier (`png2x`, plus a dark variant) captured natively when the editor is open, used by Copy crop as PNG and download; hovering a region ref shows a source peek from the cached thumbnail.
- Mind map: pending edits flush on `pagehide` and when the tab is hidden; a pass deferred by a gesture runs after 4 s. Limit: an unload with a native node-text edit still in progress can lose that edit, because Roam gives no unload hook that waits.
- Compass 0.4.0 opens drawing and region nodes through `RoamPlexus.open`.
- View history: only region opens push (Open region, region-link landing, Compass). Presenter slide jumps, Roam link jumps, mind-map arrow pans and API zoomTo do not. "Return to source block" is deferred.
- Crop tiers: hot crops already painted crisp from the svg, and 0.7.0 already rasterized a warm svg at 2x for Copy crop as PNG. The new png2x tiers add an exact dark paint (including regions over images) and a PNG when the svg cannot rasterize. The cold 1x path after a reload is unchanged and is the only path on encrypted graphs, so the "1x cold crops" open item stays open.

## [0.7.0]

- Quiet regions: new regions no longer get a placeholder caption. Captions come from the selection (visual order, container labels first, joined with " · ", 60 characters), or stay empty. Setting "Caption under crops" (written / always / never) plus per-ref "Hide caption" / "Show caption"; "Caption mode" (auto / ask / none).
- Caption cleanup: `Plexus: Clear placeholder captions (dry run)` reports old placeholder captions, applies on confirm, and `Plexus: Undo caption cleanup` restores them.
- Name a region from the right-click menu (`Plexus: Name region`).
- Image regions: a whole-image pick copies the image block ref instead of making a region (Alt forces a region); a click drops a pin (size 4/8/12, optional numbering) and asks for a caption.
- Crops: copy as PNG or SVG, download, insert as an image block, copy alias.
- Block aliases `[label](((uid)))` that point at a region show the crop on hover and open the region on a plain click (Shift, Ctrl and Cmd clicks stay Roam's); region cards are keyboard-operable with an accessible name.
- Crops refresh after the full-screen editor closes when the drawing changed.
- Automation API v3: `regionsOf` entries carry `label`. Compass 0.3.0 uses it.
- Deferred to P8: an area region matching the scene bounds is not converted to a drawing ref.

## [0.6.1]

- Region captions link their source blocks: a region made from a mind-map node, a canvas embed, or an element with a `[[Page]]`/`((ref))` link gets `((uid))`/`[[Title]]` in its caption instead of copied text, so the source block gets a backlink and the caption follows renames. Existing regions: right-click > Extensions > "Plexus: Link caption to source blocks".
- Canvas backlinks: regions and mind-map nodes that are referenced elsewhere show a quiet reference count at their top-right corner; clicking it lists the referencing blocks (click opens, Shift opens in the sidebar). Counts update live. Setting: "Show backlinks on canvas".

## [0.6.0]

- Region refs render as tidy cards by mode (image, thumbnail, link); hovering a thumbnail shows the full crop; crops follow the dark theme.
- `[[` and `((` picker in text elements, the mind-map input and the element hyperlink input.
- Right-click menus: Plexus items on region refs and blocks, plus a Plexus section in the canvas menu; per-ref "Show as link" and "Use default display".
- Region settings dialog (`Plexus: Region settings`); image and thumbnail heights, inline display and dark crops settings replace the max crop height.
- Opening a region zooms to at most 100%.
- `Plexus: Refresh crops for open drawing` re-renders the refs; `actions.refreshCropsForDrawing(uid)` added.

## [0.5.0]

- Legacy drawings: dry-run report of old ExcalDATA drawings (`Plexus: Legacy drawings (dry run)`) and migration into native drawings; the legacy block is never written.
- Automation API v2: scene registry, `whenOpen`, `add`/`update`/`remove`/`exportSvg`.
- Editable embeds: edit a drawing in place from an embed (Edit embed button, F2).
- Editable embeds: Roam autocomplete navigation keys (Esc, arrows, Enter, Tab, ...) now reach Roam while a menu is open, so `[[` menus can be closed and navigated.
- Fix: leaving an editable embed clears the Roam block selection left on the edited blocks, so a later Delete/Backspace cannot remove them.

## [0.4.0]

- Mind-map builder: create a mind map from an outline block, with two-way sync between the canvas and the Roam outline (add, edit, move, copy, delete, fold).
- Layouts: right tree and radial (Alt+L), pinned nodes (Alt+P), boundaries (Alt+B).
- Fix: opening several drawings from a region list no longer aborts on a single failure.
- Mind map from outline finds the block's parent through `:block/_children` (Roam has no `:block/parent`); found in live acceptance.

## [0.3.1]

- Fix: presenter no longer leaves "Rendering..." over a loaded slide; the HUD shows only the slide count and frame name.
- Fix: canvas embed overlay follows the Excalidraw editor theme instead of Roam's.
- Fix: block embeds show the containing page title as a muted header instead of repeating the block text.

## [0.3.0]

- Crop-aware regions: regions on cropped images map through the image crop; a region fully outside the crop reports "outside crop".
- Canvas embeds: Roam blocks and pages embedded on the canvas as live overlays, inserted from the clipboard.
- Frames as slides: present a drawing's frames in order from the command palette or block menu.

## [0.2.1]

- Fix: view-PNG bounds now include Excalidraw's frame name labels, so cold crops no longer fail the size guard in drawings with frames. `frame` regions extend up to the label. Crop cache version 3.
- Lasso polygons are simplified (Ramer-Douglas-Peucker, at most 48 points) before they are stored.
- Fix: Excalidraw's link tooltip no longer stays on screen after Plexus follows a link.
- Clicking an image-region crop now spotlights the region on the opened image.

## [0.2.0]

- Region kinds: group, frame, cframe (exact frame), poly, imgrect, imgpoly. "Frame (with margin)" toolbar button.
- Image regions: rect and Alt-lasso polygon crops on images inside drawings, plus a "Plexus: Region on image" block context menu command.
- Drawing links: clicking a Roam link on a drawing element opens the page or block (Shift opens in the sidebar); hover preview of the link target.
- Thumbnails via `actions.thumbnail` and a frozen `window.RoamPlexus` API (create, open, drawingsOn, thumbnail, change events).

### 0.1.0

- Scaffold from roam-extension-template.
- Region refs for native Excalidraw drawings (area and image-rect regions), cropped rendering, click to open zoomed with spotlight.
