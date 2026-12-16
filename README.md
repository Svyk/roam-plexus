# Plexus

Region refs and crops for Roam's native Excalidraw.

Plexus turns part of a `{{[[excalidraw]]}}` drawing into a real Roam block (a "region"). A region renders as a cropped image wherever it appears: inline, in `((uid))` refs, and in embeds. Click the crop to open the drawing full-screen, zoomed to the region with a brief spotlight. Shift-click opens it in the right sidebar. Links in a region's caption are real Roam refs, so the region shows up in those pages' linked references.

## Create a region

1. Open a drawing full-screen (the expand icon on the drawing).
2. Select the elements you want, then press **Region** (the dashed square) in the Plexus bar at the bottom of the editor. For part of a picture, select one image, press **Image region**, and drag a rectangle over it.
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

- Plexus: Commands... opens a searchable list of every Plexus action: 415 commands. With no query it shows your recent commands, a "For this selection" section that leads with the selection bar's default actions and then ranks rows by how well they fit, and the groups. Search ranks labels that start with the query, then word starts, then the rest. A row shows a hint, its hotkey and why it does not apply when it does not; Alt+click or the pin button pins up to 12 commands for the selection bar and tools dock. The core commands cover new drawings, regions, mind maps, embeds, note cards, presenting, printing, audits, restore, versions, templates, cache and settings. The groups below are added on top.
- Plexus: Mind map (Alt+Shift+M).

| Group | For | Examples |
|---|---|---|
| Arrows | Connect shapes and shape the arrows | Connect shapes, Make arrows elbow, Add next step…, Cycle arrowheads |
| Arrange | Spacing, alignment, layout and sizing of the selection | Align left, Distribute horizontally, Space evenly…, Auto layout…, Box with padding… |
| Lines | Turn shapes, freehand and lines into each other | Shape to line, Join lines, Taper stroke…, Pie wedge… |
| Text | Split, join and fit text | Split text into lines, Text to sticky notes, Font size up, Text on arc… |
| Style | Colours, strokes and fills | Adjust colours…, Darken fill, Stroke width…, Fill pattern… |
| Generate | Make shapes from rules or data | Year calendar…, Repeat selection…, Plot function…, Chart from table… |
| Select and view | Selection tools, view modes, zoom | Lasso select, Select similar, Zen mode, Zoom to… |
| Frames | Move between and tidy frames | Go to frame…, Next frame, Number frames…, Frames in a grid… |
| Images | Change an image on the canvas | Insert file…, Replace image…, Annotate image, Crop image to shape…, Invert in dark mode |
| Shape library | Keep and reuse shapes | Save selection as library…, Add selection to library, Import library file…, Insert from library file… |
| Import | Bring in SVG and icons | Import SVG…, Image to shapes, Insert icon…, Insert icon as image… |
| Frameworks | 74 thinking frameworks | Thinking framework…, Find framework…, Framework list as text |
| Links | Link shapes to pages, blocks and URLs | Link shapes to page…, Open link, Copy link to frame, clipped, Link details…, List links… |
| Paste | Clipboard to shapes | Paste as code block, Paste URL as link card, Paste lines as cards…, Paste table as grid… |
| Pens | Presets for the freehand tool | Pen preset…, Highlighter pen, Fine liner pen, Previous pen |
| Compass | Work with Roam Compass | Add Compass neighbours, Find page with Compass…, Compass trail to canvas, Show selection in Compass |
| Boards | Work with Plexus Diagram boards | Send selection to board…, Show on board…, Embed card from board…, Board to drawing… |
| Agent | Hand the selection to an agent | Copy selection for agent, Agent instructions |
| Embeds | Look at and tune drawing embeds and web embeds | Quick look at drawing…, Embed display options…, Embed latest drawing…, Embed details…, Narrow to block… |
| Cards | Notes behind shapes and text as blocks | Add note behind shape…, Text to block…, Selection to new drawing… |
| Browse | Side panel with tabs | Browse…, Browse drawings, Browse icons, Browse frames |
| Present | Slide sorter, timers, steps and options | Slide sorter…, Present…, Present with timer…, Step order…, Presenting options… |
| Print | PDF, handouts and page frames | Print or save as PDF…, Print handouts…, Printable layout… |
| Study | Flashcards from image masks | Add mask, Mask from selection, Make flashcards from masks…, Review due flashcards… |
| Canvas | Canvas preferences and behaviours | Zoom limits…, Canvas tint…, Relation ends…, Select newest |
| Sketch | Clean up freehand | Stroke to shape, Fill region…, Tidy handwriting, Palm guard: on/off |
| Shapes | Combine shapes and speech bubbles | Combine…, Combine: union, Speech bubble… |
| Mind map | Layouts, folding, looks and styling | Mind map layout: Radial, Mind map spacing…, Save mind map look…, Mind map: fold to level 1 |
| Drawing options | Per-drawing settings | Drawing options…, Use frame as thumbnail, Open mode for this drawing…, Download as SVG |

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
- Alt+Arrow selects the next flowchart box in that direction (an arrow-connected box first); Alt+Shift+Arrow adds it to the selection.
- Double-click near the start or end of a selected arrow to switch that arrowhead on or off.
- Duplicating a shape or text that starts with `1.`, `a)`, `Step 1` and the like continues the numbering (setting "Duplicate continues numbers").
- "Keyboard shortcuts…" lists every Plexus key and command. Change, turn off or reset any key, or give one to a command that has none; a clash with another Plexus, Excalidraw or Roam key shows a warning first.

