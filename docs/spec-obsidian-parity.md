# Obsidian Excalidraw parity ledger

This ledger lists every behaviour row from the 2026-12 parity inventories and says whether Plexus has it. It is dated 2026-12-13. Statuses were re-read after the 0.60.0 work. Upstream is AGPL, so only its behaviour was recorded here, never its code or text.

Status values: Had (done before the 2026-12 port), Shipped (a command pack, agent tool or gesture now in the repo), Partial, Not yet (could be built), Left out (will not be built).

## Summary

| Inventory | Rows | Had | Shipped | Partial | Not yet | Left out |
|---|---|---|---|---|---|---|
| Commands, hotkeys, buttons and menus (CMD) | 144 | 17 | 70 | 0 | 0 | 57 |
| Settings (SET) | 104 | 13 | 40 | 1 | 0 | 50 |
| View interactions (VIEW) | 47 | 14 | 27 | 1 | 0 | 5 |
| View interactions, rest (VIEWB) | 67 | 14 | 34 | 1 | 0 | 18 |
| Script library (SCR) | 151 | 10 | 105 | 0 | 0 | 36 |
| API, CLI and companion plugin (API, CLI, EXT) | 165 | 17 | 103 | 1 | 0 | 44 |
| New since 2.28 (NEW, REL) | 77 | 8 | 44 | 0 | 0 | 25 |
| Excalidraw fork canvas features (FORK) | 78 | 5 | 41 | 1 | 0 | 31 |
| Flip the card, added in 0.50.0 and 0.51.0 (FLIP) | 17 | 0 | 17 | 0 | 0 | 0 |
| Total | 850 | 98 | 481 | 5 | 0 | 266 |

The Plexus catalog inventory (00) is context for the Had rows and has no rows of its own.