Escape and Enter do nothing while text is being edited, a menu or dialog is open, or a Plexus form or picker is showing.

## Per-drawing options

A drawing keeps its own thumbnail frame, open mode and export choices as Roam attributes. The drawing block is the entity. Its last child is a collapsed `roam/meta::` block, and each option is one `Name:: value` block under it. Clearing an option deletes its block; opening a drawing writes nothing. The names are Drawing thumbnail, Drawing mode, Export background, Export theme, Export padding, Export scale and Export scene; "Drawing options…" edits them.

```
{{[[excalidraw]]}}
  roam/meta::
    Drawing thumbnail:: Cover
    Drawing mode:: view
    Export scale:: 2
```

## Toolbar, tools panel and selection bar

The Plexus bar at the bottom of a drawing has three groups of icons: Create (Region, Image region, Frames, Embed, Pages, Note, Mind map), View (Present, Regions, Outline, Back) and Panels (Browse, Tools, All commands). Hover a button for its name and shortcut. On a narrow canvas, groups move into the More menu. Setting "Toolbar buttons" shows names beside the icons.

The tools panel holds your pinned commands, then sections for Insert, Arrange, Export and View, then the pens. Right-click a button to pin or unpin it, drag the panel by its grip, or collapse it. The Tools button shows or hides it. The selection bar above a selection shows the actions for that selection, including Frame region, From crop and Edit embed.

Pens sit on the toolbar as coloured dots (fine liner, pen and marker to start; setting "Pens on the toolbar"). A click picks that pen. Right-click a dot to edit or remove it; "Edit pen…" sets colour, width, opacity, taper and stroke smoothing with a live preview.

Sticky notes are 200×200 with no border and text that grows or shrinks to fit. "Make sticky note" turns a rectangle with text into one; "Sticky colour…" and "Sticky note date: on/off" style it.

## Markdown images, link marks and image masks

- "Markdown image from block…" draws a block and its children as an image linked to the block. "Edit markdown image…" writes changes back to the block, and the image redraws when the block changes and the drawing opens again ("Refresh markdown images" does it at once).
- Shapes that link to a page, a block or a web address get a small mark at their top-left corner. Setting "Mark linked shapes" turns the marks off. Setting "Link brackets in canvas text" set to hide shows `[[Page]]` as Page on the canvas, in PNG and SVG exports and in Roam's thumbnail; editing a text shows the brackets again.
- "Edit markdown image…" opens a "Markdown image" tab in the side panel with Roam's own editor for the block, so Roam's shortcuts (undo, `((` search, Cmd+Enter) work there and Excalidraw ignores them. The controls are width, font, font size, text colour, background, border, padding, corners and CSS. "Set as default" stores the look for new images (setting "Markdown image defaults"). Formulas (`$$…$$`) are drawn with Roam's own KaTeX, the same as on your pages, or through Plexus Extras when the setting "Formula renderer" says so. Tables draw as a grid.
- "Markdown image to live embed" and "Live embed to markdown image" swap a picture and the live card of the same block in place, one undo step each. The look is kept for the way back.
- "Mask image with shapes…" clips a selected image to the closed shapes selected with it. "Remove image mask" restores it.

## LaTeX formulas

"LaTeX formula…" inserts a formula with a live preview, and "Edit LaTeX formula" changes the selected one. Plexus draws it with Roam's own KaTeX, the same renderer as `$$…$$` on your pages, so `\frac`, `\color`, matrices and mhchem chemistry such as `\ce{H2O}` work with no other extension. The picture carries its fonts, so PNG export and thumbnails keep working, and on a dark canvas a formula inverts like the strokes around it. A TeX mistake shows KaTeX's message in the dialog.

### Plexus Extras (optional)

Plexus Extras is a second, optional extension that carries MathJax for the LaTeX preamble page and the larger MathJax package set. Set "Formula renderer" to extras to use it. If it is not installed or not allowed, Plexus falls back to Roam's KaTeX. Install it the same way, at:

```
https://svyk.github.io/roam-plexus/extras/
```

Its setting "LaTeX formulas" is Off, Ask each time, Allow for 30 minutes or Always.

Macros for every formula go on the page `Plexus/LaTeX preamble` ("Edit LaTeX preamble" opens it), for example `\newcommand{\R}{\mathbb{R}}`. Extras 0.2.0 carries 32 MathJax packages, among them ams, mhchem, physics, mathtools, cancel, color, braket, bussproofs, cases and empheq. From a script, `RoamPlexus.scene(uid).addLatex(tex, { x, y, display, size, color, preamble })` adds a formula and `RoamPlexus.latex.toSvg(tex, options)` returns `{ svg, width, height }` with whichever renderer is in effect; pass `preamble: false` to skip the page.

## Side panel, quick look, slides, print and flashcards

- "Browse…" opens a side panel docked to the open drawing. The All tab searches drawings, frames, icons, shapes and images at once, with chips to narrow it to one type; the Drawings, Frames, Images, Icons and Library tabs show one type each. Switch between grid and list, star items, group them in collections, insert several at once, or drag a tile onto the canvas. Layers (command "Layers") is a tab of the same panel.
- The Pages tab searches pages, blocks and daily pages ("yesterday" finds the daily page), with chips for each kind and, when Roam Strata is loaded, a Strata toggle. Click or drag a row to add a page or block card. Select a card and run "Add pages it links to" or "Add pages that link here" to add its neighbours. The Pages button on the toolbar opens this tab.
- The Library tab shows chips for your graph libraries (`Plexus/Libraries/<Name>`), built-in read-only libraries, and "This computer", with **Add selection** at the top. A shape's menu moves, copies, removes or renames it (and copies built-in items). Saving to a page library closes and reopens the drawing, because Roam writes drawings only through its editor.
- "Resource information", the last row of each tile's menu (or `i` on a focused tile), shows where an item lives, when it was last edited and its size.
- A drawing embed shows a quick look button; Space on a focused embed opens it, Enter or Shift+Space opens the editor. "Quick look at drawing…" zooms from 25% to 800%.
- "Slide sorter…" reorders, skips and times slides. Skipped slides are left out of every presenter. "Present…" asks where to start; E leaves the slide show to edit, F goes full screen.
- "Print or save as PDF…" prints frames, the selection or the whole drawing with 1, 2, 3, 4 or 6 per page, notes, page ranges, tiling and crop marks. "Print handouts…" is the same dialog set to 4 per page.
- "Make flashcards from masks…" turns masks over an image into `Flashcards` blocks with a question picture and an answer picture. With "Review with Better Tasks" each card is a `{{[[TODO]]}}` with `BT_attrDue::`; click its question picture to review it, or run "Review due flashcards…". While presenting, click a mask to reveal it.

## Browse on any page

Shift+Alt+B, or "Plexus: Browse drawings" in Roam's command palette, opens Browse beside the main window with Drawings, Frames, Regions, Icons and Pages tabs. A drawing's drill button lists its frames and saved regions as cropped thumbnails, with a breadcrumb back. Insert (Enter, the + button or drag) puts a drawing, region, page or block reference at the caret of the block being edited. A frame goes into a block of its own after it. An icon is uploaded and goes in as an image. Tiles say "Used in N blocks" when something uses them.

"Search inside drawings…" searches the text, frame names, captions, tags and linked pages inside every drawing. Results show where the words matched; a click opens the drawing and glides to the spot. Quotes match exact words, `#tag` or `[[Page]]` keeps drawings that link that page.

## Embed hover bar and lens