## Commands, hotkeys, buttons and menus (CMD)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| CMD-001 | Create new drawing in a new pane | Had | "New drawing on page" / "New drawing on today" |
| CMD-002 | Create new drawing in a new tab | Left out | Native in Roam: has no tabs; shift-click opens the sidebar |
| CMD-003 | Create new drawing in the active pane | Had | "New drawing here" |
| CMD-004 | Create new drawing in a popout window | Left out | Not applicable: no popout windows in Roam |
| CMD-005 | New drawing and embed it in the active document (new pane) | Had | "New drawing below" creates and embeds |
| CMD-006 | New drawing and embed (new tab) | Left out | Native in Roam: see CMD-002 |
| CMD-007 | New drawing and embed (active pane) | Had | "New drawing here" |
| CMD-008 | New drawing and embed (popout) | Left out | Not applicable: see CMD-004 |
| CMD-009 | Open existing drawing (fuzzy picker, new pane) | Left out | Native in Roam: search and `[[` navigation |
| CMD-010 | Open existing drawing in the current pane | Left out | Native in Roam: same |
| CMD-011 | Typing an unknown name in the picker offers to create it | Left out | Native in Roam: `[[new page]]` creates a page |
| CMD-012 | Embed a drawing | Had | "Embed page or block…", "Transclude block" |
| CMD-013 | Embed the most recently edited drawing | Shipped | Embeds: "Embed latest drawing…" lists the last five drawings |
| CMD-014 | Template picker (blank, templates, auto-use of a single one) | Had | templates in 0.2x |
| CMD-015 | Create drawing with a Thinking Framework | Shipped | Frameworks: "Thinking framework…" |
| CMD-016 | Browse Thinking Framework Libraries | Shipped | Frameworks: "Find framework…"; Library tab of "Browse…" with shared library import (`.excalidrawlib` file, drag-drop, or URL / Add to Excalidraw link) |
| CMD-017 | Ribbon icon "New drawing" (show/hide setting) | Left out | Not applicable: Obsidian ribbon |
| CMD-018 | Empty-tab "New Drawing" button | Left out | Not applicable: Obsidian empty tab |
| CMD-019 | File-menu "New drawing" in the file's folder | Left out | Not applicable: vault folders |
| CMD-020 | File/editor menu "Open as Excalidraw Drawing" | Left out | Not applicable: frontmatter-key markdown files |
| CMD-021 | Toggle between Excalidraw and Markdown mode | Shipped | Flip the drawing (0.50.0): Alt+Shift+F with nothing selected turns the canvas to its Notes block; Drawing | Notes toggle in the breadcrumb bar |
| CMD-022 | Convert markdown note to Excalidraw drawing | Left out | Not applicable: file format |
| CMD-023 | Convert `*.excalidraw` files (command, two file-menu items incl. Logseq) | Left out | Not applicable: file format |
| CMD-024 | Decompress current Excalidraw file | Left out | Not applicable: compressed-json file |
| CMD-025 | Open Excalidraw drawing from an image embed line | Shipped | Embeds: "Open drawing from image" |
| CMD-026 | Copy link to this drawing | Had | "Copy ((drawing))", "Copy drawing embed" |
| CMD-027 | Save (Ctrl+S, also updates transclusions) | Left out | Native in Roam: saves the component on change |
| CMD-028 | Ctrl/Cmd+S in text editor commits the text then saves | Left out | Not applicable: Roam autosave |
| CMD-029 | Ctrl/Cmd+Shift+S swallowed (blocks Save As) | Left out | Not applicable: no Save As in Roam |
| CMD-030 | Disable autosave for the session | Left out | Not applicable: Roam owns saving |
| CMD-031 | Enable autosave for the session | Left out | Not applicable: same |
| CMD-032 | Toggle view mode for all drawings until restart | Shipped | Select and view: "View mode" on the open drawing; setting "Open drawings in"; Roam opens one editor at a time |
| CMD-033 | Toggle raw/preview text mode ("toggle-lock") | Left out | Not applicable: markdown file mode |
| CMD-034 | Fullscreen command | Left out | Native in Roam: Roam's expand control |
| CMD-035 | Esc exits fullscreen | Left out | Native in Roam: handles it |
| CMD-036 | Hold Ctrl/Cmd for hover preview | Left out | Not applicable: Obsidian page preview |
| CMD-037 | Toggle UI mode (tray/desktop) | Left out | Not applicable: Obsidian mobile layout |
| CMD-038 | Toggle left-handed tray mode | Left out | Not applicable: same |
| CMD-039 | Toggle enable-context-menu | Shipped | Canvas settings include the right-click menu (0.36.0) |
| CMD-040 | Modifier-key override list (HotkeyEditor) | Left out | Not applicable: Obsidian hotkey scope |
| CMD-041 | Mod+F opens in-drawing search | Shipped | Select and view: "Find on canvas" (Cmd/Ctrl+F); setting "Cmd/Ctrl+F searches the canvas" |
| CMD-042 | Alt+Arrow flowchart navigation | Left out | Native in Roam: native flowchart actions |
| CMD-043 | P key leaves freedraw back to selection | Shipped | Select and view gestures: P leaves freedraw back to selection |
| CMD-044 | Search for text in drawing | Left out | Native in Roam: native searchMenu |
| CMD-045 | Navigate to frame (fuzzy frame picker) | Had | "Frame list", Frames: "Go to frame…" |
| CMD-046 | Frame settings dialog (enable, name, outline, clip) | Shipped | 0.59.0: Frames "Frame settings…" dialog edits global and per-frame enable, name, outline and clip switches; disabled frames are skipped by Next/Previous frame |
| CMD-047 | Toggle inverted binding behavior | Left out | Native in Roam: native binding toggle |
| CMD-048 | Toggle frame rendering | Left out | Native in Roam: native |
| CMD-049 | Toggle frame clipping | Left out | Native in Roam: native |
| CMD-050 | Marker frames visible toggle (empty-canvas menu) | Shipped | "Hide marker frames" |
| CMD-051 | Marker frame titles visible toggle | Shipped | "Hide marker titles" |
| CMD-052 | Set or clear drawing thumbnail frame | Shipped | Drawing options: "Use frame as thumbnail", "Clear drawing thumbnail" |
| CMD-053 | Copy element link (plain) | Left out | Native in Roam: native copyElementLink / linkToElement |
| CMD-054 | Copy link, group variant | Shipped | Links: "Copy link to group" |
| CMD-055 | Copy link, frame variant | Shipped | Links: "Copy link to frame" |
| CMD-056 | Copy link, clipped-frame variant | Shipped | Links: "Copy link to frame, clipped" |
| CMD-057 | Copy link, area variant | Shipped | Links: "Copy link to area" |
| CMD-058 | Copy-link prompt (alias, anchor 100%, frame by name) | Shipped | Links: "Copy link…" (alias, frame name, padding, open at 100% zoom) |
| CMD-059 | Open link under selection (pane modifiers) | Had | Links: "Open link", "Open link in sidebar"; tab, split and popout targets do not exist in Roam |
| CMD-060 | Open selected text as link | Shipped | Links: "Open text as link", "Open text as link in sidebar" |
| CMD-061 | Insert link to a file | Shipped | Links: "Insert page link text…" with a page search field (0.50.0 suggests matching pages as you type); no alias |
| CMD-062 | Insert Obsidian command as link (cmd://) | Left out | Not applicable: Obsidian command ids |
| CMD-063 | Remove text element link | Had | canvas menu row |
| CMD-064 | Select text element only | Had | canvas menu row |
| CMD-065 | Open link properties | Shipped | 0.59.0: Links "Link details…" and "Edit link and alias…" inspect and edit kind, target, alias and text in one undo step |
| CMD-066 | Insert image or drawing | Had | AUTH-14 |
| CMD-067 | Insert image dialog: Shift+Enter inserts at full size | Shipped | Images: insert picker (0.26.0) fits to 480x360 on Enter and uses pixel size or drawing bounds on Shift+Enter |
| CMD-068 | Insert markdown file | Had | "Embed page or block…" |
| CMD-069 | Insert PDF with page-range modal | Shipped | 0.60.0: Extras "Insert PDF pages…" opens a local PDF picker and page-range form via Plexus Extras 0.3.0 (core stays zero-dep) |
| CMD-070 | PDF modal options (frame/border, group, lock, layout, scale) | Shipped | 0.60.0: Extras "Insert PDF pages…" supports Column/Row/Grid layout, 1.5x/2x/3x scale, optional named frames, and lock for markup |
| CMD-071 | Insert last active PDF page | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| CMD-072 | Import SVG as grouped elements | Shipped | Import: "Import SVG…", "Import SVG file…" |
| CMD-073 | Convert image SVG to editable elements | Shipped | Import: "Image to shapes" |
| CMD-074 | Insert ANY file | Shipped | Images: "Insert file…" |
| CMD-075 | Universal modal: heading/frame dropdown, Anchor to 100% | Shipped | Images: "Insert file…" (picture or link card, optional frame) |
| CMD-076 | Insert LaTeX symbol | Shipped | Text: "LaTeX formula…" with a live preview (needs Plexus Extras) |
| CMD-077 | Edit LaTeX formula (selected-element button) | Shipped | Text: "Edit LaTeX formula" (needs Plexus Extras) |
| CMD-078 | Insert Lucide icon | Shipped | Import: "Insert icon…", "Insert icon as image…" |
| CMD-079 | Icon Library command | Shipped | Browse: "Browse icons"; Import: "Insert icon…" |
| CMD-080 | Visual Resource Manager | Shipped | Browse: "Browse…"; also on any page (Shift+Alt+B), with a frame drill-down |
| CMD-081 | Open sidepanel | Shipped | Browse: "Browse…", "Close panel"; script API `RoamPlexus.panel` |
| CMD-082 | Insert editable markdown image | Shipped | Embeds: "Markdown image from block…" draws a block and its children as an SVG image linked to the block |
| CMD-083 | Edit selected markdown image | Shipped | Embeds: "Edit markdown image…" edits the block text, width and style and writes the block back |
| CMD-084 | Convert markdown image to embeddable (and back) | Shipped | "Markdown image to live embed" and "Live embed to markdown image" |
| CMD-085 | Paste code block | Shipped | Paste: "Paste as code block" makes a monospace text card; no syntax colouring |
| CMD-086 | Add back-of-note card | Shipped | Cards: "Add note behind shape…" |
| CMD-087 | Back-of-note section picker (SelectCard) | Shipped | Cards: "Pick note…" |
| CMD-088 | Flip image (open the back-of-note) | Shipped | Flip a shape or card in place (0.50.0): Alt+Shift+F on a selection shows its back on the canvas; "Open note behind shape" stays for the sidebar |
| CMD-089 | Move back-of-note card to file | Shipped | 0.59.0: Cards "Move note to its own page…" handles blocks under `Notes` and blocks outside `Notes` with a Copy/Move prompt (default Copy, up to 200 children; refuses drawing ancestors) |
| CMD-090 | Convert text element to file | Shipped | Cards: "Text to block…" |
| CMD-091 | Save image from URL to local file | Shipped | Images: "Keep a copy of web image" |
| CMD-092 | Duplicate image (new file id) | Shipped | Images: "Duplicate image as copy" |
| CMD-093 | Reset image to 100% / reset aspect ratio | Shipped | Images: "Image to original size", "Restore image proportions" |
| CMD-094 | Embeddable properties | Shipped | Embeds: "Embed details…" |
| CMD-095 | Scale selected embeddables to 100% of zoom | Shipped | Embeds: "Embed at 100%" |
| CMD-096 | Embeddable action menu (floating, fades after 5 s) | Shipped | Selection bar (embed actions: Fit, 100%, Details, Narrow or Open); setting "Show the selection bar" |
| CMD-097 | Embeddable "Zoom to fit" | Shipped | Embeds: "Fit embed to view" |
| CMD-098 | "Narrow to heading..." | Shipped | Embeds: "Narrow to heading…" |
| CMD-099 | "Narrow to block..." | Shipped | Embeds: "Narrow to block…" |
| CMD-100 | Hide/show properties of embedded note | Left out | Not applicable: Obsidian frontmatter |
| CMD-101 | Lock/unlock reading mode of embedded note | Left out | Not applicable: Obsidian editor modes |
| CMD-102 | Base-file "Pin view" | Left out | Not applicable: Obsidian Bases |
| CMD-103 | Web embed: reload original link | Shipped | Embeds: "Reload embed" |
| CMD-104 | Web embed: open current link in browser | Shipped | Embeds: "Open embed in browser" |
| CMD-105 | Web embed: copy source of data:text/html | Shipped | Embeds: "Copy embed source" |
| CMD-106 | Configure drawing preview (selected element) | Left out | No element shows another drawing as a picture; nested drawings are blocks |
| CMD-107 | Invert image(s) in dark mode | Shipped | Images: "Invert in dark mode", "Match images to theme"; the images follow a theme flip |
| CMD-108 | Crop and mask image | Left out | Native in Roam: native cropEditor; region crops shipped |
| CMD-109 | PDF crop, save page position, capture page | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| CMD-110 | Annotate image in Excalidraw | Shipped | Images: "Annotate image" on an image in a block makes a child drawing with the image locked behind; "Annotated" badge with hover preview and an original-or-annotated switch |
| CMD-111 | Refresh scene images | Left out | Not applicable: image cache of Obsidian |
| CMD-112 | Export image dialog | Shipped | Drawing: "Export drawing…" (background, theme, padding, scale, selection only, embed scene, remember) |
| CMD-113 | Export PNG to file | Had | PNG download |
| CMD-114 | Export PNG to vault | Had | image-block insert |
| CMD-115 | Export PNG to clipboard | Left out | Native in Roam: native copy as PNG |
| CMD-116 | Export SVG to file | Shipped | Drawing options: "Download as SVG" |
| CMD-117 | Export SVG to vault | Shipped | Drawing options: "Insert SVG as a block" uploads the SVG as a child block |
| CMD-118 | Export SVG to clipboard | Had | SVG text copy; native copy as SVG |
| CMD-119 | Export `.excalidraw` scene file | Had | scene JSON export |
| CMD-120 | PDF export tab | Shipped | Print: "Print or save as PDF…" (the browser print dialog gives the PDF) |
| CMD-121 | Screenshot export tab | Left out | Not applicable: main-workspace window capture |
| CMD-122 | Export settings: padding, scale, theme, background, links, embed scene, selected-only, remember | Shipped | Drawing: "Export drawing…"; the choices can be saved with "Drawing options…" |
| CMD-123 | Export stencil library (.excalidrawlib) | Shipped | Shape library: "Save selection as library…" |
| CMD-124 | Copy selection for agent | Shipped | Agent: "Copy selection for agent" |
| CMD-125 | Show CLI and agent instructions | Shipped | Agent: "Agent instructions" |
| CMD-126 | Run OCR / Rerun OCR / OCR selected elements (3 commands) | Left out | OCR needs an external service |
| CMD-127 | Script store ("Install or update Excalidraw Scripts") | Left out | Needs a script engine that runs arbitrary code |
| CMD-128 | Script buttons by folder in the tools panel | Left out | Needs a script engine that runs arbitrary code |
| CMD-129 | Pinned script buttons in the toolbar (hold 1.5 s to unpin) | Left out | Needs a script engine that runs arbitrary code |
| CMD-130 | Selected-element action provider registry for scripts | Left out | Needs a script engine that runs arbitrary code |
| CMD-131 | View autostart scripts | Left out | Not applicable: script engine |
| CMD-132 | Obsidian Tools Panel (draggable, minimizable island) | Shipped | Select and view: "Tools dock" is a compact panel of pinned commands |
| CMD-133 | Custom pens in toolbar: click activates and enters freedraw | Shipped | Tools dock pen strip: a click applies the pen and switches to freehand |
| CMD-134 | Custom pen: second click resets the pen | Shipped | Tools dock pen strip: a click on the active pen restores the earlier style |
| CMD-135 | Custom pen: double-click within 500 ms opens pen settings | Shipped | Tools dock pen strip: a second click within 500 ms opens the pen's settings |
| CMD-136 | Custom pen: freedrawOnly resets stroke outside freedraw | Shipped | Pens: a pen preset restores the earlier width, opacity and colour when the freehand tool is left |
| CMD-137 | Release notes | Left out | Not applicable: Plexus has CHANGELOG |
| CMD-138 | About Excalidraw / Learn Excalidraw | Left out | Not applicable: Obsidian menu entries |
| CMD-139 | Delete selected image or markdown file from the vault | Left out | Not applicable: vault files |
| CMD-140 | Obsidian Publish SVG check | Left out | Not applicable: Publish |
| CMD-141 | Title-bar actions (install scripts, save, raw/preview, open link) | Left out | Not applicable: Obsidian tab title bar |
| CMD-142 | "File does not exist" dialog (create Markdown / Excalidraw / embed) | Left out | Not applicable: Roam `[[` creates the page |
| CMD-143 | Insert link to file on tablet/mobile context menu | Left out | Not applicable: mobile Obsidian |
| CMD-144 | Pane-menu "Open as Markdown" / "Convert to new format" | Left out | Not applicable: file format |

## Settings (SET)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| SET-01 | Ribbon icon; open new drawing in empty tab | Left out | Not applicable: Obsidian workspace chrome |
| SET-02 | Release notes, update notice, manifest-mismatch warning | Left out | Not applicable: Depot handles updates |
| SET-03 | Splash screen | Left out | Not applicable: cosmetic, Obsidian-only |
| SET-04 | Thinking Frameworks folder | Left out | Not applicable: vault folder; templates live on Plexus/Templates |
| SET-05 | Offer frameworks when a drawing is blank | Shipped | Setting "Offer frameworks on blank drawings"; a chip opens the picker |
| SET-06 | Excalidraw folder for new drawings | Had | `drawing-name` page-name template (0.30) |
| SET-07 | Embed folder, crop and annotate folders | Left out | Not applicable: vault paths |
| SET-08 | Template file / folder | Shipped | Settings: "Default template for new drawings" fills a new drawing from that template or starter. 0.52.0: shipped; "New from template" is unchanged |
| SET-09 | Script folder | Left out | Needs a script engine that runs arbitrary code |
| SET-10 | Stencil library file location, name, migration | Left out | Library files are saved and imported as files, not kept in a vault |
| SET-11 | Frame thumbnail rename policy, per-drawing thumbnail and anchors | Shipped | Drawing options: "Use frame as thumbnail", "Clear drawing thumbnail", and (0.59.0) `Drawing thumbnail anchor::` wired into gallery thumbnails and frame list; setting "Renaming a thumbnail frame" |
| SET-12 | Compress JSON, decompress for markdown view | Left out | Not applicable: file format |
| SET-13 | Autosave intervals (desktop, mobile) | Left out | Native in Roam: saves the block itself |
| SET-14 | Filename prefix, postfix, date format | Had | `drawing-name` tokens {date} {page} {n} |
| SET-15 | Embed prefix, file extension, crop prefix/suffix, preserve size | Left out | Not applicable: file naming |
| SET-16 | AI master switch, provider choice | Left out | AI features need provider keys; not in core |
| SET-17 | Text, vision, image models, reasoning effort, token budgets, usage, logging | Left out | AI features need provider keys; not in core |
| SET-18 | API key storage | Left out | AI features need provider keys; not in core |
| SET-19 | Double-click creates text (toggle) | Shipped | Setting "Double-click empty canvas adds text" |
| SET-20 | Disable canvas context menu | Shipped | Setting "Show the canvas right-click menu" |
| SET-21 | Reading mode, hover preview, PDF-export image rendering | Left out | Not applicable: Obsidian views |
| SET-22 | Sidepanel popout, tab titlebar buttons | Left out | Not applicable: Obsidian chrome |
| SET-23 | Desktop / tablet / phone UI modes, left-handed, reapply | Left out | Not applicable: fork-only tray UI |
| SET-24 | Font size override | Left out | Not applicable: Obsidian CSS |
| SET-25 | Dynamic styling (UI colors follow canvas) | Shipped | Canvas: "Canvas tint…"; setting "Tint the toolbar from the canvas colour" |
| SET-26 | Markdown embeds match theme | Left out | Roam's Excalidraw has no embeddable renderer |
| SET-27 | New drawing matches theme | Had | `theme-follow` (0.16.0) |
| SET-28 | Existing drawing matches theme | Had | `theme-follow` |
| SET-29 | Follow theme changes while open | Shipped | Setting "Canvas theme follows Roam" follows a live theme flip while a drawing is open |
| SET-30 | Default open mode (normal, zen, view) | Shipped | Drawing options: "Open mode for this drawing…"; setting "Open drawings in"; applied after the scene loads |
| SET-31 | Phone/tablet footer padding | Left out | Not applicable: mobile toolbar |
| SET-32 | Pinch zoom in pen mode | Left out | Touch gestures not workable in an extension |
| SET-33 | Invert wheel zoom | Shipped | Setting "Reverse zoom direction" |
| SET-34 | Zoom to fit on open | Shipped | Setting "Fit drawing when it opens" |
| SET-35 | Zoom to fit on resize | Shipped | 0.59.0: Canvas "Fit on resize…" and `fit-on-resize-mode` setting (`off`, `unchanged`, `always`) alongside "Toggle fit on resize" |
| SET-36 | Zoom-to-fit maximum level | Shipped | Setting "Fit zoom limit (%)" caps fit on open, fit on resize and the fit commands |
| SET-37 | Zoom step | Shipped | Select and view: "Wheel zoom step…"; setting "Wheel zoom step (%)" |
| SET-38 | Zoom minimum and maximum | Shipped | Canvas: "Zoom limits…"; settings "Smallest zoom (%)", "Largest zoom (%)" |
| SET-39 | Max image zoom-in resolution | Left out | Not applicable: fork renderer |
| SET-40 | Pen mode on open (never / mobile / always) | Shipped | Setting "Pen mode on open" (never, touch, always) |
| SET-41 | Double-tap eraser | Left out | Too deep for an extension: fork touch handling |
| SET-42 | Single-finger panning in pen mode | Left out | Too deep for an extension: fork touch handling |
| SET-43 | Crosshair cursor | Left out | Too deep for an extension: fork |
| SET-44 | Custom pen presets (style) | Shipped | Pens: "Pen preset…", "Pen from current style…", "Remove custom pen…" keep up to 12 saved pens; "Edit pen…" sets name, colour, width, opacity, stroke style, taper and smoothing with a live preview; up to 5 pens show on the bottom toolbar (setting "Pens on the toolbar", right-click a slot to change, edit or remove it, "Add pen to toolbar…") |
| SET-45 | Freehand shape options (taper, easing, streamline) | Partial | 0.59.0: Pens "Edit pen…" supports taper, **Steadiness** (`streamline`, 0–1) and **Pressure curve** (`easing`) applied on stroke end plus a passive live steadied-stroke preview overlay (`pen-stabilizer-preview`); Excalidraw's underlying live ink engine remains un-streamlined until pointer-up |
| SET-46 | Grid direction | Left out | Grid lines are drawn by Roam's renderer, not reachable |
| SET-47 | Grid color, dynamic color, opacity | Left out | Grid lines are drawn by Roam's renderer, not reachable |
| SET-48 | Native grid and snap toggles | Left out | Native in Roam: Roam's 0.18.0 |
| SET-49 | Laser color and decay time | Had | presenter laser only (`laser-color`, `laser-decay`) |
| SET-50 | Laser decay length | Shipped | Setting "Laser trail length" |
| SET-51 | Sync element link with text | Had | NAV-1 tokens |
| SET-52 | Second-order links | Had | Regions: "Where is this cited?"; Roam linked references are native |
| SET-53 | Hover preview without Ctrl | Had | `preview-modifier` (0.21.0, inverse) |
| SET-54 | Allow Ctrl-click to open links | Shipped | Setting "Ctrl/Cmd-click opens a link" |
| SET-55 | oEmbed title for URLs | Left out | Needs a network fetch |
| SET-56 | Default link target (adjacent pane / main / new tab) | Shipped | Setting "Open links in" (main window or sidebar) |
| SET-57 | Focus existing tab | Left out | Not applicable: Obsidian tabs |
| SET-58 | Link brackets | Shipped | Setting "Link brackets in canvas text" shows or hides them, also in exports (0.38.0) |
| SET-59 | Link prefix, URL prefix | Shipped | Links: a mark beside each shape that links to a page, block or web address; "Toggle link marks"; setting "Mark linked shapes" |
| SET-60 | Link opacity | Left out | Low value |
| SET-61 | Parse todo and icons in text | Shipped | 0.52.0: setting "Show TODO and DONE as checkboxes" shows a task macro as a checkbox glyph in embed cards, transcluded and block-ref canvas text |
| SET-62 | Transclusion wrap, default wrap | Shipped | Setting "Wrap embedded text at (characters)" |
| SET-63 | Page transclusion character limit | Shipped | Setting "Page embed length (characters)" |
| SET-64 | Remove quote signs in transclusion | Shipped | Setting "Remove leading > from embedded text" |
| SET-65 | Long-press link open (desktop, mobile) | Left out | Touch gestures not workable in an extension |
| SET-66 | Double-click link opens in view mode | Shipped | Setting "Double-click opens a link" |
| SET-67 | Drop modifiers (web, local file, internal, 4 categories) | Shipped | Settings map plain, Shift and Alt to embed, link or label; drop modifiers are configurable and the drop chip shows the result (0.50.0) |
| SET-68 | Link-click modifiers (pane, tab, popout, properties) | Shipped | Link modifier keys are configurable (0.50.0): main window, sidebar, Compass, region or nothing; pane, tab and popout targets do not exist in Roam |
| SET-69 | Hotkey overrides for Obsidian conflicts | Left out | Not applicable in Roam |
| SET-70 | Image type (SVG / PNG) for embeds | Left out | Not applicable: Roam renders its own image |
| SET-71 | Embed toolbar | Had | Crop popover on region embeds |
| SET-72 | Wikilink, comment, embed type, placeholder, Canvas immersive | Left out | Not applicable: markdown embed syntax |
| SET-73 | Rendering concurrency | Left out | No render queue exists to tune |
| SET-74 | Cache retention and image/scene cache | Shipped | `cache-on-disk`, `cache-limit-mb`, and (0.59.0) `cache-retention-days` TTL expiry for disk and memory caches (memory-only on encrypted graphs) |
| SET-75 | Purge cache | Had | "Clear crop cache" |
| SET-76 | Purge backups | Shipped | Maintenance: "Remove old versions…" keeps the newest 5, 10 or 20 |
| SET-77 | Reuse exported image | Had | "Keep export image" (EXP-9) |
| SET-78 | Preview matches theme | Had | `dark-crops` |
| SET-79 | Default embed width and height | Shipped | `figure-width` (0.59.0, 80–4000 px), `figure-height`, `thumb-height` |
| SET-80 | Export defaults persisted (scale, padding, background, theme) | Shipped | Drawing: "Export drawing…" starts from the drawing's export options (format and area kind too, saved with "Remember these for this drawing"), then the last values this session, then the last values used, kept as the default for every drawing |
| SET-81 | Embed scene in exported PNG/SVG | Shipped | Drawing: "Export drawing…" embeds the scene in PNG and SVG; Drawing options: "Import scene from image…" reads it back |
| SET-82 | Per-drawing export keys | Shipped | Drawing options: "Drawing options…" stores the five export options per drawing |
| SET-83 | PDF export (page, orientation, tiling, margin, paper, align) | Shipped | Print: "Print or save as PDF…" sets paper (A0 to A6, Letter, Legal, Tabloid, Ledger, HD screen, frame and custom sizes), orientation, margin, fit, alignment, tiling and paper colour. 0.52.0: the sizes already existed; fixed export size now ships (FORK-65) |
| SET-84 | Auto-export (SVG, PNG, light and dark pair, keep in sync) | Shipped | "Keep export image" rewrites the image on close when the scene changed; PNG, SVG or both (0.50.0); light and dark pair setting stays |
| SET-85 | Legacy auto-export, sync .excalidraw | Left out | Not applicable: file format |
| SET-86 | PDF import (scale, border, frame, gap, columns, lock) | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| SET-87 | Embeddable appearance defaults and per-element dialog | Left out | Roam's Excalidraw has no embeddable renderer |
| SET-88 | Markdown-as-image defaults (width, height, font, colors, CSS) | Left out | Needs a note-to-image renderer; note cards cover the use |
| SET-89 | Paste code block as | Shipped | Paste: "Paste as code block" makes a monospace text card; 0.52.0: "Paste code as image…" makes a picture, "Edit code image" copies its code |
| SET-90 | Image deletion preference | Had | fixed: block untouched |
| SET-91 | Font download policy, Google fonts catalogue, setup wizard | Left out | Too deep for an extension: custom font registry |
| SET-92 | Vault and local fonts, CJK packs, favorites | Left out | Too deep for an extension |
| SET-93 | Per-drawing font | Left out | Not applicable: markdown-embed styling |
| SET-94 | Script engine, field suggester, allow JS | Left out | Needs a script engine that runs arbitrary code |
| SET-95 | Autostart and onload scripts | Left out | Needs a script engine that runs arbitrary code |
| SET-96 | Command links (`cmd://`) | Left out | Needs a script engine that runs arbitrary code |
| SET-97 | LaTeX default, preamble | Shipped | The formula form has display style, size and colour; page `Plexus/LaTeX preamble` holds macros for every formula ("Edit LaTeX preamble") |
| SET-98 | OCR service and key | Left out | OCR needs an external service |
| SET-99 | File-type indicator, live-preview immersive, fade markup, suggestions | Left out | Not applicable: Obsidian editor |
| SET-100 | Linter dummy text, Zotero footnotes, sliding panes, legacy files | Left out | Not applicable in Roam |
| SET-101 | Settings recovery, copy settings, promo | Left out | Not applicable in Roam |
| SET-102 | Per-drawing option storage (attribute child blocks) | Shipped | Drawing options: "Drawing options…"; options are `Name::` blocks under one `roam/meta::` child (see Per-drawing options) |
| SET-103 | Drawing as crop mask (`mask`) | Shipped | Images: "Mask image with shapes…" clips an image to closed shapes; "Remove image mask" restores it |
| SET-104 | Plugin marker, open-md, embed-md keys | Left out | Not applicable: file format |

## View interactions (VIEW)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| VIEW-1 | Cmd/Ctrl-click a text link token opens target | Had | text-links.js, 0.10.0 |
| VIEW-2 | Alt/Shift modifier variants on link click (new pane, split, window) | Partial | Fixed modifier map (Shift sidebar, Alt Compass); pane, split and window targets do not exist in Roam |
| VIEW-3 | Configurable modifier map for link click, per action | Shipped | Link modifier keys are configurable per modifier (0.50.0); "Link details…" states the map |
| VIEW-4 | Click on element link (element/group/frame link) navigates in canvas | Had | 0.2.0, hover preview 0.21.0 |
| VIEW-5 | Hover preview of linked note on link hover | Had | hover-preview.js |
| VIEW-6 | Hover preview needs Ctrl option | Had | Setting "Preview links only while holding Ctrl/Cmd" |
| VIEW-7 | Link chooser when an element holds several links, with second-order links | Shipped | Links: a shape with several links opens a chooser with up to 10 second-hop pages |
| VIEW-8 | Long-press on a link opens it (touch/pen) | Shipped | Setting "Long press opens a link" (500 ms, touch or pen) |
| VIEW-9 | Double-click behavior: open link in view mode, disable text editing option | Shipped | Settings "Double-click opens a link" and "Double-click empty canvas adds text" |
| VIEW-10 | Click on a block-ref word in a text element | Had | 0.32.0 |
| VIEW-11 | Drop internal Roam block/page onto canvas as embed, link or label | Had | drop.js, 0.10.0 (default embed, Alt link, Shift label) |
| VIEW-12 | Drop modifier map is configurable, with hint chip | Shipped | Drop modifier map is configurable and the drop chip follows the modifier keys (0.50.0) |
| VIEW-13 | Drop local file (image, PDF, md) onto canvas | Had | Roam's own upload handles image and file drops |
| VIEW-14 | Drop web URL onto canvas as link, embed, bookmark or image | Shipped | Dropping a web address makes a link card; Shift makes linked text; no network request |
| VIEW-15 | Drag an embedded-note's side drag handle | Left out | Not applicable: Obsidian file explorer drags; Roam equivalent is the block bullet drag (VIEW-11) |
| VIEW-16 | Paste block refs / page refs as live cards | Had | canvas-paste.js, 0.9.0 |
| VIEW-17 | Paste URL becomes embed or link card | Shipped | Setting "Pasted web addresses" (ask, card, text) |
| VIEW-18 | Paste code block as embeddable card or Markdown image (setting: ask) | Shipped | 0.52.0: "Paste code as image…" (form prompt) and "Edit code image"; no paste gesture |
| VIEW-19 | Paste image and text transclusion helpers | Shipped | Image paste is native; 0.59.0 adds "Paste text as Markdown image…" creating a note under `Notes` on submit |
| VIEW-20 | Embeddable note card on canvas, editable | Had | embeds.js, 0.3.0/0.5.0, note cards 0.9.0 |
| VIEW-21 | Embeddable card header menu (open, zoom, color, transparent, interaction lock) | Shipped | Embed hover bar (0.39.0: Show, Lens, Quick look, sidebar, Open drawing, Copy ref), display modes and open arrow (0.49.0), editing lock; colour and transparent are Obsidian chrome |
| VIEW-22 | Website / YouTube / Vimeo embeddable with start time | Shipped | 0.52.0: a Roam `{{[[video]]}}` block embedded as a card plays through the embed card |
| VIEW-23 | PDF page embed with crop, bookmark and capture | Left out | Needs a PDF renderer; Roam has its own PDF annotator |
| VIEW-24 | Markdown-as-image (note rendered to SVG on canvas) | Shipped | Markdown images render a block tree as SVG text and refresh when the drawing opens; editing is a form, not a side panel |
| VIEW-25 | Raw vs parsed text mode toggle for a text element | Shipped | Canvas: "Toggle link text" |
| VIEW-26 | Text element with link syntax shows resolved label | Shipped | Every block ref in canvas text, free or bound, shows the block's words and refreshes when the block changes; the "Refs in drawing" carrier keeps the backlinks |
| VIEW-27 | Image-reference link: `#^group`, `#^area`, `#^frame`, `#^clippedframe` | Shipped | Links: "Copy link to group", "Copy link to frame", "Copy link to frame, clipped", "Copy link to area" |
| VIEW-28 | Image width and size suffixes, padding on embedded drawing | Shipped | Region refs take a pixel size such as `/400x300` (0.50.0); padding in region embeds (override.pad) |
| VIEW-29 | PDF rect and rotation reference grammar | Left out | Needs a PDF renderer |
| VIEW-30 | Drawing embed in a note: click to open, long-press and double-click variants | Shipped | Click opens the editor; long press opens quick look (0.39.0); a double-click variant adds nothing |
| VIEW-31 | Drawing embed toolbar (open, frame picker, padding slider, fullscreen, copy) | Shipped | Embed hover bar on region embeds: Show menu (region, frame, whole drawing), lens with padding Keep, quick look, sidebar, open, copy ref |
| VIEW-32 | Drag-resize embed that rewrites the embed link | Shipped | Drag handle and Alt+Arrow resize an embed; the width is stored with the embed |
| VIEW-33 | Fullscreen preview of a drawing embed with PNG upgrade | Shipped | Embeds: "Quick look at drawing…"; sharper image after 150%; works with an editor open |
| VIEW-34 | Frame thumbnails and the marker-frame UI | Shipped | Marker frames (0.39.0), frame list (0.30.0) and Slides tab with thumbnails and reorder (0.41.0) |
| VIEW-35 | Minimap | Had | minimap.js 0.23.0 |
| VIEW-36 | Zoom to fit on open, max zoom level, search | Shipped | Settings for fit on open and resize, zoom limits and fit zoom limit (0.36.0) |
| VIEW-37 | Theme following (dark/light) of the drawing | Had | 0.16.0 |
| VIEW-38 | Per-image dark-mode invert | Shipped | Images: "Invert in dark mode", "Match images to theme" |
| VIEW-39 | LaTeX equation images on canvas | Shipped | LaTeX formulas sit on the canvas as SVG images (needs Plexus Extras) |
| VIEW-40 | Visual Resources panel (drop folders of images) | Shipped | Browse (0.37.0, 0.39.0) is the equivalent; the insert picker (0.26.0) covers the rest |
| VIEW-41 | Image embed inserted from file chooser | Had | insert-picker.js / image-insert.js 0.26.0 |
| VIEW-42 | Link clipboard: copy element link | Left out | Native in Roam: native copyElementLink |
| VIEW-43 | Convert text to note card | Had | note-tool.js |
| VIEW-44 | URL image to local file | Left out | Not applicable: Roam uploads are native |
| VIEW-45 | onLinkClick / onLinkHover / onPaste / onDrop script hooks | Shipped | Script API 10: events `link-click`, `paste`, `drop` and hook `linkhover` can veto Plexus's handling |
| VIEW-46 | Drawing preview in notes rendered as image (reading and live preview) | Had | Page embeds are live overlays, which is the Roam design |
| VIEW-47 | Cmd-click on an image to open a drawing from the image | Shipped | Cmd/Ctrl-click on a kept export picture opens its drawing; Embeds: "Open drawing from image" |

## View interactions, rest (VIEWB)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| VIEWB-1 | Part refs: area, group, frame, clippedframe | Shipped | Links: "Copy link to group", "Copy link to frame", "Copy link to frame, clipped", "Copy link to area" |
| VIEWB-2 | taskbone part ref | Left out | Not applicable: Obsidian Taskbone integration only |
| VIEWB-3 | as-image ref: block or section text rendered as an image | Shipped | 0.59.0: "Render block as image…" renders a block or selection as a Markdown image card alongside note cards and live embeds |
| VIEWB-4 | Padding suffix on a part ref | Had | `pad=` on regions; "Plexus: Card padding..." 0..48 |
| VIEWB-5 | Size tokens WxH and style in the embed alias | Shipped | Card size s/m/l and align, plus a pixel size token `/WxH` on region refs (0.50.0) |
| VIEWB-6 | Anchor at original size (100% suffix) | Shipped | Links: "Copy link…" with "Open at 100% zoom"; the ref opens centred at 100% |
| VIEWB-7 | PNG vs SVG output and width-based scale tiers | Shipped | 0.59.0: render scale and format pickers plus adaptive display-density quick-look loading (3x only when screen density needs it) |
| VIEWB-8 | Quick-preview reuse and persistent image cache with retention | Had | cache commands in the command list; retention setting unverified |
| VIEWB-9 | Theme follows app; per-drawing dark export override | Shipped | `host/theme.js` follows Roam; the drawing option "Export theme" (light, dark, follow) also applies to the kept export image (0.50.0) |
| VIEWB-10 | Re-render on source change, debounce, stale-render guard | Had | `region-sync.js`; README "embed labels follow the source block" |
| VIEWB-11 | Text refs render as normal markdown | Left out | Native in Roam: block refs |
| VIEWB-12 | Table-cell and Live Preview source-token mapping | Left out | Not applicable: CodeMirror editor only |
| VIEWB-13 | Preview lightbox: zoom 0.25..8, wheel, pan, pinch, keys, read-only, movable window | Shipped | Embeds: "Quick look at drawing…" (zoom 25% to 800%, wheel, pinch, drag, keys); Space on a focused embed |
| VIEWB-14 | Lightbox modifier-click opens the drawing | Had | click opens zoomed with spotlight, Shift-click sidebar |
| VIEWB-15 | Hover image preview popover | Had | `hover-preview.js`, Ctrl/Cmd option |
| VIEWB-16 | Embed toolbar with on/off setting | Shipped | Embed hover bar; setting "Embed hover bar" |
| VIEWB-17 | Open-action modifier map with tooltip | Shipped | Region-ref hover bar: the Open button's tooltip lists click, Shift+click, Alt+scroll and Space, following "Open in sidebar" |
| VIEWB-18 | Long-press (500 ms, 10 px) and double-click open | Shipped | Long press (500 ms) opens quick look; a plain click already opens the editor, so no double-click handler |
| VIEWB-19 | Frame picker on an existing embed | Shipped | Embeds: "Embed display options…" picks the saved region, whole drawing or a named frame |
| VIEWB-20 | Padding slider with live overlay | Shipped | Embeds: "Embed display options…" previews padding live; Cancel restores it |
| VIEWB-21 | Edit embed syntax from toolbar | Left out | Native in Roam: edit the block text |
| VIEWB-22 | Drag and keyboard resize handle writing the size | Shipped | Drag handle at the embed's bottom right; double-click resets |
| VIEWB-23 | Each embed edit is one undo step | Left out | Native in Roam: block undo |
| VIEWB-24 | Image-element config dialog: view (default, scene, current, named frame), padding, anchor | Shipped | Embeds: "Embed display options…" (view, frame, padding) |
| VIEWB-25 | "All copies or only this" prompt on that dialog | Shipped | Embeds: "Embed display options…" asks "This one / All N copies" |
| VIEWB-26 | Frame thumbnail property, set and clear | Shipped | Drawing options: "Use frame as thumbnail", "Clear drawing thumbnail"; stored as `Drawing thumbnail::` |
| VIEWB-27 | Thumbnail rename policy (unset, always, ask, never) | Shipped | Setting "Renaming a thumbnail frame" (always, ask, never); nothing is written on open or read |
| VIEWB-28 | Frame navigator fuzzy modal | Shipped | Frames: "Go to frame…" ranks frames by fuzzy match (0.52.0: typing "flwc" finds "Flowchart") |
| VIEWB-29 | Paste Excalidraw clipboard into editor as link or text | Shipped | Text paste ships (one bullet per line); 0.59.0 adds "Copy selection as Roam link" (`((region))`) and `paste-canvas-as` (`text`/`link`) pasting Excalidraw clipboard shapes directly as a region `((uid))` link in Roam blocks |
| VIEWB-30 | `[[` suggester: file, alias, new-page modes | Had | `link-suggest.js` page search with create row |
| VIEWB-31 | Heading and block modes, auto block id | Had | block search; Roam uids need no id |
| VIEWB-32 | Frame, clippedframe and tag modes | Shipped | tag (`#`) mode; in the `((` list Right arrow (Alt+Right) drills into a drawing's "Frames and regions" and inserts the region ref |
| VIEWB-33 | Recent-first, alias kept, `[` wraps selection, Enter/Tab/click | Shipped | recent items; `[` and `((` wrap the selected text |
| VIEWB-34 | Ontology completion (K-Plex) | Left out | Not applicable: another Obsidian plugin |
| VIEWB-35 | Prompt library: input, suggester, multi-option with remember toggle | Shipped | 0.59.0: prompts support `rememberKey` ("Remember my choice"), `remembered-choices`, "Ask again" toast action, and "Reset remembered choices" |
| VIEWB-36 | LaTeX prompt and render | Shipped | "LaTeX formula…" asks for TeX and shows a preview (needs Plexus Extras) |
| VIEWB-37 | Text link syntaxes: page alias, url alias, transclusion with wrap, tag | Shipped | 0.59.0: page, block alias, `[label](url)`, and `#tag`/`#[[tag]]` text links open and copy with aliases; `wrapTokenAware` wraps embed text without splitting links or tags |
| VIEWB-38 | First link becomes element link; several links get a chooser | Had | link chooser on Cmd-click |
| VIEWB-39 | Link prefix icons and bracket display | Shipped | Link marks show the link kind; setting "Link brackets in canvas text" set to hide drops `[[ ]]` on the live canvas, in PNG and SVG exports and in Roam's thumbnail; editing a text shows the words as written |
| VIEWB-40 | Text parse options: checkbox, quote removal, char limit, comment strip | Shipped | Settings "Wrap embedded text at (characters)", "Page embed length (characters)", "Remove leading > from embedded text"; 0.52.0: "Show TODO and DONE as checkboxes" adds the checkbox; 0.57.0: "Hide comments in embedded text" drops `%%…%%`, `<!-- … -->` and `{{comment}}` |
| VIEWB-41 | Raw, parsed, locked text mode | Left out | Not applicable: Roam block text is the source and labels follow it |
| VIEWB-42 | Markdown-as-image core | Had | note card, live block embeds |
| VIEWB-43 | Per-element markdown style: font, color, border, CSS, width, padding | Shipped | Markdown image panel: Roam's editor for the block, font, colour, border, CSS, width, padding, corners; "Set as default" |
| VIEWB-44 | Side-panel markdown editor | Had | embeds edit mode, one live block editor per anchor |
| VIEWB-45 | Convert markdown image to or from embeddable | Shipped | same commands |
| VIEWB-46 | Extract markdown image to a note | Shipped | 0.59.0: Cards "Card to its own page…" handles both `Notes` children and blocks outside `Notes` via Copy/Move prompt |
| VIEWB-47 | Crop and mask image (mask shapes, alpha result) | Shipped | Images: "Crop image to shape…" |
| VIEWB-48 | Crop and mask a PDF page | Left out | Needs a PDF renderer |
| VIEWB-49 | Crop/annotate file naming settings | Left out | Not applicable: files |
| VIEWB-50 | Raster and SVG load, SVG color map | Shipped | Colours tab of the side panel remaps strokes, fills, text and the colours inside SVG pictures |
| VIEWB-51 | Nested drawings as images | Had | region refs across drawings |
| VIEWB-52 | Notes rendered as images | Had | block embeds |
| VIEWB-53 | PDF page as image with `rect=` crop and rotation, cache | Left out | Needs a PDF renderer |
| VIEWB-54 | External http/ftp/file image links | Partial | 0.52.0: cold pictures draw web-address images; 0.57.0–0.59.0: `ftp://` and `file://` placeholders show protocol+filename, support Alt-click / "Attach local file…" file-picker replacement (one undo step), and web addresses render rich zero-network local URL cards; browsers still disallow loading `file://`/`ftp://` directly from an HTTPS page |
| VIEWB-55 | Recursion guard for self-embedding | Shipped | A nested drawing that would repeat an ancestor shows an "Already shown above" card; depth stops at 5 levels |
| VIEWB-56 | Dark/light variants and invert-in-dark flag per image | Shipped | Images: "Invert in dark mode" keeps a base and an inverted file per image |
| VIEWB-57 | Per-drawing export settings (transparent, dark, padding, PNG scale, embed scene) | Shipped | Drawing options: "Drawing options…"; Drawing: "Export drawing…" starts from them and can remember its choices |
| VIEWB-58 | onload-script frontmatter | Left out | Not applicable: dynamic scripts are barred by Plexus rules |
| VIEWB-59 | Plugin mode, default mode, link-button opacity keys | Left out | Not applicable: file-level view options |
| VIEWB-60 | Auto-export files and moving them on rename or delete | Left out | Not applicable: no files; uids survive renames |
| VIEWB-61 | Theme observer | Had | `host/theme.js` |
| VIEWB-62 | Autosave on modal open or leaf change | Left out | Native in Roam: autosave |
| VIEWB-63 | External modify reload, dependency revalidation | Had | `region-sync.js` |
| VIEWB-64 | Open-as-Excalidraw default leaf patch | Left out | Not applicable in Roam |
| VIEWB-65 | Footer safe area on phone and tablet | Left out | Not applicable: Roam layout; mobile unverified |
| VIEWB-66 | Data-section fadeout in markdown view | Left out | Not applicable in Roam |
| VIEWB-67 | Frontmatter key help dialog | Left out | Not applicable in Roam |

## Script library (SCR)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| SCR-01 | Script runtime (load .md/.js scripts, `ea` API, user code) | Left out | Needs a script engine that runs arbitrary code; commands ship built in |
| SCR-02 | Script Store browser (search, 10 categories, All/Installed, featured badge, author) | Left out | Needs a script engine that runs arbitrary code |
| SCR-03 | Install / Update / Update all / Reinstall / Uninstall / Move to group | Left out | Needs a script engine that runs arbitrary code |
| SCR-04 | Update detection by mtime (`directory-info.json`) | Left out | Not applicable: Tied to downloading scripts |
| SCR-05 | Pin scripts to the Excalidraw toolbar (per-script icon, grouped by folder) | Shipped | Select and view: "Tools dock"; pin a command from the command list; setting "Show the tools dock" |
| SCR-06 | Each script is a command "(Script) name" with assignable hotkey | Shipped | "Keyboard shortcuts…": any command in All commands can get a key (setting `custom-keys`) |
| SCR-07 | Per-script settings in plugin settings (value, description, dropdown, hidden) | Had | Plexus settings panel and the "Settings…" dialog |
| SCR-08 | Prompt and picker utilities (`inputPrompt`, `suggester`) | Shipped | Shared form and picker prompts used by every command pack |
| SCR-09 | Startup script + hooks (unload, mode change, link hover/click, drop, paste, file open/create, canvas color) | Left out | Needs a script engine that runs arbitrary code |
| SCR-10 | Per-drawing `excalidraw-onload-script` | Left out | Needs a script engine that runs arbitrary code |
| SCR-11 | Autostart permission list ("Autostart scripts" command) | Left out | Not applicable: Only exists because scripts are user code |
| SCR-12 | Sidepanel tabs hosting a script's UI | Shipped | 0.59.0: Side panel (`RoamPlexus.panel`) supports dock/undock floating mode, header drag, corner resize, viewport clamping, and per-graph `localStorage` persistence with tab restore on next drawing open |
| SCR-13 | Selected-element action providers (extra action on selection, e.g. "Edit slideshow") | Shipped | Selection bar; providers register with `RoamPlexus.selectionActions.add`; setting "Show the selection bar" |
| SCR-14 | Icon Library command routes to native panel when stock script | Left out | Not applicable: Obsidian plugin internals |
| SCR-15 | `cmd://` command links | Left out | Not applicable: Obsidian command ids |
| SCR-16 | Compiled script cache | Left out | Not applicable: Engine internal |
| SCR-17 | Contributor/AI docs (`ScriptSupportPlan`, AITrainingData) | Left out | Not applicable: Developer docs |
| SCR-18 | Execution sources (manual, startup, view-autostart, sidepanel restore) and `registerCleanup` | Left out | Not applicable: Script lifecycle only |
| SCR-19 | Mindmap Builder: add child / sibling / previous sibling, add-and-follow variants | Shipped | Mind map pack (0.36.0): "Add mind map node above", "Add mind map child and follow", "Add mind map sibling and follow" |
| SCR-20 | Mindmap Builder: growth modes (Radial, Right, Left, Right-Left, Up, Down, Up-Down) | Shipped | Mind map layouts: Radial, Left, Up, Down, Up and down, Both sides; Right is the default |
| SCR-21 | Mindmap Builder: Layout Configuration modal (spacing, radial, directional, vertical, visual, manual) | Shipped | Mind map: "Mind map spacing…" |
| SCR-22 | Mindmap Builder: map presets (save, apply, delete) | Shipped | Mind map: "Save mind map look…", "Apply mind map look…", "Remove mind map look…" |
| SCR-23 | Mindmap Builder | Shipped | Mind map: "Mind map node colours…" |
| SCR-24 | Mindmap Builder: multicolor branches and custom palette | Shipped | Mind map: "Mind map palette colours…", "Shuffle branch colours" |
| SCR-25 | Mindmap Builder: subtree boundaries (Alt+Shift+B) | Shipped | Mind map: "Mind map subtree outline" and (0.59.0) "Mind map boundary style…" (colour, stroke, fill, opacity, optional label) for both Alt+B and Alt+Shift+B boundaries |
| SCR-26 | Mindmap Builder: submaps (additional roots, Alt+J) | Shipped | Command list: "Submap from link" |
| SCR-27 | Mindmap Builder: cross-links between nodes + ontology arrow label | Shipped | "Link two mind map nodes…" (Alt-drag) draws a curved dashed cross-link with an editable label; block-ref dashed lines (cap 12) remain |
| SCR-28 | Mindmap Builder: box/unbox node, group/ungroup branch | Shipped | Mind map: "Box or unbox mind map node", "Group or ungroup mind map branch"; no default key, and a user key can be set in "Keyboard shortcuts…" (Mind map scope) |
| SCR-29 | Mindmap Builder: task checkbox, calendar/priority dialog | Shipped | Checkbox (Alt+Enter); "Task date and priority…" (Alt+D) with a date chip and priority dot |
| SCR-30 | Mindmap Builder: Mermaid mindmap paste and copy | Shipped | Generate: "Mermaid diagram…" reads a mindmap; "Copy as Mermaid mindmap" |
| SCR-31 | Mindmap Builder: import outline from headings of a linked file | Had | Outline is the source of truth (MM-*); Paste outline as child blocks |
| SCR-32 | Mindmap Builder: copy / cut / paste subtree (Alt+C/X/V) | Shipped | "Copy mind map branch" (Alt+C), "Cut mind map branch" (Alt+X) and "Paste mind map branch" (Alt+V) with a node selected; outline text for Roam, JSON for another map |
| SCR-33 | Mindmap Builder: keyboard navigation (Alt+arrows, +zoom, +focus) | Shipped | Alt+arrows select, Ctrl/Cmd+Alt+arrows select and centre, Shift+Tab parent, Alt+Z zoom cycle; every one can be changed in "Keyboard shortcuts…" |
| SCR-34 | Mindmap Builder: fold (Alt+1/2/3), fold badge | Shipped | Mind map: "Mind map: fold to level 1/2/3", "Mind map: unfold all", and (0.59.0) "Mind map: fold to a level…", `mind-map-fold-keeps-nested` setting, and folded process-flow loop arrow re-anchoring |
| SCR-35 | Mindmap Builder: pin/unpin node | Had | Cmd/Ctrl-drag pin |
| SCR-36 | Mindmap Builder: reorder and promote/demote (Mod+arrows) | Had | Alt+Shift+Up/Down reorder, drag reparent |
| SCR-37 | Mindmap Builder: auto-layout toggle (manual mode), rearrange (Alt+R) | Shipped | "Mind map: toggle auto layout" per map; "Rearrange mind map" (Alt+R); pins still place single nodes |
| SCR-38 | Mindmap Builder: cycle zoom (Alt+Z), focus node (Alt+F), preferred zoom level | Shipped | Mind map: "Mind map: cycle zoom" |
| SCR-39 | Mindmap Builder: docked/floating input box, hide-and-dock | Shipped | "Mind map input" (Alt+I) docks an input at the bottom of the canvas; "Mind map input near node" floats it |
| SCR-40 | Mindmap Builder: hotkey scopes and customization | Shipped | "Keyboard shortcuts…": keys grouped as Anywhere in Roam, Open drawing and Mind map, with Change, Turn off, Reset, Reset all and conflict warnings |
| SCR-41 | Mindmap Builder: embed vs link toggle (Alt+E), LaTeX and local-image nodes | Shipped | Embed page/block exists with Alt+E; 0.51.0: LaTeX nodes in a mind map draw as formulas; 0.57.0: a block that is only an image draws as the picture |
| SCR-42 | Mindmap Builder: undo/redo | Left out | Native in Roam: Excalidraw history |
| SCR-43 | Mindmap Builder: `MindMapBuilderAPI` | Shipped | 0.59.0: `RoamPlexus.mindmap` (API v11) exposes `inspect`, `addChild`, `addSibling`, `toggleFold`, `setLayout`, `relayout`, `config`, `toMarkdown` and `fromMarkdown` |
| SCR-44 | Mindmap connector (right/down stub lines) | Shipped | Mind map: "Connect as tree: right", "Connect as tree: down" |
| SCR-45 | Mindmap format (pandoralink, left-to-right curved) | Had | Right layout with curved connectors |
| SCR-46 | Slideshow: frame deck, sorter, include/exclude, reorder | Shipped | Present: "Slide sorter…", "Present…"; skipped slides are left out of both presenters |
| SCR-47 | Slideshow: line/arrow path presentations (named, multiple) | Shipped | Present: "Slide order from path", "Show slide path"; the Slides panel keeps several named decks on one canvas |
| SCR-48 | Slideshow: build effects (Appear, Fade, Slide in, Zoom in; timing; triggers) | Shipped | Present: "Step order…" (appear, fade, slide in, zoom in, 120 to 480 ms; start On click, With previous or After previous with a 0 to 10 s delay; auto-advance a slide after N seconds) |
| SCR-49 | Slideshow: presenter notes (N) | Had | Notes pane |
| SCR-50 | Slideshow: presenter view in popout window with next-state preview | Left out | Popup windows are blocked in the browser |
| SCR-51 | Slideshow: PDF print and handouts (notes layouts, page ranges, themes) | Shipped | Print: "Print handouts…", "Print or save as PDF…" (notes layouts, page ranges, themes) |
| SCR-52 | Slideshow: export frame slides to Markdown | Shipped | Drawing: "Drawing to outline…" writes each slide's notes under its slide heading |
| SCR-53 | Slideshow: launch modes (Start/Resume/Current, Fullscreen/Windowed, Slides only/With notes) and modifier-key launches | Shipped | Present: "Present…" (start, window, notes; resumes where you left off) |
| SCR-54 | Slideshow: presentation keys (E, F, Home, End, Space, Backspace, Escape) | Shipped | Presenter keys now include E (edit) and F (full screen) |
| SCR-55 | Slideshow: settings (transition timing, edit zoom, fade level, print/presentation dimensions, max zoom) | Shipped | Present: "Presenting options…" (transition, time, dim, max zoom, "Masks: reveal on click", and in 0.59.0 **Edit zoom** and **Fade level**) |
| SCR-56 | Slideshow: slide picker "Title (current/total)" | Had | Frame list |
| SCR-57 | Slideshow: auto-advance and slide timers | Shipped | Present: "Present with timer…"; holding Space pauses the timer and a ring shows the time left |
| SCR-58 | Image Occlusion: reveal-on-click masks over image | Had | REF-16 |
| SCR-59 | Image Occlusion: card generation (Hide One/Hide All Guess One, masked exports, templated card files, delete cards) | Shipped | Study: "Add mask", "Mask from selection", "Show or hide masks", "Make flashcards from masks…" (Hide one / Hide all, Better Tasks review cards, and in 0.59.0 customizable `occlusion-card-template` with `{{question}}`/`{{answer}}`/`{{label}}`/`{{tag}}`), "Review due flashcards…", "Remove flashcards…" |
| SCR-60 | Printable Layout Wizard | Shipped | Print: "Printable layout…" opens a page builder strip (add page right or below, rotate, remove, number by frame name or 1..n, print empty pages); "Cover with pages…" is the old grid |
| SCR-61 | Deconstruct selection into new drawing | Shipped | Cards: "Selection to new drawing…" with "Replace with nested drawing" writes the child at once and leaves a live nested card in one undo step; "Place staged selection" stays for the off case |
| SCR-62 | Auto Layout (ELK) | Shipped | 0.59.0: Arrange "Auto layout…" supports algorithm choice, node/layer gaps, routing (`keep`/`straight`/`elbow`/`curved`/`none`), alignment (`start`/`center`/`end`), and compact packing via Plexus's zero-dep layout engine |
| SCR-63 | Boolean Operations (union, intersect, difference, xor) | Shipped | Shapes: "Combine…" (union, intersect, subtract, exclude overlap); 0.59.0 adaptively samples rounded rectangles, diamonds, ellipses and curved closed lines to `< 0.5 px` error |
| SCR-64 | Palette Loader | Left out | Custom picker palette exists only in the fork |
| SCR-65 | Color Scheme Manager | Shipped | Style: "Colour scheme…", "Save colours as scheme…", "Remove colour scheme…", "Next accent"; eight built-ins; the Colours tab remaps colours |
| SCR-66 | Shade Master | Shipped | Style: "Adjust colours…" (hue, saturation, lightness, opacity) |
| SCR-67 | Text Aura | Shipped | Text: "Text outline…" |
| SCR-68 | Text Arch | Shipped | Text: "Text on arc…" |
| SCR-69 | Text to Path | Shipped | Text: "Text along line" |
| SCR-70 | Scribble Helper | Shipped | Sketch: "Tidy handwriting" and (0.59.0) pen/touch double-tap quick text editing + "Quick edit text…" |
| SCR-71 | ExcaliAI | Left out | AI features need provider keys; not in core |
| SCR-72 | OCR | Left out | OCR needs an external service |
| SCR-73 | Full-Year Calendar Generator | Shipped | Generate: "Year calendar…" |
| SCR-74 | Linear Calendar Generator | Shipped | Generate: "Linear calendar…" |
| SCR-75 | Excalidraw Writing Machine | Shipped | 0.59.0: "Drawing to outline…" supports Roam/Markdown heading levels, templates (`{{title}}`/`{{text}}`/`{{edge}}`/`{{ref}}`/`{{depth}}`), inline/nested arrow labels, cycle-safe spatial fork order, visual front `((uid))` embeds, and an options dialog |
| SCR-76 | TheBrain-navigation (Archive) | Had | Roam Compass, sibling extension |
| SCR-77 | Golden Ratio | Shipped | Generate: "Golden ratio…" |
| SCR-78 | Repeat Elements | Shipped | Generate: "Repeat selection…" |
| SCR-79 | Repeat Texts | Shipped | Text: "Repeat text…" |
| SCR-80 | Split Ellipse | Shipped | Lines: "Split ellipse…" |
| SCR-81 | To Line (closed polygon from shape) | Shipped | Lines: "Shape to line" |
| SCR-82 | Concatenate lines | Shipped | Lines: "Join lines" |
| SCR-83 | Uniform size | Shipped | Arrange: "Same size…" |
| SCR-84 | Fixed spacing (horizontal) | Shipped | Arrange: "Space evenly…" (row, edge gap) |
| SCR-85 | Fixed vertical distance | Shipped | Arrange: "Space evenly…" (column, edge gap) |
| SCR-86 | Fixed horizontal distance between centers | Shipped | Arrange: "Space evenly…" (row, centre distance) |
| SCR-87 | Fixed vertical distance between centers | Shipped | Arrange: "Space evenly…" (column, centre distance) |
| SCR-88 | Fixed inner distance | Shipped | Arrange: "Set inner gap…" |
| SCR-89 | Expand rectangles vertically | Shipped | Arrange: "Stretch to match…" (height) |
| SCR-90 | Expand rectangles horizontally | Shipped | Arrange: "Stretch to match…" (width) |
| SCR-91 | Expand rectangles (vertical, keep text centered) | Shipped | Arrange: "Stretch to match…" (height, keep text centred) |
| SCR-92 | Expand rectangles (horizontal, keep text centered) | Shipped | Arrange: "Stretch to match…" (width, keep text centred) |
| SCR-93 | Add Connector Point | Shipped | Arrows: "Add connection point" |
| SCR-94 | Connect elements | Shipped | Arrows: "Connect shapes", "Connect shapes…" |
| SCR-95 | Elbow connectors (convert multi-point lines) | Shipped | Arrows: "Make arrows elbow" |
| SCR-96 | Normalize Selected Arrows | Shipped | Arrows: "Tidy arrow ends", "Make arrows straight" |
| SCR-97 | Reverse arrows | Shipped | Arrows: "Reverse arrows" |
| SCR-98 | Add Next Step in Process | Shipped | Arrows: "Add next step…" |
| SCR-99 | Organic Line (thick-to-thin, thin-thick-thin) | Shipped | Lines: "Taper stroke…" (thick to thin, thin-thick-thin) |
| SCR-100 | Organic Line Legacy | Shipped | Lines: "Taper stroke…" |
| SCR-101 | Alternative Pens (Archive; pen JSON presets) | Left out | Needs the fork's pen renderer |
| SCR-102 | Custom Zoom | Shipped | Select and view: "Zoom…", "Zoom to…" |
| SCR-103 | Zoom to Fit Selected Elements | Left out | Native in Roam: `zoomToFitSelection`; max zoom of the native action unverified |
| SCR-104 | Toggle Grid | Left out | Native in Roam: `gridMode` |
| SCR-105 | Set Grid (size, major frequency) | Shipped | Select and view: "Grid size…" (size and bold line step) |
| SCR-106 | Set Stroke Width of Selected Elements (free number) | Shipped | Style: "Stroke width…", "Hairline stroke", "Heavy stroke" |
| SCR-107 | Set Dimensions (x, y, width, height) | Shipped | Arrange: "Position and size…" |
| SCR-108 | Set Text Alignment | Left out | Native in Roam: Properties panel |
| SCR-109 | Set Font Family | Left out | Native in Roam: Properties panel |
| SCR-110 | Relative Font Size Cycle | Shipped | Text: "Font size up", "Font size down" |
| SCR-111 | Split text by lines | Shipped | Text: "Split text into lines" |
| SCR-112 | Convert selected text to sticky notes | Shipped | Text: "Text to sticky notes" |
| SCR-113 | Text to Sticky Notes (per line, matrix) | Shipped | Text: "Lines to sticky grid…" |
| SCR-114 | Box Selected Elements | Shipped | Arrange: "Box with padding…" |
| SCR-115 | Ellipse Selected Elements | Shipped | Arrange: "Ellipse around…" |
| SCR-116 | Box Each Selected Groups | Shipped | Arrange: "Box each group…" |
| SCR-117 | Grid Selected Images | Had | "Grid of images" |
| SCR-118 | Copy Selected Element Styles to Global | Shipped | Select and view: "Use style for new shapes" |
| SCR-119 | Select Elements of Type | Shipped | Select and view: "Select by type…" |
| SCR-120 | Select Similar Elements | Shipped | Select and view: "Select similar", "Select similar…" |
| SCR-121 | Darken background color | Shipped | Style: "Darken fill" |
| SCR-122 | Lighten background color | Shipped | Style: "Lighten fill" |
| SCR-123 | Modify background color opacity | Shipped | Style: "Fill opacity…" |
| SCR-124 | Invert colors | Shipped | Style: "Invert colours" |
| SCR-125 | Set Link Alias | Shipped | Text: "Link alias…" |
| SCR-126 | Convert freedraw to line | Shipped | Lines: "Freehand to line…" |
| SCR-127 | Change shape of selected elements (shape, fill, line type) | Shipped | Style: "Change shape…" |
| SCR-128 | Shadow clone fill for unclosed lines | Shipped | Lines: "Fill open line…" |
| SCR-129 | VoronoiDiagramGenerator | Shipped | Generate: "Voronoi cells" |
| SCR-130 | Palm Guard | Shipped | Sketch: "Palm guard: on/off" |
| SCR-131 | Comicbook Callout Editor | Shipped | 0.59.0: Shapes "Speech bubble…" opens a live-preview dialog with rounded, oval, cloud, shout, thought, starburst, whisper (dashed) and caption styles plus angle tail aiming |
| SCR-132 | Comic Strip Director | Left out | Content packs are external and commercial |
| SCR-133 | ExcaliMath (formula tab) | Shipped | "LaTeX formula…" (needs Plexus Extras) |
| SCR-134 | ExcaliMath (graph plotter tab) | Shipped | Generate: "Plot function…" |
| SCR-135 | Icon Library | Shipped | Browse: "Browse icons" |
| SCR-136 | LayerManager | Shipped | Select and view: "Layers" with group, ungroup, delete, order, lock and quick move per row and for the selection; "Name layer…", "Hide selection", "Show all hidden" |
| SCR-137 | Capture Note | Shipped | "Capture note…" (Visual or Outline, relation, daily line, "Undo last capture") |
| SCR-138 | Excalidraw Collaboration Frame | Left out | Roam's Excalidraw has no embeddable renderer |
| SCR-139 | Hardware Eraser Support / Auto Draw for Pen | Left out | Behaviour unconfirmed; nothing to port |
| SCR-140 | Reset LaTeX Size | Shipped | "Reset LaTeX size" command (0.51.0) |
| SCR-141 | Rename Image | Left out | Not applicable: Renames a vault file |
| SCR-142 | Create new markdown file and embed | Left out | Not applicable: Roam equivalent is "Turn into page" (shipped) |
| SCR-143 | PDF Page Text to Clipboard | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| SCR-144 | Convert text to link with folder and alias | Left out | Not applicable: Vault folders; Roam analog in SCR-125 |
| SCR-145 | Add Link to Existing File and Open | Left out | Not applicable: Vault files; link to a page exists via native hyperlink |
| SCR-146 | Add Link to New Page and Open | Left out | Not applicable: Same |
| SCR-147 | Folder Note Core | Left out | Not applicable: Obsidian folder notes |
| SCR-148 | Transfer TextElements to metadata | Left out | Not applicable: Markdown metadata section |
| SCR-149 | Toggle Fullscreen on Mobile | Left out | Not applicable: Obsidian mobile chrome; Roam has native full-screen editor |
| SCR-150 | Crop Vintage Mask | Left out | Not applicable: Obsidian mask files |
| SCR-151 | Duplicated copies `shade master.js` and `Mindmap Builder.js` | Left out | Not applicable: Older copies of SCR-66 and SCR-19 |

## API, CLI and companion plugin (API, CLI, EXT)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| API-01 | Style state: stroke, background, angle, fill, stroke width/style, roughness, opacity, roundness, font family/size, text align, vertical align, arrowheads | Shipped | Script API 10: `build({ style })` and per shape take all 15 style keys |
| API-02 | Numeric style setters (`setFillStyle`, `setStrokeStyle`, `setStrokeSharpness`, `setFontFamily`, `setTheme`) and `setStyle` | Shipped | Script API 10: `build().fill`, `strokeStyle`, `sharpness`, `font`, `fontSize`, `textAlign`, `opacity`, `roughness`, `strokeWidth`, `angle`; `style(patch)` |
| API-03 | Canvas state for generated drawings and exports (theme, background colour, grid size) | Shipped | Script API 11 (0.59.0): `build({ canvas })`; `exportSvg` and `exportPng` support theme, background, padding, and `exportWithGrid` (`gridSize`, `gridStep`, `gridColor`) |
| API-04 | `clear()` / `reset()` the staging workbench | Had | `build()` returns a fresh builder; sealed after `commit` |
| API-05 | Rectangle, diamond, ellipse | Had | `build().rect/ellipse/diamond` (0.31-0.33) |
| API-06 | Text with wrap width, fixed size, alignment, boxing (box, blob, ellipse, diamond) and box padding | Shipped | Script API 10: `builder.text` takes `wrapAt`, `width`, `height`, `textAlign`, `box` and `boxPadding` |
| API-07 | Blob: closed hand-wobbled freeform outline | Shipped | Canvas: "Blob"; script API `builder.blob` |
| API-08 | Sticky note with fitted label and size/format options | Shipped | Script API 10: `builder.sticky` |
| API-09 | Frame (name) and add elements to frame | Had | `build().frame(x,y,w,h,{name,children})` |
| API-10 | Line through points | Had | `build().line` |
| API-11 | Arrow through free points, with 8 arrowhead kinds and optional bound ends | Shipped | Script API 10: `arrowThrough` and `arrow(points, opts)` with 12 arrowhead kinds |
| API-12 | Connect two objects: chosen sides, break points, padding, arrowheads | Shipped | Script API 10: `builder.connect` |
| API-13 | Label on a line or arrow | Shipped | Script API 10: `line(..., { label })` and `builder.label` |
| API-14 | Group elements (`addToGroup`) | Shipped | Script API 10: `scene.group`, `scene.ungroup`, `builder.group` |
| API-15 | Image element from vault file, URL, data URL, PDF page/rect, with scale and 100% anchor, colour map | Shipped | Script API 10: `scene.addImage({ dataUrl, url, file, at, width, height })` |
| API-16 | Embeddable of a vault note | Shipped | Script API 10: `builder.embed` |
| API-17 | Website embeddable / iframe | Left out | Roam's Excalidraw has no embeddable renderer |
| API-18 | Mermaid text to native elements (`addMermaid`) | Shipped | Script API 10: `scene.addMermaid` (flowchart TD and LR) |
| API-19 | LaTeX element (`addLaTex`, `tex2dataURL`) | Shipped | `scene.addLatex(tex, options)` and `RoamPlexus.latex.toSvg(tex, options)`, through Plexus Extras |
| API-20 | Lucide icon as grouped editable shapes (`addLucideIcon`) | Shipped | Script API 10: `scene.addIcon(name, { at, size, color })`, `icons(query, { limit })` |
| API-21 | SVG string to editable native geometry and text (`importSVG`) | Shipped | Script API 10: `scene.importSvg` |
| API-22 | Back-of-card note on a drawing | Had | "New note card" (0.2x) and note cards on the canvas |
| API-23 | Copy view elements into staging, edit, put back (cursor reposition, save, new elements on top or bottom, restore) | Shipped | Script API 11 (0.59.0): `scene.add` supports `position` (`top`/`bottom`), `zIndex`, `repositionCursor`, and `scrollIntoView`; `scene.update` supports `repositionCursor` and `scrollIntoView` |
| API-24 | Merge keys into element `customData`, keeping existing keys | Had | `scene.update` merges `customData`, plexus sub-object too |
| API-25 | Clone elements (or clipboard JSON) with remapped ids, bindings, groups, containers | Shipped | Script API 10: `cloneElements` |
| API-26 | Bound text lookup (`getBoundTextElement`) and new-id generator | Shipped | Script API 10: `boundText`, `newId` |
| API-27 | Text sizing: `measureText`, `wrapText`, `refreshTextElementSize` | Shipped | Script API 10: `measureText`, `wrapText`, `refreshTextSize`, `scene.refreshText` |
| API-28 | Delete elements | Had | `scene.remove` behind the shrink guard |
| API-29 | Move element to z-index | Shipped | Script API 10: `scene.moveToIndex`, `bringToFront`, `sendToBack`, `forward`, `backward` |
| API-30 | Line to freedraw, freedraw to line, concatenate open lines | Shipped | Lines: "Freehand to line…", "Line to freehand", "Join lines" |
| API-31 | Original image size and reset aspect ratio | Shipped | Script API 10: `imageOriginalSize`, `resetImageRatio` |
| API-32 | SVG image colour maps (read, derive, apply per image) | Left out | Needs a custom image renderer step |
| API-33 | Geometry helpers: bounding box, maximum groups, largest element, line/element intersection, common group, same-group, elements in frame | Shipped | Script API 11 (0.59.0): `geometry.*` including `commonEdge(a, b, opts)`, `scene.bounds`, `largest`, `maxGroups`, `commonGroup`, `sameGroup` |
| API-34 | Elements in or intersecting an area (margin, marker frames, bound elements) | Shipped | Script API 10: `scene.inArea`, `scene.intersectLine`, `scene.inFrame` |
| API-35 | Target view and raw Excalidraw API handle | Had | `whenOpen(uid)` and `scene(uid)`; raw handle deliberately withheld |
| API-36 | Read view elements and selected elements (with or without frame children) | Shipped | Script API 10: `scene.selected`, `scene.inView` |
| API-37 | Select elements by element or id | Had | `scene.select` |
| API-38 | Zoom to elements (select flag, margin) and zoom to fit | Shipped | Script API 10: `zoomTo(ids, { margin, select })`, `zoomToFit` |
| API-39 | Raw scene update (elements, appState, files) | Had | Guarded `scene.add`, `update` and `remove` |
| API-40 | Full screen, view mode toggle, zen | Left out | Native in Roam: canvas menu (`phase6-contract.md:59`) |
| API-41 | Pointer position and viewport centre in scene coordinates | Shipped | Script API 10: `scene.pointer()`, `scene.center()` |
| API-42 | Clear view dirty marker | Left out | Not applicable: Obsidian file save model; Roam autosaves |
| API-43 | Create a drawing: name, folder, template, frontmatter, plaintext, open in new pane | Shipped | Script API 10: `create({ where, uid, name, template, elements })` |
| API-44 | Vault path and folder helpers (`checkAndCreateFolder`, `getNewUniqueFilepath`, `getDrawingFilePath`, `splitFolderAndFilename`, attachment path, `isExcalidrawFile`, mask check) | Left out | Not applicable: vault files; Roam has pages and uids |
| API-45 | List template files | Shipped | Script API 10: `templates()` |
| API-46 | List embedded images and their file for an element or file id | Shipped | Script API 10: `scene.images(target?)` |
| API-47 | Read a closed drawing's elements (`getSceneFromFile`) | Shipped | Script API 10: `readDrawing(uid)` |
| API-48 | Put elements on the clipboard (`toClipboard`) | Shipped | Script API 11 (0.59.0): `scene.toClipboard(ids?, { write })` packages elements with bound text, frame children and image files |
| API-49 | Pane, leaf and new-file prompt helpers (`getLeaf`, `newFilePrompt`, `openFileInNewOrAdjacentLeaf`, `toggleViewMode`) | Left out | Not applicable: Obsidian workspace |
| API-50 | Parse drawing text with transclusion and link prefixes (`parseText`) | Left out | Not applicable: Obsidian text pipeline; EMB-7 covers block-ref text |
| API-51 | Compression, data-URL and code-block utilities | Left out | Not applicable: LZ format and Obsidian markdown |
| API-52 | SVG of workbench, template or view | Partial | `scene.exportSvg(ids)` while open; 0.59.0 pure zero-dep `scene-svg.js` renders closed drawings and vector regions (`area`, `group`, `frame`, `cframe`, `rect`, `poly`) as real vector SVG (`vector: true, raster: false`); closed drawings containing embedded images without decrypted `files` fall back automatically to raster-wrapped SVG (`raster: true`) |
| API-53 | PNG and base64 PNG (`createPNG`, `createPNGBase64`, `createViewPNG` with scale) | Shipped | Script API `scene.exportPng(ids, opts)` with scale, theme, background and padding |
| API-54 | Export a scene rectangle (`exportArea`: margin, marker frames, bound elements) | Shipped | Script API: `exportSvg` and `exportPng` take `rect` and `margin`; they export what touches the rectangle and crop the picture to it, clipping shapes that cross the edge |
| API-55 | Render a Markdown drawing embed (wiki or image link, frame/region refs, size, SVG/PNG, asset resolver) | Shipped | 0.53.0: `RoamPlexus.renderRef(ref, opts)` renders a region block, a drawing block, `{ drawing, frame }` or `{ drawing, ids }` to SVG or PNG (scale, padding, theme); agent tool `px_render_ref` |
| API-56 | PDF from SVGs (`createPDF`, `getPagePDFDimensions`: scale, margin, alignment, background) | Shipped | Script API 11 (0.59.0): zero-dep `pdf-writer.js` exposes `RoamPlexus.createPDF` and `getPagePDFDimensions` (SVG + JPEG/PNG/RGB pages, scale, margin, alignment, background) alongside Print dialogs |
| API-57 | Export settings and embedded-files loader objects | Left out | Not applicable: Obsidian loader types |
| API-58 | Colour conversions: hex, rgb, hsl, colour name | Shipped | Script API 10: `color.*`: parse, hex, rgb, hsl, names |
| API-59 | ColorMaster object (`getCM`): lighten, darken, mix, alpha, contrast | Shipped | Script API 10: `color.cm()`: lighten, darken, mix, alpha, contrast |
| API-60 | Colour palettes for canvas, element fill, stroke (`getViewColorPalette`) and anchored colour picker (`showColorPicker`) | Shipped | Script API 10: `color.palette` |
| API-61 | Hook: scene changed, with app-state key filter and element tracking | Shipped | Script API 10: `on("scene", fn, { keys, track })` |
| API-62 | Hook: view closed | Had | `editor-close` |
| API-63 | Hook: file opened, runs before the onload script | Had | `editor-open` |
| API-64 | Hook: file created | Shipped | Script API 10: `on("create", fn)` |
| API-65 | Hook: view mode changed | Shipped | Script API 10: `on("viewmode", fn)` |
| API-66 | Hook: link hover, can veto native hover | Shipped | Script API 10: `on("linkhover", fn)`; the hover preview asks the hook first and honours a veto |
| API-67 | Hook: link click, can veto native navigation | Had | cancelable `link-click` |
| API-68 | Hook: drop, can take over | Shipped | Script API 10: `on("drop", fn)` can veto Plexus's drop handling |
| API-69 | Hook: paste, can take over | Shipped | Script API 10: `on("paste", fn)` can veto Plexus's paste handling |
| API-70 | Hook: canvas colour changed | Shipped | Script API 10: `on("canvascolor", fn)` |
| API-71 | Hook: image file path on paste | Left out | Not applicable: vault attachment naming |
| API-72 | Hook: export file path (export, move, delete) | Left out | Not applicable: vault export files |
| API-73 | Hook: override autoexport config on save | Left out | Not applicable: file autoexport; EXP-9 keep-image has no hook |
| API-74 | Hook: rewrite internal links in exported SVG | Left out | Not applicable: Obsidian link form |
| API-75 | Per-view hook server registration | Left out | Not applicable: one editor at a time in Roam |
| API-76 | Cleanup registry (`registerCleanup`), `destroy` | Had | listener closers; `onDispose` |
| API-77 | Sidepanel tabs for scripts (create, title, content, persist, toggle, restore skip, leaf access) | Shipped | Script API 11 (0.59.0): `RoamPlexus.panel` adds `setFloating`, `isFloating`, `activeTab`, `tabs`, `restoreState`, and `registerTab({ icon, order, persist, onRestore })` |
| API-78 | Element action provider: buttons over the selected element | Left out | No mini toolbar host in Roam |
| API-79 | Prompt and suggester dialogs for scripts | Left out | Needs a script engine that runs arbitrary code |
| API-80 | Inline link/tag suggester on an input | Shipped | Script API 11 (0.59.0): `RoamPlexus.attachSuggester(input, opts)` returns `{ detach }` and cleans up on unload |
| API-81 | Floating modal, Obsidian module, device type, plugin handle, CodeMirror helpers | Left out | Not applicable: Obsidian platform |
| API-82 | Script folder, one command per script, hotkeys, `.md` or `.js` | Left out | Needs a script engine that runs arbitrary code |
| API-83 | Script store: download, update, `Downloaded` folder | Left out | Needs a script engine that runs arbitrary code |
| API-84 | Startup script | Left out | Needs a script engine that runs arbitrary code |
| API-85 | Per-drawing onload script (frontmatter) | Left out | Needs a script engine that runs arbitrary code |
| API-86 | Autostart registration with allow, deny, ask later, failure flag | Left out | Needs a script engine that runs arbitrary code |
| API-87 | Script settings API and settings UI (value, description, valueset, hidden, height) | Left out | Needs a script engine that runs arbitrary code |
| API-88 | Execution source, active script, script file | Left out | Needs a script engine that runs arbitrary code |
| API-89 | Pinned scripts in toolbar, script icons | Left out | Needs a script engine that runs arbitrary code |
| API-90 | Script authoring workspace (template repo, build to `.md`, store publish) | Left out | Needs a script engine that runs arbitrary code |
| API-91 | AI request API (text, image analysis, image generate/transform/mask edit, chat session, usage) | Left out | AI features need provider keys; not in core |
| API-92 | Self-describing API: `help(target)`, `spec()`, `listMethods()`, per-method `validate(args)`, error codes | Shipped | Script API 10: `listMethods()`, `spec().described`, `validate("call", { method, args })` |
| API-93 | Event listener registration | Had | `addEventListener/removeEventListener`, 7 events |
| API-94 | Minimum version check | Had | `apiVersion`, `validate("apiVersion")` |
| API-95 | MindMap Builder scripting API (introspection, nodes, markdown import/export, config, role-based ids) | Shipped | Script API 11 (0.59.0): `RoamPlexus.mindmap` exposes `inspect`, `addChild`, `addSibling`, `toggleFold`, `setLayout`, `relayout`, `config`, `toMarkdown` and `fromMarkdown` |
| API-96 | Per-drawing frontmatter keys | Left out | Not applicable: belongs to settings slice; no frontmatter in Roam |
| API-97 | Startup timing, URL audit, release notes helpers | Left out | Not applicable: "Copy diagnostics" (DATA-4) covers the useful part |
| CLI-01 | `help`: list commands and workflow | Shipped | Agent tool `px_guide` topic `workflow` |
| CLI-02 | `status`: readiness, version, capabilities, optional components | Shipped | Agent tool `px_status` |
| CLI-03 | `schema action=`: JSON schema, side effects and runnable example per command | Shipped | Every agent tool carries an example, parameter examples and side effects |
| CLI-04 | `api surface=ea or lib`: search API docs and the supported Excalidraw lib subset | Shipped | Agent tool `px_guide` |
| CLI-05 | `skill`: portable instructions; "Show CLI and agent instructions" command | Shipped | Agent: "Agent instructions"; Tool Hub guide |
| CLI-06 | `list`: drawing paths by folder, paged | Shipped | px_list_drawings |
| CLI-07 | `read`: summary, elements (50 per page, max 200), ids filter, selected only, pinned revision | Shipped | Agent tool `px_read_scene` with `limit`, `cursor`, `ids`, `selectedOnly` and `revision` |
| CLI-08 | `read detail=images`: image inventory, MIME, load state, sizes, labels, tags | Shipped | Agent tool `px_read_scene` with `detail: "images"` |
| CLI-09 | `open`: explicit view, returns view id | Shipped | Agent tool `px_open_drawing` |
| CLI-10 | `create`: exact new path, template, skeleton batch, icons, id map | Shipped | Agent tool `px_create_drawing` |
| CLI-11 | Skeleton types: rectangle, ellipse, diamond, text, arrow, line, frame, stickynote; labels, bindings, children, polygon, point limits | Shipped | Agent tool `px_apply` op `sticky` |
| CLI-12 | `apply` add: append a skeleton batch | Shipped | px_apply op add |
| CLI-13 | `apply` update: x, y, size, angle, colours, fill, stroke, roughness, opacity, locked, link, text and font fields | Shipped | px_apply op update |
| CLI-14 | `apply` delete: tombstones, binding cleanup, frame children delete or detach | Shipped | px_apply op delete; bindings dropped, no detach mode |
| CLI-15 | `apply` connect: arrow between two existing elements by side | Shipped | Agent tool `px_apply` op `connect` with sides |
| CLI-16 | `apply` group and ungroup | Shipped | Agent tool `px_apply` ops `group` and `ungroup` |
| CLI-17 | `apply` image: place an image or another drawing, scale and anchor | Shipped | Agent tool `px_apply` op `image` |
| CLI-18 | `apply` imageMetadata: label and tags on an image | Shipped | Agent tool `px_apply` op `imageMeta` |
| CLI-19 | `apply` latex | Left out | No agent tool calls Plexus Extras yet |
| CLI-20 | `icons` discovery and `apply` lucide with group map | Shipped | Agent tools `px_find_icons` and `px_apply` op `icon` |
| CLI-21 | `export` SVG or PNG to a path: theme, padding 0-200, scale, area, selection, live or disk | Shipped | Agent tool `px_export_image` with theme, padding, area and selection |
| CLI-22 | Export `imagePolicy`: per-image original, thumbnail or placeholder, rules, labels, size and byte budgets, receipt | Shipped | 0.59.0: `px_export_image` supports `images: "thumbnail"` and `imagePolicy { mode, maxThumbPx, maxBytes, rules }` returning `imageReceipt` |
| CLI-23 | `selection`: handoff packet of selected ids and bound labels, bounds, revision; "Copy selected elements for agent" | Shipped | px_get_selection; Agent: "Copy selection for agent" |
| CLI-24 | `script`: run a trusted local script once with JSON input | Left out | Needs a script engine that runs arbitrary code; px_apply replaces it |
| CLI-25 | `result`: look up a receipt by request id | Shipped | Agent tool `px_result` |
| CLI-26 | Response envelope: apiVersion, session, status, ok, mutation, persistence, warnings, target, revision, error with code and recovery | Shipped | Every agent tool replies in one envelope (apiVersion, session, ok, status, target, revision, mutation, persistence, warnings) |
| CLI-27 | Revision model: opaque scene revision, `expectedRevision` on writes, `STALE_REVISION`, paging pinned to a revision | Shipped | px_apply expectedRevision; stale returns the current revision and writes nothing |
| CLI-28 | Request ids and idempotent replay | Shipped | px_apply requestId replays the first receipt; different ops under one id are refused |
| CLI-29 | Per-target lock: `BUSY`, retry rule when refused before execution | Shipped | Agent tool `px_apply` replies `BUSY` while another write holds the drawing |
| CLI-30 | Persistence receipt: `saved`, `unsaved`, `unknown`; mutation `applied`, `not-applied`, `unknown` | Shipped | Agent tool `px_apply` receipt carries `saved`, `unsaved` or `unknown` |
| CLI-31 | Stage whole edit, recheck identity and scene, publish once, one undo step | Shipped | px_apply is one guarded write and one undo step |
| CLI-32 | Limits: 2 MiB input | Shipped | Agent tools refuse arguments over 2 MiB with `TOO_LARGE` |
| CLI-33 | Path and target safety | Shipped | Agent tools `px_apply` and `px_run_command` need a `uid` |
| CLI-34 | Stable error codes with recovery text and no payload leak | Shipped | 0.59.0: agent failures return the 14 stable codes with `category`, `retryable`, `aliases` and recovery lines, and `px_status` exposes `errorCatalog` |
| CLI-35 | Safety net before bulk writes | Had | write guard, "before Build" snapshot, ring restore (0.2x) |
| CLI-36 | In-process `ea.executeCLI(request)` | Shipped | Script API `execute({ tool, args })` |
| CLI-37 | Native transport: `obsidian vault=... plugin:command`, input file or inline json | Left out | Not applicable: Roam MCP `call_extension_tool` is the transport |
| CLI-38 | Agent skill rules | Shipped | Agent tool `px_guide` topic `rules` |
| CLI-39 | `doctor`: read-only readiness report | Shipped | Agent tool `px_status` |
| CLI-40 | Client helpers: unique ids, paged read-all with restart on changed revision, receipt recovery, private state dir | Left out | Not applicable: agent keeps its own state; Plexus forbids a shadow database |
| CLI-41 | Layout helpers | Shipped | Agent tool `px_check_layout` |
| CLI-42 | Scene validator: missing ids, out of canvas, text overflow, unexpected overlap, unmeasured bounds | Shipped | Agent tool `px_check_layout` |
| CLI-43 | Library inspection: caps, hash, per-item bounds, groups, bindings, text, assets, unresolved assets, provenance | Shipped | Agent tool `px_inspect_library` |
| CLI-44 | Examples: first drawing, badge, layers, lucide, inspect library | Shipped | Agent tools `px_guide` examples and `px_apply` with `dryRun: true` |
| CLI-45 | Authoring guidance: continuous contours, filled polygons, drawing images, custom free-draw strokes | Shipped | 0.59.0: `px_guide` covers 19 topics including `contours`, `polygons`, `joins`, `strokes`, and `images` thumbnails |
| CLI-46 | Image preview workflow: inventory, placeholder overview, original detail for chosen ids | Shipped | Agent tools `px_read_scene` images and `px_export_image` placeholder images |
| CLI-47 | MindMap Builder install, start and API wrapper workflow | Left out | Not applicable: mind map is built in; outline blocks are the API |
| CLI-48 | Mermaid and SVG import guidance (native vs image output) | Shipped | Agent tool `px_guide` topic `import` |
| CLI-49 | Custom script development workflow | Left out | Needs a script engine that runs arbitrary code |
| CLI-50 | Stroke conversion and concatenation reachable from scripts | Shipped | px_run_command with "Join lines", "Freehand to line…", "Line to freehand" |
| EXT-01 | Companion split: heavy dependencies and privileged calls in a separate plugin, detected and called by the main one | Shipped | Plexus Extras, a second Roam extension at /extras/, holds MathJax; Plexus finds it through `window.PlexusExtras` |
| EXT-02 | MathJax TeX to SVG data URL: scale (default 4), display math, file id, size | Shipped | Plexus Extras `tex2svg`: TeX to SVG with display math, size and colour |
| EXT-03 | MathJax package set (29 packages: ams, mhchem, physics-like set, cancel, color, braket and so on) | Shipped | 32 MathJax packages in Plexus Extras 0.2.0, including mhchem, physics, mathtools, bussproofs, cases and empheq |
| EXT-04 | Strict mode: errors thrown instead of soft-rendered | Shipped | A bad formula is an error, never red text in the image |
| EXT-05 | Preamble with macros, inline and display delimiters | Left out | Plexus Extras has no preamble or custom delimiters; a formula is typed whole |
| EXT-06 | Renderer init failure contained; one notice; retry on forced enable | Shipped | Plexus Extras: a renderer that fails to start shows one notice and tries again when LaTeX is turned on again |
| EXT-07 | Mermaid converter module | Left out | Needs a Mermaid parser dependency |
| EXT-08 | Mermaid legacy `flowchart.curve` linear or basis | Left out | Follows EXT-07 |
| EXT-09 | PDF export via desktop IPC print | Shipped | Print: "Print or save as PDF…"; the browser print dialog stands in for desktop IPC print |
| EXT-10 | Page size table (A0-A6, Legal, Letter, Tabloid, Ledger, HD Screen, match image) and custom page | Shipped | Print offers A0 to A6, Letter, Legal, Tabloid, Ledger, HD screen, frame and custom sizes. 0.52.0: the sizes already existed; fixed export size now ships (FORK-65) |
| EXT-11 | Local file system read, text and binary, outside the vault | Left out | Not applicable: browser sandbox; Roam has file upload |
| EXT-12 | Per-component feature gate: setting toggles, `isActive`, `enable(minutes / session / permanent)`, `disable`, expiry notice, "temporarily enabled" label | Shipped | Plexus Extras setting "LaTeX formulas": Off, Ask each time, Allow for 30 minutes, Always, with an expiry notice |
| EXT-13 | Caller check by stack name | Left out | Not applicable: source calls it a diagnostic, not security |
| EXT-14 | Settings migration from the main plugin | Left out | Not applicable in Roam |
| EXT-15 | Version handshake: component versions object; main plugin refuses incompatible and shows an update-required dialog; CLI preflight reports `DEPENDENCY_UNAVAILABLE` | Shipped | Plexus checks the Extras versions and shows "Plexus Extras needed" with the install address; scripted runs return `DEPENDENCY_UNAVAILABLE` |
| EXT-16 | LaTeX editor tooltip positioning fix (per window, anchor CSS) | Left out | Not applicable: CodeMirror in Obsidian |
| EXT-17 | Typed API package for consumers | Left out | Not applicable in Roam |
| EXT-18 | Declarative settings tab with search | Left out | Not applicable: Obsidian 1.13 |

## New since 2.28 (NEW, REL)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| NEW-01 | Thinking Frameworks picker on new drawing | Shipped | A chip "Start from a framework…" on an empty drawing; Frameworks: "Thinking framework…" |
| NEW-02 | Thinking Frameworks: 49 framework templates in 8 groups | Shipped | Frameworks: "Thinking framework…", "Find framework…", "Framework list as text" (74 frameworks in 8 groups) |
| NEW-03 | Framework library browser, update check, install | Shipped | Frameworks: "Find framework…", shared `.excalidrawlib` import with `Source::`, and (0.59.0) on-demand "Check library updates…" comparing synced libraries against their `Source::` URLs |
| NEW-04 | Insert a framework into an open drawing (like a stencil) | Shipped | Frameworks: "Thinking framework…" inserts one frame into the open drawing |
| NEW-05 | Visual Resource Manager (browser for icons, images, drawings, frames, notes) | Shipped | "Browse…" opens on All: one search over pages, drawings, frames, icons, shapes and images; a Pages tab for pages, blocks and daily pages (optional Strata search); "Resource information" in each tile's menu; also on any page (Shift+Alt+B), with a frame drill-down |
| NEW-06 | VRM discovery rules (regex, folders, property, tag) | Shipped | Browse: "Where to look" plus (0.59.0) filter box supporting `/regex/`, `Attr:: value`, `#tag` and plain-word rules |
| NEW-07 | VRM collections and favorites | Shipped | Browse: star, Favourites chip and named collections (kept in the browser) |
| NEW-08 | VRM multi-select batch actions | Shipped | Browse: Shift or Cmd click selects several; "Insert in a row", "Add to collection…"; dragging several tiles of any mix of kinds onto the canvas places one row at the drop point, one undo step, with an "N items" drag chip (0.56.0). Frames and images have no canvas insert and are not dragged |
| NEW-09 | VRM frame pane ("Browse named frames") | Had | "Frame list" |
| NEW-10 | VRM thumbnails cache (IndexedDB, LRU, purge) | Had | thumbnails and cache in Plexus |
| NEW-11 | Stencil libraries as vault files, rename/move between libraries | Shipped | Named libraries on pages `Plexus/Libraries/<Name>`; move, copy, remove and rename shapes between them and "This device"; setting "Save shapes to"; "Move device shapes…" |
| NEW-12 | Insert Lucide icon (picker, three sizes, grouped strokes) | Shipped | Import: "Insert icon…", "Insert icon as image…" |
| NEW-13 | Import SVG as editable elements | Shipped | Import: "Import SVG…", "Import SVG file…" |
| NEW-14 | Convert one image to editable elements (right-click) | Shipped | Import: "Image to shapes" |
| NEW-15 | Mermaid: Gantt, quadrant, timeline, ERD, state diagrams | Shipped | Generate: "Mermaid diagram…" draws gantt, timeline, quadrant, ER, state, mindmap and flowchart |
| NEW-16 | Mermaid convert-or-keep-SVG prompt | Left out | Not applicable: Plexus never inserts Mermaid SVG |
| NEW-17 | Drawing embed hover toolbar (fullscreen, frame picker, padding, resize) | Shipped | Embed hover bar with lens and Show menu; size and padding as before |
| NEW-18 | Fullscreen drawing preview with zoom and pan | Had | Present / focus mode |
| NEW-19 | Configure drawing preview in scene (view, padding, anchor, apply to copies) | Shipped | 0.59.0: "Region settings" adds anchor placement and "Apply to all references of this region" (up to 500) |
| NEW-20 | Frame as drawing thumbnail (`excalidraw-thumbnail`) | Shipped | Drawing options: "Use frame as thumbnail", "Clear drawing thumbnail"; the gallery tile and frame list use it |
| NEW-21 | Frame anchors list and "Navigate to frame" | Shipped | Frames: "Go to frame…", "Next frame", "Previous frame"; "Frame list" |
| NEW-22 | Frame rename policy (update thumbnail property) | Left out | Not applicable: follows from NEW-20; Roam refs are by uid |
| NEW-23 | K-Plex ontology completion in link inputs | Shipped | Links: "Link details…" and "Link shapes to page…" offer a relation select when Compass is loaded |
| NEW-24 | SVG source relationship field via K-Plex ontology | Left out | Needs an ontology field on image to shapes; not built |
| NEW-25 | Copy canvas as Mindmap Builder Markdown / Mermaid mindmap paste | Had | "Copy as Roam markdown", "Mind map from outline" |
| NEW-26 | Mindmap Builder LaTeX nodes | Shipped | A node whose block is exactly `$$...$$` draws as a formula picture (0.51.0) |
| NEW-27 | Vault fonts, Google Fonts offline, CJK packs | Left out | Too deep for an extension: Roam 0.18.0 has no font registry hook |
| NEW-28 | CLI for AI agents (apply ops, export, receipts) | Shipped | Agent tools `px_list_drawings`, `px_read_scene`, `px_apply`, `px_export_image`, `px_result` |
| NEW-29 | Copy selected elements for agent (JSON packet) | Shipped | Agent: "Copy selection for agent"; px_get_selection |
| NEW-30 | Excalidraw.com features merged by fork (sticky N, wrap W, Alt-click cycle, pie, minimap) | Left out | Native in Roam: probe the 0.18.0 bundle; Plexus has sticky (AUTH-6) |
| NEW-31 | AI reasoning effort, SecretStorage keys, provider profiles | Left out | AI features need provider keys; not in core |
| NEW-32 | Taskbone OCR | Left out | OCR needs an external service |
| NEW-33 | Insert Any File: single-format direct insert, named-frame choice | Shipped | 0.59.0: "Insert image or drawing…" includes a named-frame selector ("Into frame") and Browse adds "Insert into frame…", fitting inserted elements with `fitIntoFrame` |
| NEW-34 | New-file dialog with folder and filename | Left out | Not applicable: Roam pages have titles only |
| NEW-35 | Paste code block as interactive embeddable or Markdown image | Shipped | 0.52.0: "Paste code as image…" and "Edit code image"; no interactive embeddable form |
| NEW-36 | Markdown image SVG copy for AI prompting | Left out | Not applicable: no Markdown-image file format |
| NEW-37 | Sidepanel popout | Left out | Not applicable: Roam has the right sidebar |
| NEW-38 | Pen tool: P returns to selection | Shipped | Pen tool: P returns to selection works; checked live in 0.52.0 |
| NEW-39 | Alt+arrow flowchart navigation | Shipped | Alt+Arrow selects the nearest shape, preferring shapes joined by an arrow |
| NEW-40 | Lasso respects contain/overlap mode | Left out | Native in Roam: present in Roam's Excalidraw build |
| NEW-41 | Slideshow: print to PDF dialog (layouts, handout, page ranges, margins) | Shipped | Print: "Print or save as PDF…", "Print handouts…" (1, 2, 3, 4, 6 per page, notes, page ranges, theme, and in 0.59.0 separate "Include frame outlines & names" keeping clipping) |
| NEW-42 | Slideshow: export frame slides to Markdown | Shipped | Drawing: "Drawing to outline…" writes each slide's notes under its slide heading |
| NEW-43 | Slideshow: slide sorter with exclusions and titles | Shipped | Present: "Slide sorter…" (drag reorder, skip, rename, seconds per slide) |
| NEW-44 | Slideshow: animation steps with entrance/exit | Shipped | Present: "Step order…" with entrance and exit effects, speed, timed starts, and "Move along path" (a shape follows a line or arrow; the path hides while presenting) |
| NEW-45 | Printable Layout Wizard (marker frames, page ranges, previews) | Shipped | Print: "Printable layout…" page builder strip with the live page count and a print-empty-pages switch |
| NEW-46 | Script Store (Community Script Store) | Left out | Not applicable: Plexus forbids dynamically loaded scripts |
| NEW-47 | `.js` scripts with optional load | Left out | Not applicable: same rule |
| NEW-48 | Searchable multi-page settings | Had | "Region settings" and Roam Depot settings; unsure of depth |
| NEW-49 | Hide drawing embed toolbar setting | Left out | Not applicable: follows NEW-17 |
| NEW-50 | Convert line to freedraw and back, concatenate lines | Shipped | Lines: "Freehand to line…", "Line to freehand", "Join lines" |
| NEW-51 | Movable arrow labels | Left out | Native in Roam: present in Roam's Excalidraw build |
| NEW-52 | Refresh selected or all images | Left out | Not applicable: Roam uploads every image |
| NEW-53 | Image cache and placeholder image | Left out | Not applicable: Roam owns image loading |
| REL-01 | Image Occlusion script | Shipped | Study: "Make flashcards from masks…"; while presenting, click a mask to reveal it, Space or Right reveals the next one, R reveals all, H hides them |
| REL-02 | Shade Master (lightness, hue, saturation, opacity of selection) | Shipped | Style: "Adjust colours…" |
| REL-03 | Text Arch and Text to Path | Shipped | Text: "Text on arc…", "Text along line" |
| REL-04 | Boolean operations and Split Ellipse scripts | Shipped | Shapes: "Combine…"; Lines: "Split ellipse…" |
| REL-05 | Per-image "invert in dark mode" toggle | Shipped | Images: "Invert in dark mode", "Match images to theme" |
| REL-06 | Mind map up-facing, down-facing, up-down layouts | Shipped | Mind map layouts: Up, Down, Up and down (0.36.0) |
| REL-07 | Mind map submaps with own layout | Had | "Submap from link" |
| REL-08 | Mind map public API (`MindMapBuilderAPI`) | Had | `RoamPlexus.build`, apiVersion 7 |
| REL-09 | Duplicate image with a new image ID | Shipped | Images: "Duplicate image as copy" |
| REL-10 | Excalidraw Writing Machine (document from mind map) | Shipped | 0.59.0: "Drawing to outline…" with heading levels, templates, inline/nested arrow labels, spatial fork order, visual fronts and options dialog |
| REL-11 | Visual thinking badges and rank | Left out | Rejected by the owner |
| REL-12 | Frame settings (`clippedframe=` reference type) | Shipped | Links: "Copy link to frame, clipped" crops to the frame box and hides outsiders |
| REL-13 | PDF++ crop and "insert active PDF page" | Left out | Not applicable: Roam's native PDF annotator owns PDFs |
| REL-14 | Zotero links | Left out | Not applicable in Roam |
| REL-15 | Multi-page PDF export with tiling | Shipped | Print: "Print or save as PDF…" tiles large pages with overlap and crop marks |
| REL-16 | Screenshot export including embeds | Left out | Not applicable: browser capture, not portable |
| REL-17 | Switch all open drawings to view mode | Shipped | Select and view: "View mode" on the open drawing; setting "Open drawings in"; Roam opens one editor at a time |
| REL-18 | Grid customization (hide vertical or horizontal lines) | Left out | Native in Roam: grid mode in 0.18.0, unsure of per-axis |
| REL-19 | Inline link suggester triggers (`#`, `![[drawing#^frame=`) | Left out | Native in Roam: `[[`, `#`, `((` autocomplete; Plexus adds closers |
| REL-20 | Toggle link as text vs embeddable (Alt+E) | Had | "Turn into page", "Embed page or block…" |
| REL-21 | Mermaid chat-style TextToDiagram | Left out | AI features need provider keys; not in core |
| REL-22 | Laser tool follows links and embeds | Shipped | With the laser on, a click on a linked shape opens its link |
| REL-23 | New crowfoot and ERD arrowheads | Shipped | "Crow's foot and bar ends" in behaviours (0.36.0); ER diagrams from Mermaid |
| REL-24 | Line polygons (closed line snaps to polygon) | Left out | Native in Roam: present in Roam's Excalidraw build |

## Excalidraw fork canvas features (FORK)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| FORK-01 | Lasso selection tool (free-form path, live selection, Shift adds) | Shipped | Select and view: "Lasso select", "Lasso select (repeat)" |
| FORK-02 | Box-selection mode preference: contain vs overlap | Shipped | Select and view: "Lasso mode…" (fully inside or touching) |
| FORK-03 | Alt-click cycles the selection through overlapping elements | Shipped | Select and view gestures: Alt-click cycles the stack under the pointer |
| FORK-04 | Unlocked element wins over a locked one under the pointer | Shipped | 0.59.0: Canvas behaviours selects and drags unlocked shapes through an overlying locked shape, moving bound straight arrows in one undo step |
| FORK-05 | Escape clears the selection (`deselect` action) | Shipped | Select and view gestures: Escape clears the selection while the drawing is idle |
| FORK-06 | Right-button drag pans the canvas | Left out | macOS opens the context menu on right mouse down, so right-drag pan cannot work |
| FORK-07 | Wheel-button zoom and input-device preference (wheel pans or zooms) | Shipped | 0.59.0: Select and view "Input device…" (`auto`/`mouse`/`trackpad`), `input-device`, and opt-in `middle-drag-zoom` alongside "Wheel zooms" |
| FORK-08 | Keyboard zoom anchors on the caret while editing text | Left out | Too deep for an extension: needs the text editor internals |
| FORK-09 | Shift while drawing a line keeps its angle | Left out | Too deep for an extension: pointer-gesture internals |
| FORK-10 | Enter on a selected line opens point editing | Had | Enter on one selected line opens point editing |
| FORK-11 | `w` wraps / unwraps the selection (text in container, frame, bound text) | Shipped | Select and view: "Wrap or unwrap selection" (W); "Gesture keys…" switches the key off |
| FORK-12 | Text auto-resize: Alt+W toggle, wide wrap when zoomed out, side drag while editing | Shipped | Select and view: "Toggle text wrapping" (Alt+W) |
| FORK-13 | Text tool: click edits only the label itself, hover shows what a click does | Left out | Too deep for an extension: text tool internals |
| FORK-14 | Keep editing text when the window loses focus | Left out | Too deep for an extension: blur handling in the editor |
| FORK-15 | Paste multiline text as one element, toast to split into lines, remembered | Shipped | 0.59.0: multiline paste toasts offer "Remember", saving the choice to `paste-multiline` (or keeping it for the session if saving is unavailable) |
| FORK-16 | Duplicate advances list markers (`1.` to `2.`, `a)` to `b)`) | Shipped | Canvas habits: Ctrl/Cmd+D and Alt-drag advance `1.`, `1)`, `(1)`, `a.`, `a)`, `A.`, `i.`, `I.`, and `Step 1` in reading order (skips paste; setting `duplicate-numbering`) |
| FORK-17 | Labels of rotated/bound containers stay horizontal | Left out | Too deep for an extension: renderer |
| FORK-18 | Wrap several selected texts into containers at once | Shipped | Text: "Wrap texts in boxes" |
| FORK-19 | Sticky note element (auto-fit font, flat, creation-date footer, own colour domain) | Shipped | Canvas habits: 200×200 flat sticky notes auto-fit text (12–36 px), 6 soft colours ("Sticky colour…"), grouped creation-date footer ("Sticky note date: on/off"), and "Make sticky note" |
| FORK-20 | Element creation timestamps (`created`) | Shipped | Canvas habits: stamps `customData.plexusCreated` on new elements without dirtying drawings on open; used by "Select newest" and "Select by age…" |
| FORK-21 | Draw to shape (freehand stroke recognized as rectangle, ellipse, diamond, line, arrow) | Shipped | 0.59.0: Sketch "Stroke to shape" / "Auto shape" adds a live recognition badge while drawing and binds recognized lines/arrows to touched shapes |
| FORK-22 | Switch shape: Tab opens a panel to change rectangle/diamond/ellipse and linear types | Shipped | Style: "Change shape…"; no Tab panel |
| FORK-23 | Bucket fill tool (fill the enclosed region under the click) | Shipped | Colour tools: "Fill tool" (G) fills the enclosed area under the click, with a hover preview; "Pick colour" (Shift+Alt+D) |
| FORK-24 | Polygon toggle for closed lines | Shipped | Lines: "Close line", "Open line" |
| FORK-25 | Ellipse arcs: pie wedges, Sweep/Start, drag the sides | Shipped | 0.59.0: Lines "Pie wedge…" / "Split ellipse…" adds interactive start/end arc drag handles with 15° Shift snap, dashed preview and single undo |
| FORK-26 | Extra fill styles (dots, dashed, zigzag-line) | Shipped | Style: "Fill pattern…" |
| FORK-27 | Extra stroke widths: extra thin 0.5, extra bold 8 | Shipped | Style: "Stroke width…", "Hairline stroke", "Heavy stroke" |
| FORK-28 | Extra font sizes: XS, zoom-scaled (Shift), Fibonacci (Alt) | Shipped | Text: "Font size step…", "Font size: next step", "Font size: previous step", "Font size to match zoom" |
| FORK-29 | Custom pen presets (finetip, fountain, marker, thick-thin, thin-thick-thin) | Shipped | Pens: built-in and saved pens on the bottom toolbar; "Edit pen…" taper profiles start, end, both (thin-thick-thin) and thick-thin-thick, drawn through pressures when the stroke ends |
| FORK-30 | Highlighter pen (translucent, behind content) | Shipped | Lines: "Highlighter stroke"; Pens: "Highlighter pen" |
| FORK-31 | Constant-width freedraw mode | Shipped | Lines: "Even-width stroke" |
| FORK-32 | Marker (outline-only) frames, `frameRole` | Shipped | Markers: dashed outline frames that never export; "Frame to marker", "Marker to frame" |
| FORK-33 | Arrows are not clipped to their frame and may cross frames | Left out | Too deep for an extension: renderer and frame membership |
| FORK-34 | A frame snaps to its children | Left out | Too deep for an extension: snapping internals |
| FORK-35 | Elbow arrow: hold Alt to bind inline (end stays where dropped, inside the shape) | Left out | Too deep for an extension: binding logic |
| FORK-36 | Elbow arrows started inside an enclosing shape bind "inside" | Left out | Too deep for an extension: binding logic |
| FORK-37 | Simple arrows: fixed-point binding, jump out, midpoint snapping, 5 px gap | Left out | Too deep for an extension: binding logic |
| FORK-38 | Arrow binding and midpoint snapping as saved preferences | Shipped | 0.59.0: `midpoint-snap` setting snaps newly bound arrow ends to the approached face midpoint, and toggling `isBindingEnabled` persists across drawings (`plexus-binding-enabled`) |
| FORK-39 | Arrowheads fitted to short last segments, filled along the outline | Left out | Too deep for an extension: renderer |
| FORK-40 | ERD cardinality arrowheads (one, many, one-or-many, exactly-one, zero-or-one, zero-or-many) | Shipped | Canvas: "Relation ends…" |
| FORK-41 | Double-click an arrow end to toggle its arrowhead | Shipped | Canvas habits: double-click within 10 px of a selected arrow's start or end toggles its arrowhead without opening the label editor; Arrows: "Cycle arrowheads" |
| FORK-42 | Drag an arrow's label along the arrow (`labelPosition`) | Left out | Too deep for an extension: new element field |
| FORK-43 | Bind text to an arrow endpoint | Left out | Too deep for an extension: new binding kind |
| FORK-44 | Alt+arrow moves to the flowchart node that is visually next | Shipped | Canvas habits & behaviours: Alt+Arrow selects and Alt+Shift+Arrow adds the next flowchart shape (connected arrows first, then 45° cone) and scrolls it into view; falls through to Excalidraw when no target qualifies |
| FORK-45 | Flowchart creation (Ctrl/Cmd+arrow adds a linked node) | Left out | Native in Roam: 0.18.0; plain arrows now count as links in the fork |
| FORK-46 | Diamond quarter snap points | Left out | Too deep for an extension: snapping internals |
| FORK-47 | Paste chart: multi-series bar and line, radar, header and delimiter detection | Shipped | Generate: "Chart from table…" (bars, lines, radar, header detection) |
| FORK-48 | Mermaid conversion for all diagram types (converter 3, elbow flowcharts) | Shipped | Mermaid import for gantt, timeline, quadrant, ER, state and mindmap (0.36.0); loops, merges and subgraphs (0.47.0) |
| FORK-49 | Mermaid flowchart import and export | Had | 0.31.0 Export/Import mermaid (flowchart only) |
| FORK-50 | Mermaid code editor with live preview; paste of mermaid text becomes a diagram | Shipped | 0.59.0: "Mermaid editor…" opens a live-preview SVG editor with starter snippets, sequence/class diagram parsing, and in-place diagram frame updates |
| FORK-51 | Text-to-diagram AI chat | Left out | AI features need provider keys; not in core |
| FORK-52 | Minimap | Had | 0.23.0 NAV-8 |
| FORK-53 | Zoom menu (zoom in/out, fit, fit selection, reset) | Shipped | Select and view: "Zoom…", "Zoom to…"; "Fit drawing", "Fit selection" |
| FORK-54 | Viewport lock: lock pan/zoom to a target, rubberband overscroll | Shipped | Select and view: "Lock view", "Back to locked view"; no rubberband |
| FORK-55 | Laser pointer (colour and decay, laser in view mode, laser clicks links) | Had | presenter laser and pen 0.24.0; tool native |
| FORK-56 | Eraser (Alt restores) | Left out | Native in Roam: in 0.18.0 |
| FORK-57 | Canvas search | Shipped | Find on canvas, Cmd/Ctrl+F, with hidden tags (0.41.0); "Search inside drawings…" across all drawings (0.45.0) |
| FORK-58 | Search also matches frame names; match highlight persists until selection changes | Left out | Too deep for an extension: search internals |
| FORK-59 | Stats panel extras (Sweep/Start, canvas grid size, wrap from stats) | Left out | Too deep for an extension: React panel inside Excalidraw |
| FORK-60 | Grid: separate horizontal/vertical lines, regular and bold colours, grid size | Left out | Too deep for an extension: static renderer |
| FORK-61 | Command palette: recents, selection-aware commands, view-mode rules | Shipped | Command list: recents, sections, "For this selection", pins, `when` rows |
| FORK-62 | Context menu redesign with submenus and icons | Had | Flyout submenus in the context menu |
| FORK-63 | Library: search, display names | Shipped | Browse: shapes are searchable by name, unnamed ones show "Shape 1", "Shape 2", and can be renamed |
| FORK-64 | Export dialog: display's pixel scale, output size shown | Shipped | "Export drawing…" shows the output size in pixels and the display's pixel scale, with a "Match screen" scale button |
| FORK-65 | Export sizing: width/height, fit, position, export a region | Shipped | "Export drawing…" Area: whole drawing, selection, a frame, or a box drawn on the canvas, plus the padding. 0.52.0: Fixed width and Fixed height (1 to 8192 px) with Fit inside or Fill; the picture is centred on a canvas of that size |
| FORK-66 | Colour picker: customizable top picks, eyedropper fixes, invalid-hex message | Left out | Too deep for an extension: React UI |
| FORK-67 | Font picker with search, favorites, font providers, Google Fonts | Left out | Too deep for an extension: font model and UI |
| FORK-68 | Element link dialog and copy-link actions | Left out | Native in Roam: `copyElementLink`, `linkToElement` present |
| FORK-69 | Embed providers (Instagram, Drive video autoplay, YouTube timestamps, scaled video) | Left out | Roam's Excalidraw has no embeddable renderer |
| FORK-70 | `renderOverrides`: per-element opacity and offset without writing the scene | Left out | Too deep for an extension: Plexus writes opacity for slide builds |
| FORK-71 | Crop editor: modifiers as in resizing, double-click a handle to uncrop | Left out | Too deep for an extension: crop is native; gestures are internals |
| FORK-72 | Dropping a `.excalidraw` file (Shift merges into the scene) | Shipped | Dropping one `.excalidraw` file adds it (Shift adds without asking), replaces the scene, or cancels; 20 MB cap |
| FORK-73 | Re-route arrows after programmatic moves (`refreshAllArrows`) | Shipped | Arrows: "Re-aim bound arrows" |
| FORK-74 | Pen mode and stylus handling | Left out | Native in Roam: in 0.18.0 |
| FORK-75 | Dark-mode canvas without CSS filter; image inversion flags; device-pixel snapping; text legibility flag | Left out | Not applicable: rendering inside Roam's bundle; not reachable |
| FORK-76 | Host APIs and props (`interaction`, `ui`, `activeTool`, Region API, `onExport`, `onDuplicate`, selection API, `onEvent`, `exportScene`, `ExcalidrawAPIProvider`) | Left out | Not applicable: embedding-host surface; the imperative equivalents are already used through the fiber |
| FORK-77 | UI chrome (regions layout, compact/tray/mobile toolbars, zen polish, hint viewer, viewport status frame, focus indicator, sidebars) | Partial | Plexus has its own icon toolbar with groups and a More menu, a tools panel with sections, and a selection bar; Roam hosts the rest of the editor chrome |
| FORK-78 | Obsidian-only | Left out | Not applicable: vault, plugin and Obsidian window APIs have no Roam meaning |
## Flip the card (FLIP)

Rows added in 0.50.0 and 0.51.0. Obsidian's flip turns a card to its back-of-note; the Plexus back is always Roam blocks, so nothing is stored in a hidden place.

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| FLIP-01 | Flip the whole drawing to its Notes | Shipped | Alt+Shift+F with nothing selected, or the Drawing \| Notes toggle in the breadcrumb bar; Esc returns (0.50.0) |
| FLIP-02 | Flip a shape to its own note | Shipped | Alt+Shift+F on a selected shape shows its back on the canvas; the note is made under the drawing's Notes block and linked from the shape (0.50.0) |
| FLIP-03 | Flip an embedded block card | Shipped | The back is the block's children, editable in place (0.50.0) |
| FLIP-04 | Flip an embedded page card | Shipped | The back is the page's linked references (0.50.0) |
| FLIP-05 | Back badge | Shipped | A dot on the Drawing \| Notes toggle and a folded corner on a shape or card whose back has text; overlay only, nothing is written (0.50.0) |
| FLIP-06 | Choose what the drawing's back shows | Shipped | Setting "Drawing back shows": the Notes block, or all children of the drawing block (0.50.0) |
| FLIP-07 | "All children" back shows children added while the back is open | Shipped | An open back follows edits to its block, including new children (0.51.0) |
| FLIP-08 | A link to a back block opens the drawing flipped | Shipped | Outline marks "Back of "<label>" in <drawing>" and "Notes of <drawing>"; clicking opens the drawing full screen, zooms to the shape and flips it (0.51.0) |
| FLIP-09 | Export includes backs | Shipped | "Include backs" in the export and print dialogs: numbered markers on the picture and a notes panel or notes pages (0.51.0) |
| FLIP-10 | Zoom to back | Shipped | "Zoom to back" fits the back on screen (0.51.0) |
| FLIP-11 | Linked references as a second face of a block card | Shipped | Notes/Children and References tabs with counts on every back; Alt+Shift+F cycles faces (0.51.0) |
| FLIP-12 | One back shared by many fronts, with a "where used" list | Shipped | "Also on" list when a back is shared; "Pick any block…" uses any block as a back (0.51.0); "Where used" lists every block that references a shape, its back or its regions (0.54.0) |
| FLIP-13 | Study cards | Shipped | "Study cards": one card at a time in drawing order; Space flips, arrows move, Shuffle, Esc stops and restores the view (0.51.0) |
| FLIP-14 | Study cards where an attribute matches | Shipped | "Study cards where…" filters by an attribute on the back, name and optional value (0.51.0) |
| FLIP-15 | Backs to outline | Shipped | "Backs to outline…" writes a page with each card's label and its back as an embed; the drawing's Notes first; optional attribute filter (0.51.0) |
| FLIP-16 | Attributes on the back | Shipped | The back header lists the back block's `Name::` attributes (and harcs when the graph has them); a front chip shows one chosen attribute (setting card-attribute); exports print `Name: value` (0.51.0) |
| FLIP-17 | Region links are not backs | Shipped | No badge, not studied or exported; Alt+Shift+F says "This shape links to a region" (0.51.0) |

## Added beyond parity

Commands and tools with no inventory row. These are Roam-side improvements.

- Arrows: "Branch lines".
- Arrange: "Align left", "Align centre", "Align right", "Align top", "Align middle", "Align bottom", "Distribute horizontally", "Distribute vertically", "Centre in frame".
- Select and view: "Invert selection", "Select connected", "Select frame contents", "Select all text", "Lasso select (repeat)", "Zen mode", "Snap to objects", "Canvas stats", "Gesture keys…".
- Text: "Join texts", "Unwrap boxes".
- Compass: "Add Compass neighbours", "Add Compass neighbours…", "Find page with Compass…", "Compass trail to canvas", "Show selection in Compass", "Typed relation…", "Compass commands…". Neighbours attach to the selected card, reuse cards already on the canvas, and reuse the page card as the centre.
- Boards: "Send selection to board…", "Send frame to board…", "Show on board…", "Embed card from board…", "Board to drawing…", "Open board…". Send skips cards already on the board.
- Frameworks: "Framework list as text".
- Browse: "Search inside drawings…" opens Browse on Drawings and searches every drawing's text, frame names, region captions, hidden tags and notes, and linked pages. Quoted phrases match exactly; `#tag` and `[[Page]]` filter to drawings that link that page. Each result shows where it matched with the words highlighted; a click opens the drawing and glides to the match, Shift+click opens it in the sidebar. A toggle in the search box menu switches back to titles only.
- Frames: "Rename frame…", "Number frames…", "Fit frame to contents…", "Frames in a grid…", "Select empty frames".
- Images: "Replace image…", "Fit image to frame".
- Shape library: "Add selection to library", "Import library file…", "Insert from library file…".
- Links: "Link shapes to block…", "Link shapes to URL…", "Remove links", "Select shapes with links", "Select shapes without links", "Copy links", "List links…".
- Live shapes (Cards group): "Bind shape to block…", "Make block from shape", "Bind selection to blocks…", "Set status…", "Unbind shape", "Bound shape options…", "Status colours…". A bound rectangle, ellipse, diamond or sticky note shows the block's words and follows `Status::` (text or page ref), `BT_attrStatus::` or `{{[[TODO]]}}`/`{{[[DONE]]}}` for its colour; canvas text edits write back with refs and the TODO prefix kept; a link dot opens the block. Obsidian has no equivalent.
- Paste: "Paste lines as cards…" (also links `[[page]]` and `((uid))` lines), "Paste table as grid…" (from TSV, CSV or a Markdown table).
- Pens: "Previous pen", "Pen preset to selection…", "Pen from current style…", "Remove custom pen…".
- Command list: sections (recents, "For this selection", then groups), pins (up to 12), a 60-row window, and hotkeys and short hints on rows. "For this selection" leads with the selection bar's default actions for that kind of selection, then ranks rows by how well they fit.
- Seam: bound arrows follow shapes that a pack command moved or resized; SVG capture keeps the canvas theme, view mode and zen mode; packs get `env.onEditorOpen` and `env.onEditorClose`, and rows carry `when` and `hint`.
- Agent tools: `px_list_drawings`, `px_read_scene`, `px_revision`, `px_apply`, `px_result`, `px_get_selection`, `px_list_commands`, `px_run_command`, `px_export_image`, `px_status`, `px_create_drawing`, `px_check_layout`, `px_inspect_library`, `px_guide`, `px_open_drawing`, `px_find_icons`, `px_shape_requests`, `px_library_add` (18 in all). `px_apply` adds an arrow from start and end ids alone; `px_list_commands` filters by query, group and limit.
- Public API 10: `commands()` lists the command list and `run(id, { answers })` runs one command with scripted answers, so a script or agent can drive a command that asks questions. Commands that need a person are marked `interactive: true` and refuse a scripted run. Also `panel`, `selectionActions` and `whenOpen` with a `mode`.
- Command packs: a new group of commands is one file in `src/packs/`, with its own optional setup and CSS.
- Breadcrumb bar (0.50.0): Back and Forward between the drawings you opened, the page and parent block, the drawing's name (click to rename) and a switcher that searches every drawing. Opening the page from it leaves a "Back to drawing" chip on the page.
- Editable block and page embeds (double-click or Enter); a page card for a page that does not exist yet shows Make page and Re-link; embeds render lazily near the view.
- "Link to object…" links the selected shape to the shape you click, through a region.
- Drawing marks in the Roam outline (0.50.0): a mark next to a block that a drawing references; setting "Show drawing marks in the outline".
- Page search in Plexus dialogs; mind map fit leaves room for the toolbars; the sidebar the full-screen button opened closes on leaving full screen.

- 0.60.0 additions beyond parity: read-only date-delta & overdue badges (`Date badges…`, `Hide date badges`, `Overdue summary`), 8-type native table-to-chart builder + `Chart from selection…`, on-demand read-only canvas graph analysis (`Shortest path between selected`, `Trace connected flow…`, `Analyse canvas hubs & degree`, `Show connected components`, `Find arrow cycles`), and `Insert PDF pages…` via Plexus Extras 0.3.0.

## Per-drawing options (Roam attributes)

Per-drawing options (SET-102) are stored as Roam attribute blocks, as built in `src/packs/options.js` and `src/model/drawing-options.js`. This follows Roam's developer page "Attributes Data Model (new)": attribute blocks describe the block they sit under, `roam/meta::` is the pass-through container, and a non-blank value on the attribute line means any children are not values.

- The drawing block is the entity.
- One direct child of the drawing has the text exactly `roam/meta::`. It is created collapsed as the last child on the first write, and reused if present.
- Under it sits one block per option, written `Name:: value` on one line. Nothing is nested under an option.
- Values are plain text. A value with `[[`, `((`, `#`, `::`, a backtick or a line break is refused, and a text value is at most 200 characters.
- Clearing an option deletes its block, and the empty `roam/meta::` block with it.
- Reading accepts an option as a direct child of the drawing or under `roam/meta::`; a direct child wins.
- Opening or reading a drawing writes nothing. The one automatic write is the thumbnail frame's new name after you rename that frame, and only while the setting "Renaming a thumbnail frame" is `always`.

| Option name | Values |
|---|---|
| Drawing thumbnail | a frame name, or the frame's element id when the name is empty, repeated or cannot be stored |
| Drawing thumbnail anchor | center, top, bottom, left, right, top-left, top-right, bottom-left, bottom-right |
| Drawing mode | edit, view, zen |
| Export background | transparent, solid |
| Export theme | light, dark, follow |
| Export padding | whole number, 0 to 500 |
| Export scale | number, 0.5 to 5 |
| Export scene | yes or no |

Example outline for a drawing block:

```
{{[[excalidraw]]}}
  roam/meta::
    Drawing thumbnail:: Cover
    Drawing mode:: view
    Export scale:: 2
```

"Drawing options…" edits all seven. "Use frame as thumbnail", "Clear drawing thumbnail" and "Open mode for this drawing…" edit one each. "Export drawing…" starts from these values and saves its choices when "Remember these for this drawing" is on.

## Largest remaining gaps

No rows are `Not yet` after 0.55.0. 0.52.0 shipped checkbox glyphs for TODO and DONE, a fixed width x height export, the default template setting, fuzzy "Go to frame…", paste code as image, web-address images in cold pictures and plain frame crops. 0.53.0 shipped `scene.describe()` / `RoamPlexus.describe(uid)` with the `px_describe` agent tool, and `RoamPlexus.renderRef` with `px_render_ref` (API-55). 0.54.0 went past Obsidian with region colouring by attribute or reference count, a live region gallery block and "Where used". 0.55.0 added a guard for edits replaced by another window's save and a read-only compare view that steps through earlier versions. 0.56.0 finished multi-select drag from Browse onto the canvas (NEW-08) and went past Obsidian with "Update all uses" of a graph-library shape across open and closed drawings. 0.57.0 added image nodes in mind maps (SCR-41) and a comment strip for embedded text (VIEWB-40), and went past Obsidian with "Merge both" for shared drawings, owner and due chips on comment pins, Roam comment threads on regions, a daily sketch log and region decks. 0.58.0 expanded Flip the card to nested drawings, arrow-following Backs to outline, card back templates, Flip note to drawing, and modular card frames. 0.59.0 closed 49 of the 54 remaining Partial rows, fixed P13 folded process-flow loop arrows, shipped pure zero-dep vector closed SVG, elbow arrow auto-rerouting, pure-JS PDF export (`API-56`), API v11, floating/persistent side panels, live Mermaid/callout editors, and fixed the back-of-the-card stuck blue block highlight. Only 5 host-bound rows remain `Partial`: live Excalidraw engine streamline during stroke (`SET-45`), Roam pane/window targets (`VIEW-2`), browser `file://`/`ftp://` direct loading (`VIEWB-54`), closed-drawing embedded images without decrypted `files` (`API-52`), and native Excalidraw chrome owned by Roam (`FORK-77`).

## Deferred, with reasons

- Live Excalidraw-engine ink streamlining during drawing (`SET-45`): Excalidraw 0.18 does not expose live stroke streamlining inside its own pointer pipeline; 0.59.0 provides a passive live steadied-stroke preview overlay while drawing and applies exact streamline + easing curves on pointer-up.
- Direct loading of `file://` and `ftp://` image URLs (`VIEWB-54`): browsers forbid HTTPS pages from loading local `file://` paths and have removed `ftp://`; 0.59.0 renders protocol+filename placeholders and lets the user attach a local image via file picker (Alt-click or "Attach local file…").
- External webpage scraping and remote favicon fetching for URL cards: intentionally omitted to avoid unrequested outbound network fetches and CORS failures; 0.59.0 renders rich zero-network local URL cards with deterministic coloured monograms, titles, paths, and Copy/Open buttons.
- Vector SVG embedding of encrypted/unmounted images inside closed drawings (`API-52`): Roam only decrypts Firebase image blobs inside a mounted drawing, so `renderRef` automatically falls back to cold raster-wrapped SVG when a closed drawing contains images lacking `files[fileId].dataURL`.