Hovering a region embed in the outline shows a bar with Show (which region, frame or whole drawing), Lens, Quick look, Open in sidebar, Open drawing and Copy ref. Setting "Embed hover bar" turns it off.

The lens zooms out around the region inside the embed, by a slider or Alt+scroll. A mini-map jumps to another part, and shapes with a link carry a mark. Keep saves the view as a region block in the graph, next to the region it came from, and points the embed block at it: the kept view syncs to every computer, shows in Browse's Regions tab and can be referenced elsewhere. A notice offers Undo. Keeping the same padding again reuses that block. Sliding all the way out keeps the whole drawing for that embed.

## Snip parts of a drawing

Shift+Alt+S, the toolbar's Snip button, "Snip part of drawing" on the canvas menu, or the scissors on the hover bar of a drawing or region picture in the outline starts Snip. Drag a box; Shift keeps it square, Space moves it, Escape cancels, and its edges snap to nearby shapes unless Alt is held. Release writes a region block (`k=box`), puts `((uid))` on the clipboard (with a picture for other apps) and shows a toast: "Insert on today's page", "Insert below" (from the outline) and "Undo". Snipping the same box twice reuses the block.

Click a snip in any block to open the drawing and glide from the whole drawing into that part; Shift+click opens it in the sidebar. A snip pasted onto another drawing redraws when its source changes. Every region kind glides the same way.

## Block refs, colours and fill

- A `((block))` in canvas text, free or in a shape, arrow, sticky note or mind map node, shows the block's words and follows edits to the block. Editing the text shows the `((uid))` again. The "Refs in drawing" carrier block keeps the backlinks; Cmd/Ctrl-click opens the block.
- "Fill tool" (G) fills the enclosed area under the click and tints the area while you hover; click a fill to recolour it. "Pick colour" (Shift+Alt+D) samples the canvas, and Alt+click sets the background.
- The Colours tab of the side panel (command "Remap colours") lists every colour in the selection or drawing, SVG pictures included, and changes one everywhere in one undo step. "Next accent" rotates a colour scheme's accents across the selection.
- In the `((` list, Right arrow (Alt+Right) on a drawing block opens "Frames and regions" with thumbnails; Enter inserts the region ref. Left arrow or Backspace on an empty filter goes back.

## Annotate, nest and inspect

- "Annotate image" (right-click an image in a block, or the command palette) makes a child drawing with the picture locked behind a pen. The image shows an "Annotated" badge; hover it to preview the drawing, click it to switch between original and annotated.
- "Selection to new drawing…" with "Replace with nested drawing" moves the shapes into a new drawing and leaves a live nested card; Enter or double-click on the card opens it.
- The Inspect tab follows the selection (position, size, angle, stroke width, opacity, roundness, font size). Start a field with + or - to change several shapes by that much. Layer rows have group, ungroup, delete, order, lock and quick move.
- "Tag shapes…" adds hidden tags and a note; Find on canvas and "Select by tag…" use them. A tag written `#page` or `[[Page]]` links the drawing to that page.
- An empty drawing in a block shows an "Empty drawing. Click to draw." card.

## Mind map extras

"Link two mind map nodes…" (Alt-drag) draws a labelled cross-link. "Task date and priority…" (Alt+D), "Decorate mind map node…", "Flip mind map node to embed" (Alt+E), "Mind map: toggle auto layout", "Rearrange mind map" (Alt+R) and "Mind map input" (Alt+I, a docked input: Enter adds a child, Tab a child and stays, Shift+Enter a sibling). Alt+C, Alt+X and Alt+V copy, cut and paste a branch. These keys act only while a mind map node is selected.

## Slides panel and page builder

The Slides tab of the side panel shows live thumbnails with step counts and speaker notes, named decks, drag or Alt+Up/Down reordering, "Fit frame to screen", and Present (click from the start, Alt+click from that slide). "Step order…" has exit steps, timed starts (With previous, After previous, a delay, auto-advance) and "Move along path"; holding Space pauses "Present with timer…". "Printable layout…" opens a strip with Add page right or below, Rotate page, Remove page, Number pages, "Print empty pages" and a page count; the old grid is "Cover with pages…".

## Capture notes

"Capture note…" (Alt+Shift+C outside a drawing, the command list inside one) opens one form: a target page (search, today, recent pages, a date word such as "tomorrow", or a new title), Visual or Outline, an optional relation and a title.

- Visual adds a frame named with the title and time to the page's drawing, creating the drawing if needed, and opens it ready to type.
- Outline adds a block.
- Both get `Relation::` and `Captured:: [[today]]`, and today's daily page gets a timed line that references the capture with `Page::`.

"Undo last capture" removes all of it.

## Shape libraries

Click the **Library** tab on the right edge of a drawing to open the Plexus Library tab. Select shapes on the canvas and press **Add selection** to save them. If you do not have a library yet, type a name inline (prefilled "My shapes") and press Create and add. Libraries live on `Plexus/Libraries/<Name>` pages and sync through your graph to every computer.

Chips along the top switch between your graph libraries, the built-in **Visual notes** library and **This computer**, which holds Excalidraw's old device-only shapes. **All** searches every library at once. Excalidraw's canvas menu "Add to library" also saves to your graph library (or opens the inline name field when no single target is set). To restore Excalidraw's own sidebar, change setting **Library button opens** to `Excalidraw library`.

**Visual notes** has 200 hand-drawn shapes for a book on a page and other visual notes, in 13 categories: Book page, Layouts, Containers, Arrows, Diagrams, Charts, People, Ideas and thinking, Objects and tools, Nature and places, Technology, Science and health, Symbols and marks. **Add to my graph** copies them to `Plexus/Libraries/Visual notes`.

Search matches names, keywords and categories. Type `#arrows` or `[[Shapes/Arrows]]` to filter by category, or click a category chip. In Roam, each `Shapes/<Category>` page lists every shape in that category in its linked references.

Each shape on a library page is one collapsed block:

```
Lightbulb
    Category:: [[Shapes/Ideas and thinking]]
    Keywords:: idea, insight, aha
    (the drawing, compressed, in a code block)
```

Libraries hold up to 10,000 shapes. Older libraries, saved as one drawing per shape, still work; **Plexus: Upgrade library storage** converts one to this format.

**Import…** on the Library tab (or dropping a `.excalidrawlib` file, or pasting a `libraries.excalidraw.com` "Add to Excalidraw" link) imports a shared library into a graph library, with a preview, a guessed category and keywords, and `Source::` on the library page. Shapes from a graph library show **Used in N**; click it to list and open the drawings that use the shape.

"Ask for a new shape…" writes a request to `Plexus/Shape requests`. Plexus has no model of its own: an outside agent (for example Claude through the Roam MCP server) reads the requests with `px_shape_requests`, draws the shape and saves it with `px_library_add`, which marks the request done.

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
- Marker frames: a marker is a dashed outline that holds nothing, has its own title and never exports. "Frame to marker", "Marker to frame", "Marker title…", "Fit frame to screen…", "Hide marker frames" and "Hide marker titles". Markers count as frames for slides, links and lookup. Present offers Frames and markers, Frames only or Markers only. PNG, SVG, print, clipboard and thumbnails leave markers out.
- "Print frames..." prints one page per frame; "PNG per frame" downloads one PNG per frame. Page size and margin are in the settings dialog. Real printing in Roam Desktop is worth a check on your machine.
- Embed labels on the canvas follow the source block after a short delay. Pasting canvas elements into a Roam block pastes their text, one bullet per line.
- "Step order…" starts a step on click, with the previous one or after it (with a delay), can move a shape along a line or arrow ("Move along path"), and can move the slide on by itself after some seconds.
- "Export drawing…" exports the whole drawing, the selection, a frame or a box you draw, shows the output size, and remembers your choices. Setting "Keep export image as a light and dark pair" keeps a light and a dark picture under the drawing.
- Drop chute: select a frame and run "Make a drop chute for this frame". Drop elements on its `→ name` pill to send them into the frame; the drag and the send are one undo step. The pill follows the frame's name and shows how many elements it has sent since the drawing was opened, and a click on it jumps to the frame and offers "Back". A chute whose frame was deleted is dashed and takes no drops.

## Clippings, print for markup and lift a photo

- "Clip PDF selection": select text in a Roam PDF reader and run it (or right-click a PDF highlight block and pick "Plexus: Clip to drawing") to place that passage on the open drawing as a picture of the real page region, with the page's highlights and notes painted over it. The clipping links to a source pin on the PDF block, the same pin Plexus Diagram writes. "Refresh clipping" redraws it after you add or change highlights. Rendering uses the open reader, Roam's own pdf.js or Plexus Extras; if none is available, open the PDF once in Roam.
- Print for markup: tick "Add lift marks" in "Print or save as PDF…". Each page gets corner marks and a sheet code, and a sheet record is kept under the drawing block's "Print sheets".
- "Lift a photo…" reads a photo of a marked sheet, finds its sheet record and shows a preview. Apply puts the marks on the drawing in one undo step: pen as ink, highlighter over a clipping as a real PDF highlight, other highlighter as a band, notes and arrows linked to what they touch. A second lift of the same sheet adds only new marks. Dropping a photo of a marked sheet on the drawing offers the same. If the graph cannot be written, the lift draws nothing; run Apply again. "Show or hide lifted ink" toggles the ink; "Keep lifted photos" (setting) keeps the photo under the sheet record.
- Lifted notes with links (experimental): a handwritten note tied by an arrow or a line to highlights in a clipping becomes a note block under the drawing's Notes, with a `label:: ((highlight))` link per highlight and a labelled arrow to each; a link to anything else is an arrow only. In the lift dialog, untick a link or change its label before Apply; the dialog says what each link writes. This is covered by tests and has not yet been checked in a live graph.

## Margin notes

- "Link note to highlights": select a note (a text, or a shape tied to a block) and one or more clippings, run it, tick the highlights and give each link a label (default "about"). The links live in the graph as `label:: ((highlight))` attributes under the note's block, so other tools read them too, and each is drawn as a labelled arrow to an invisible anchor over the highlight that moves with its clipping. A plain text note first becomes a block under the drawing's Notes; a text that already links to a web address or a page cannot be a note. Undo on the canvas removes the arrows and keeps the links in the graph.
- "Draw links from the graph" adds the arrows for links made elsewhere (the outline, another drawing, the margin notes extension) that the drawing does not show yet. It never writes to the graph.
- "Relabel margin link": select one margin arrow, run it and type a new label. The link's attribute in the graph and the arrow's label both change. A reserved label ("quote"), one with a colon or an empty one is refused and nothing is written. Undo on the canvas puts the arrow's old label back and keeps the new label in the graph.
- "Unlink margin link": select one margin arrow and run it. The link leaves the graph (one reference; the attribute block goes only when that was its last value) and the arrow leaves the drawing. The note block, its text and its other links stay. Undo on the canvas brings the arrow back and keeps the link out of the graph. An arrow whose link is no longer in the graph is removed on its own, and no other link is touched.

## Bound shapes

"Bind shape to block…" ties a rectangle, ellipse, diamond or sticky note to a Roam block. The label follows the block's words and the colour follows `Status::`, `BT_attrStatus::` or TODO/DONE ("Status colours…" sets the colours). Typing in the shape writes back to the block and keeps its TODO, links and children. "Make block from shape" creates the block under `Notes`; "Unbind shape" removes the tie.

## Diagrams from outlines

- Mind map layouts "Cause" and "Fishbone" turn an outline into a cause map; "Mind map: attribute blocks as edges" draws `Name::` blocks as labelled edges. Drag a node onto another to reparent it, or between siblings to reorder. Alt+Enter toggles a task node; the "Mind map tag colors" setting fills nodes by `#tag`.
- "Cause-and-effect from JSON..." inserts a chart from the Plexus Canvas schema. "Drawing to outline..." writes a drawing's text as an outline under a Plexus block; "Copy as Roam markdown" copies it.
- "Restore an earlier version..." lists this session's changes and versions saved on this device (not kept on encrypted graphs).
- `RoamPlexus.build()` and `scene(uid).addChart()` script the same from other extensions (`apiVersion` 5). `RoamPlexus.commands()` lists the command list and `RoamPlexus.run(id, { answers, timeoutMs })` runs one from a script (`apiVersion` 10); `timeoutMs` defaults to 20 seconds. API 10 adds `scene.group`, `addMermaid`, `addIcon`, `importSvg`, `addImage`, `zoomTo`, `exportPng`, `listMethods()`, `validate("call", { method, args })`, `panel` and `selectionActions`, and more `build()` options.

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
| `px_apply` | `uid`, `expectedRevision`, `requestId`, `ops` (max 500), `dryRun?` | `{ ok, revision, created, updated, deleted, receipt }` |
| `px_get_selection` | none | selected elements with their labels, bounds and revision |
| `px_list_commands` | `query?`, `group?`, `limit?` (max 500) | `{ commands: [{ id, label, group, when?, hint?, interactive? }], count, total, truncated }`; `query` needs every word in the label, id or group |
| `px_run_command` | `uid`, `id`, `answers?` | `{ ok }` or `{ ok: false, error }`; always a scripted run, so nothing opens |
| `px_export_image` | `uid?`, `format` (`png` or `svg`), `selectionOnly?`, `maxWidth?`, `theme?`, `padding?`, `area?` | PNG data URL of the saved drawing, or SVG of the open one |
| `px_status` | none | readiness, versions, the open drawing, Compass and Diagram, counts and error codes |
| `px_create_drawing` | `page?`, `parentUid?`, `name?`, `template?`, `ops?` | the new drawing's uid and id map |
| `px_open_drawing` | `uid`, `mode?` | opens the drawing full-screen |
| `px_check_layout` | `uid?` | overlaps and overflow findings with fixes, bounds and free space |
| `px_inspect_library` | `text` (library file JSON, max 5 MB) | counts, per-item bounds, groups, missing images, hash |
| `px_find_icons` | `query`, `limit?` | icon names for an `icon` op |
| `px_result` | `requestId` | the stored receipt of an earlier call |
| `px_guide` | `topic?` | worked examples and rules by topic (`shapes` covers the Visual notes house style) |
| `px_shape_requests` | `limit?` | open shape requests on `Plexus/Shape requests` |
| `px_library_add` | `library`, `name`, `elements`, `category?`, `keywords?`, `keepStyle?`, `requestUid?`, `requestId?`, `dryRun?` | validates, normalises and writes a shape to a graph library, optionally marking a request done |

`px_apply` writes only the drawing open full-screen, as one undo step through the write guard. Ops are `add`, `update`, `delete`, `move` and `select`. An arrow or line with both `start` and `end` element ids (existing, or added earlier in the same ops) needs no `x`, `y` or `points`; a label is edited through the shape's `labelId`. A `link` is `[[Page]]`, `((block uid))`, an http(s) address or `null`. Bound arrows the ops did not edit follow the shapes they moved. `px_apply` and `px_run_command` need a `uid`; a write never guesses the open drawing. Every tool replies in one envelope (`apiVersion`, `session`, `ok`, `status`, `target`, `revision`, `mutation`, `persistence`, `warnings`, and `errorDetail` with a code and a recover line on failure), and arguments over 2 MiB are refused. A wrong `expectedRevision` returns `stale` and writes nothing; one invalid op fails the whole call; the same `requestId` again returns the first receipt without writing. "Copy selection for agent" and "Agent instructions" in the command list copy the selection as JSON, or a short guide, to the clipboard.

From a script, `window.RoamPlexus.commands()` returns `[{ id, label, group, when?, hint?, interactive? }]` for the command list and `window.RoamPlexus.run(id, { answers, timeoutMs })` runs one, resolving to `{ ok: true }` or `{ ok: false, error }`. A run with an `answers` array is scripted: forms and pickers take the answers in order (an object per form, an id or index per picker), nothing opens, file pickers never open (the command shows a toast and stops), and only one scripted run is active at a time. `timeoutMs` defaults to 20000 and is held between 1000 and 120000. Rows that need a person (a dialog, a file, presenting, exporting, moving to another view) carry `interactive: true`; a scripted run of one returns `{ ok: false, error: "This command needs a person" }` and does nothing. A scripted run never downloads a file or starts the lasso. A run without `answers` is interactive and opens its forms and pickers as usual. `px_run_command` uses the same call with the default timeout and is always scripted: with no `answers`, a command that asks for input stops at its first prompt.

## Development

```
npm ci --ignore-scripts
npm run check
```

Edit `src/`; `extension.js`, `extension.css`, and `deploy/` are generated. See `docs/spec-plexus.md` and `docs/phase1-contract.md`. `docs/spec-obsidian-parity.md` is the parity ledger: every Obsidian Excalidraw behaviour and where Plexus stands on it.

To add a command pack, create `src/packs/<name>.js` that exports `id`, `group` and `commands(env)`, keep the pure logic in `src/model/`, and run `npm run build`, which regenerates `src/packs/index.js`.

## Licensing

MIT. Obsidian Excalidraw and K-Plex are AGPL; only their ideas were used, no code. Bundled icons are from Lucide (ISC); see THIRD_PARTY_NOTICES.md. Plexus Extras bundles MathJax (Apache-2.0); its licence texts ship as `extras/THIRD-PARTY-LICENSES.txt`.
