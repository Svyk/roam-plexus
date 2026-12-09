# Obsidian Excalidraw parity ledger

This ledger lists every behaviour row from the 2026-12 parity inventories and says whether Plexus has it. It is dated 2026-12-08. Upstream is AGPL, so only its behaviour was recorded here, never its code or text.

Status values: Had (done before the 2026-12 port), Shipped (a command pack, agent tool or gesture now in the repo), Partial, Not yet (could be built), Left out (will not be built).

## Summary

| Inventory | Rows | Had | Shipped | Partial | Not yet | Left out |
|---|---|---|---|---|---|---|
| Commands, hotkeys, buttons and menus (CMD) | 144 | 16 | 12 | 14 | 40 | 62 |
| Settings (SET) | 104 | 11 | 0 | 22 | 20 | 51 |
| View interactions (VIEW) | 47 | 11 | 0 | 17 | 10 | 9 |
| View interactions, rest (VIEWB) | 67 | 14 | 0 | 19 | 14 | 20 |
| Script library (SCR) | 151 | 9 | 56 | 30 | 18 | 38 |
| API, CLI and companion plugin (API, CLI, EXT) | 165 | 16 | 11 | 47 | 43 | 48 |
| New since 2.28 (NEW, REL) | 77 | 7 | 10 | 21 | 12 | 27 |
| Excalidraw fork canvas features (FORK) | 78 | 3 | 16 | 17 | 6 | 36 |
| Total | 833 | 87 | 105 | 187 | 163 | 291 |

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
| CMD-013 | Embed the most recently edited drawing | Not yet | Size S; needs an edit-time lookup |
| CMD-014 | Template picker (blank, templates, auto-use of a single one) | Had | templates in 0.2x |
| CMD-015 | Create drawing with a Thinking Framework | Shipped | Frameworks: "Thinking framework…" |
| CMD-016 | Browse Thinking Framework Libraries | Partial | Frameworks: "Find framework…", "Framework list as text"; no download library |
| CMD-017 | Ribbon icon "New drawing" (show/hide setting) | Left out | Not applicable: Obsidian ribbon |
| CMD-018 | Empty-tab "New Drawing" button | Left out | Not applicable: Obsidian empty tab |
| CMD-019 | File-menu "New drawing" in the file's folder | Left out | Not applicable: vault folders |
| CMD-020 | File/editor menu "Open as Excalidraw Drawing" | Left out | Not applicable: frontmatter-key markdown files |
| CMD-021 | Toggle between Excalidraw and Markdown mode | Left out | Not applicable: file format |
| CMD-022 | Convert markdown note to Excalidraw drawing | Left out | Not applicable: file format |
| CMD-023 | Convert `*.excalidraw` files (command, two file-menu items incl. Logseq) | Left out | Not applicable: file format |
| CMD-024 | Decompress current Excalidraw file | Left out | Not applicable: compressed-json file |
| CMD-025 | Open Excalidraw drawing from an image embed line | Not yet | Size S; unsure: image block to its drawing |
| CMD-026 | Copy link to this drawing | Had | "Copy ((drawing))", "Copy drawing embed" |
| CMD-027 | Save (Ctrl+S, also updates transclusions) | Left out | Native in Roam: saves the component on change |
| CMD-028 | Ctrl/Cmd+S in text editor commits the text then saves | Left out | Not applicable: Roam autosave |
| CMD-029 | Ctrl/Cmd+Shift+S swallowed (blocks Save As) | Left out | Not applicable: no Save As in Roam |
| CMD-030 | Disable autosave for the session | Left out | Not applicable: Roam owns saving |
| CMD-031 | Enable autosave for the session | Left out | Not applicable: same |
| CMD-032 | Toggle view mode for all drawings until restart | Partial | Select and view: "View mode" toggles the open drawing; no all-drawings switch |
| CMD-033 | Toggle raw/preview text mode ("toggle-lock") | Left out | Not applicable: markdown file mode |
| CMD-034 | Fullscreen command | Left out | Native in Roam: Roam's expand control |
| CMD-035 | Esc exits fullscreen | Left out | Native in Roam: handles it |
| CMD-036 | Hold Ctrl/Cmd for hover preview | Left out | Not applicable: Obsidian page preview |
| CMD-037 | Toggle UI mode (tray/desktop) | Left out | Not applicable: Obsidian mobile layout |
| CMD-038 | Toggle left-handed tray mode | Left out | Not applicable: same |
| CMD-039 | Toggle enable-context-menu | Left out | Not applicable: Roam context menu not switchable here |
| CMD-040 | Modifier-key override list (HotkeyEditor) | Left out | Not applicable: Obsidian hotkey scope |
| CMD-041 | Mod+F opens in-drawing search | Partial | Select and view: "Find on canvas" opens the native search; no Mod+F key |
| CMD-042 | Alt+Arrow flowchart navigation | Left out | Native in Roam: native flowchart actions |
| CMD-043 | P key leaves freedraw back to selection | Shipped | Select and view gestures: P leaves freedraw back to selection |
| CMD-044 | Search for text in drawing | Left out | Native in Roam: native searchMenu |
| CMD-045 | Navigate to frame (fuzzy frame picker) | Had | "Frame list", Frames: "Go to frame…" |
| CMD-046 | Frame settings dialog (enable, name, outline, clip) | Partial | Select and view: "Frame names", "Frame outlines", "Clip frame contents" switch these for all frames; no per-frame dialog and no enable switch |
| CMD-047 | Toggle inverted binding behavior | Left out | Native in Roam: native binding toggle |
| CMD-048 | Toggle frame rendering | Left out | Native in Roam: native |
| CMD-049 | Toggle frame clipping | Left out | Native in Roam: native |
| CMD-050 | Marker frames visible toggle (empty-canvas menu) | Partial | Style: "Marker frame" adds one; no show or hide toggle |
| CMD-051 | Marker frame titles visible toggle | Partial | Select and view: "Frame names" shows or hides the names of all frames; no marker-only switch |
| CMD-052 | Set or clear drawing thumbnail frame | Not yet | Size M; no command yet |
| CMD-053 | Copy element link (plain) | Left out | Native in Roam: native copyElementLink / linkToElement |
| CMD-054 | Copy link, group variant | Not yet | Size M; no command yet |
| CMD-055 | Copy link, frame variant | Not yet | Size M; no command yet |
| CMD-056 | Copy link, clipped-frame variant | Not yet | Size M; no command yet |
| CMD-057 | Copy link, area variant | Not yet | Size M; no command yet |
| CMD-058 | Copy-link prompt (alias, anchor 100%, frame by name) | Not yet | Size M; no command yet |
| CMD-059 | Open link under selection (pane modifiers) | Partial | Links: "Open link", "Open link in sidebar"; Alt+Cmd-click opens in Compass; no new tab, split or popout target |
| CMD-060 | Open selected text as link | Not yet | Size S; no command yet |
| CMD-061 | Insert link to a file | Partial | Links: "Link shapes to page…" puts a page link on the selected shapes; no command makes a new text element for a link |
| CMD-062 | Insert Obsidian command as link (cmd://) | Left out | Not applicable: Obsidian command ids |
| CMD-063 | Remove text element link | Had | canvas menu row |
| CMD-064 | Select text element only | Had | canvas menu row |
| CMD-065 | Open link properties | Not yet | Size M; with CMD-094 |
| CMD-066 | Insert image or drawing | Had | AUTH-14 |
| CMD-067 | Insert image dialog: Shift+Enter inserts at full size | Not yet | Size S; unsure |
| CMD-068 | Insert markdown file | Had | "Embed page or block…" |
| CMD-069 | Insert PDF with page-range modal | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| CMD-070 | PDF modal options (frame/border, group, lock, layout, scale) | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| CMD-071 | Insert last active PDF page | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| CMD-072 | Import SVG as grouped elements | Shipped | Import: "Import SVG…", "Import SVG file…" |
| CMD-073 | Convert image SVG to editable elements | Shipped | Import: "Image to shapes" |
| CMD-074 | Insert ANY file | Not yet | Size M; no command yet |
| CMD-075 | Universal modal: heading/frame dropdown, Anchor to 100% | Not yet | Size M; no command yet |
| CMD-076 | Insert LaTeX symbol | Left out | LaTeX needs a math renderer outside a Roam extension |
| CMD-077 | Edit LaTeX formula (selected-element button) | Left out | LaTeX needs a math renderer outside a Roam extension |
| CMD-078 | Insert Lucide icon | Shipped | Import: "Insert icon…", "Insert icon as image…" |
| CMD-079 | Icon Library command | Partial | Import: "Insert icon…" searches icons; no browsable library panel |
| CMD-080 | Visual Resource Manager | Not yet | Size L; no command yet |
| CMD-081 | Open sidepanel | Not yet | Size L; no command yet |
| CMD-082 | Insert editable markdown image | Not yet | Size L; no command yet |
| CMD-083 | Edit selected markdown image | Not yet | Size L; no command yet |
| CMD-084 | Convert markdown image to embeddable (and back) | Not yet | Size M; no command yet |
| CMD-085 | Paste code block | Shipped | Paste: "Paste as code block" makes a monospace text card; no syntax colouring |
| CMD-086 | Add back-of-note card | Not yet | Size M; no command yet |
| CMD-087 | Back-of-note section picker (SelectCard) | Not yet | Size S; no command yet |
| CMD-088 | Flip image (open the back-of-note) | Not yet | Size M; no command yet |
| CMD-089 | Move back-of-note card to file | Not yet | Size M; no command yet |
| CMD-090 | Convert text element to file | Not yet | Size M; no command yet |
| CMD-091 | Save image from URL to local file | Not yet | Size M; no command yet |
| CMD-092 | Duplicate image (new file id) | Shipped | Images: "Duplicate image as copy" |
| CMD-093 | Reset image to 100% / reset aspect ratio | Shipped | Images: "Image to original size", "Restore image proportions" |
| CMD-094 | Embeddable properties | Not yet | Size M; no command yet |
| CMD-095 | Scale selected embeddables to 100% of zoom | Not yet | Size S; no command yet |
| CMD-096 | Embeddable action menu (floating, fades after 5 s) | Not yet | Size M; no command yet |
| CMD-097 | Embeddable "Zoom to fit" | Not yet | Size S; no command yet |
| CMD-098 | "Narrow to heading..." | Not yet | Size M; no command yet |
| CMD-099 | "Narrow to block..." | Not yet | Size M; no command yet |
| CMD-100 | Hide/show properties of embedded note | Left out | Not applicable: Obsidian frontmatter |
| CMD-101 | Lock/unlock reading mode of embedded note | Left out | Not applicable: Obsidian editor modes |
| CMD-102 | Base-file "Pin view" | Left out | Not applicable: Obsidian Bases |
| CMD-103 | Web embed: reload original link | Not yet | Size S; no command yet |
| CMD-104 | Web embed: open current link in browser | Not yet | Size S; no command yet |
| CMD-105 | Web embed: copy source of data:text/html | Not yet | Size S; no command yet |
| CMD-106 | Configure drawing preview (selected element) | Not yet | Size S; no command yet |
| CMD-107 | Invert image(s) in dark mode | Partial | Images: "Invert image colours" inverts once; no dark-mode-only flag |
| CMD-108 | Crop and mask image | Left out | Native in Roam: native cropEditor; region crops shipped |
| CMD-109 | PDF crop, save page position, capture page | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| CMD-110 | Annotate image in Excalidraw | Not yet | Size L; AUTH-15 (P16 pool) |
| CMD-111 | Refresh scene images | Left out | Not applicable: image cache of Obsidian |
| CMD-112 | Export image dialog | Partial | PNG download, SVG copy, image-block insert only |
| CMD-113 | Export PNG to file | Had | PNG download |
| CMD-114 | Export PNG to vault | Had | image-block insert |
| CMD-115 | Export PNG to clipboard | Left out | Native in Roam: native copy as PNG |
| CMD-116 | Export SVG to file | Partial | clipboard text only |
| CMD-117 | Export SVG to vault | Not yet | Size S; SVG as uploaded file block |
| CMD-118 | Export SVG to clipboard | Had | SVG text copy; native copy as SVG |
| CMD-119 | Export `.excalidraw` scene file | Had | scene JSON export |
| CMD-120 | PDF export tab | Not yet | Size M; no command yet |
| CMD-121 | Screenshot export tab | Left out | Not applicable: main-workspace window capture |
| CMD-122 | Export settings: padding, scale, theme, background, links, embed scene, selected-only, remember | Partial | Part of it exists; detail not recorded |
| CMD-123 | Export stencil library (.excalidrawlib) | Shipped | Shape library: "Save selection as library…" |
| CMD-124 | Copy selection for agent | Shipped | Agent: "Copy selection for agent" |
| CMD-125 | Show CLI and agent instructions | Shipped | Agent: "Agent instructions" |
| CMD-126 | Run OCR / Rerun OCR / OCR selected elements (3 commands) | Left out | OCR needs an external service |
| CMD-127 | Script store ("Install or update Excalidraw Scripts") | Left out | Needs a script engine that runs arbitrary code |
| CMD-128 | Script buttons by folder in the tools panel | Left out | Needs a script engine that runs arbitrary code |
| CMD-129 | Pinned script buttons in the toolbar (hold 1.5 s to unpin) | Left out | Needs a script engine that runs arbitrary code |
| CMD-130 | Selected-element action provider registry for scripts | Left out | Needs a script engine that runs arbitrary code |
| CMD-131 | View autostart scripts | Left out | Not applicable: script engine |
| CMD-132 | Obsidian Tools Panel (draggable, minimizable island) | Not yet | Size M; no command yet |
| CMD-133 | Custom pens in toolbar: click activates and enters freedraw | Partial | Pens: "Pen preset…", "Highlighter pen", "Fine liner pen", "Marker pen" switch to the freehand tool with that pen; no toolbar buttons |
| CMD-134 | Custom pen: second click resets the pen | Not yet | Size M; with CMD-133 |
| CMD-135 | Custom pen: double-click within 500 ms opens pen settings | Not yet | Size M; with CMD-133 |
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
| SET-05 | Offer frameworks when a drawing is blank | Partial | Frameworks: "Thinking framework…" exists; not offered when a drawing is blank |
| SET-06 | Excalidraw folder for new drawings | Had | `drawing-name` page-name template (0.30) |
| SET-07 | Embed folder, crop and annotate folders | Left out | Not applicable: vault paths |
| SET-08 | Template file / folder | Partial | fixed Plexus/Templates page; no default template setting |
| SET-09 | Script folder | Left out | Needs a script engine that runs arbitrary code |
| SET-10 | Stencil library file location, name, migration | Left out | Library files are saved and imported as files, not kept in a vault |
| SET-11 | Frame thumbnail rename policy, per-drawing thumbnail and anchors | Not yet | Size M; `Thumbnail::` child attribute |
| SET-12 | Compress JSON, decompress for markdown view | Left out | Not applicable: file format |
| SET-13 | Autosave intervals (desktop, mobile) | Left out | Native in Roam: saves the block itself |
| SET-14 | Filename prefix, postfix, date format | Had | `drawing-name` tokens {date} {page} {n} |
| SET-15 | Embed prefix, file extension, crop prefix/suffix, preserve size | Left out | Not applicable: file naming |
| SET-16 | AI master switch, provider choice | Left out | AI features need provider keys; not in core |
| SET-17 | Text, vision, image models, reasoning effort, token budgets, usage, logging | Left out | AI features need provider keys; not in core |
| SET-18 | API key storage | Left out | AI features need provider keys; not in core |
| SET-19 | Double-click creates text (toggle) | Not yet | Size S; no command yet |
| SET-20 | Disable canvas context menu | Not yet | Size S; conflicts with Plexus section |
| SET-21 | Reading mode, hover preview, PDF-export image rendering | Left out | Not applicable: Obsidian views |
| SET-22 | Sidepanel popout, tab titlebar buttons | Left out | Not applicable: Obsidian chrome |
| SET-23 | Desktop / tablet / phone UI modes, left-handed, reapply | Left out | Not applicable: fork-only tray UI |
| SET-24 | Font size override | Left out | Not applicable: Obsidian CSS |
| SET-25 | Dynamic styling (UI colors follow canvas) | Not yet | Size M; no command yet |
| SET-26 | Markdown embeds match theme | Left out | Roam's Excalidraw has no embeddable renderer |
| SET-27 | New drawing matches theme | Had | `theme-follow` (0.16.0) |
| SET-28 | Existing drawing matches theme | Had | `theme-follow` |
| SET-29 | Follow theme changes while open | Partial | applied at open; live switch unsure |
| SET-30 | Default open mode (normal, zen, view) | Partial | Select and view: "View mode", "Zen mode" toggle the open drawing; no default-mode setting |
| SET-31 | Phone/tablet footer padding | Left out | Not applicable: mobile toolbar |
| SET-32 | Pinch zoom in pen mode | Left out | Touch gestures not workable in an extension |
| SET-33 | Invert wheel zoom | Not yet | Size S; no command yet |
| SET-34 | Zoom to fit on open | Not yet | Size S; code path exists, setting cut (UX-5) |
| SET-35 | Zoom to fit on resize | Not yet | Size S; no command yet |
| SET-36 | Zoom-to-fit maximum level | Partial | `zoom-cap` covers region navigation only |
| SET-37 | Zoom step | Partial | Select and view gestures: "Wheel zooms" toggle; zoom step is fixed |
| SET-38 | Zoom minimum and maximum | Not yet | Size S; no command yet |
| SET-39 | Max image zoom-in resolution | Left out | Not applicable: fork renderer |
| SET-40 | Pen mode on open (never / mobile / always) | Partial | Pens: "Pen mode" toggles pen mode; no open-in-pen-mode setting |
| SET-41 | Double-tap eraser | Left out | Too deep for an extension: fork touch handling |
| SET-42 | Single-finger panning in pen mode | Left out | Too deep for an extension: fork touch handling |
| SET-43 | Crosshair cursor | Left out | Too deep for an extension: fork |
| SET-44 | Custom pen presets (style) | Partial | Pens: "Pen preset…", "Pen from current style…", "Remove custom pen…" keep up to 12 saved pens; Lines: "Taper stroke…", "Highlighter stroke", "Even-width stroke"; no toolbar slots and no settings dialog |
| SET-45 | Freehand shape options (taper, easing, streamline) | Partial | Lines: "Taper stroke…" fakes taper with pressure; no streamline or easing options (the bundled Excalidraw does not expose them) |
| SET-46 | Grid direction | Left out | Grid lines are drawn by Roam's renderer, not reachable |
| SET-47 | Grid color, dynamic color, opacity | Left out | Grid lines are drawn by Roam's renderer, not reachable |
| SET-48 | Native grid and snap toggles | Left out | Native in Roam: Roam's 0.18.0 |
| SET-49 | Laser color and decay time | Had | presenter laser only (`laser-color`, `laser-decay`) |
| SET-50 | Laser decay length | Not yet | Size S; no command yet |
| SET-51 | Sync element link with text | Had | NAV-1 tokens |
| SET-52 | Second-order links | Partial | "Where is this cited?" and REG-4 |
| SET-53 | Hover preview without Ctrl | Had | `preview-modifier` (0.21.0, inverse) |
| SET-54 | Allow Ctrl-click to open links | Not yet | Size S; no command yet |
| SET-55 | oEmbed title for URLs | Left out | Needs a network fetch |
| SET-56 | Default link target (adjacent pane / main / new tab) | Partial | Links: "Open link" opens in the main window, "Open link in sidebar" in the sidebar; no default-target setting |
| SET-57 | Focus existing tab | Left out | Not applicable: Obsidian tabs |
| SET-58 | Link brackets | Left out | Not applicable: Roam shows brackets |
| SET-59 | Link prefix, URL prefix | Not yet | Size M; overlay glyphs |
| SET-60 | Link opacity | Left out | Low value |
| SET-61 | Parse todo and icons in text | Partial | Part of it exists; detail not recorded |
| SET-62 | Transclusion wrap, default wrap | Not yet | Size S; no command yet |
| SET-63 | Page transclusion character limit | Not yet | Size S; no command yet |
| SET-64 | Remove quote signs in transclusion | Not yet | Size S; no command yet |
| SET-65 | Long-press link open (desktop, mobile) | Left out | Touch gestures not workable in an extension |
| SET-66 | Double-click link opens in view mode | Not yet | Size S; no command yet |
| SET-67 | Drop modifiers (web, local file, internal, 4 categories) | Partial | fixed Shift/Alt mapping, not configurable |
| SET-68 | Link-click modifiers (pane, tab, popout, properties) | Partial | fixed Shift = sidebar, Alt = Compass |
| SET-69 | Hotkey overrides for Obsidian conflicts | Left out | Not applicable in Roam |
| SET-70 | Image type (SVG / PNG) for embeds | Left out | Not applicable: Roam renders its own image |
| SET-71 | Embed toolbar | Partial | crop popover (REF-5) |
| SET-72 | Wikilink, comment, embed type, placeholder, Canvas immersive | Left out | Not applicable: markdown embed syntax |
| SET-73 | Rendering concurrency | Not yet | Size S; low value |
| SET-74 | Cache retention and image/scene cache | Partial | `cache-on-disk`, `cache-limit-mb` (size not days) |
| SET-75 | Purge cache | Had | "Clear crop cache" |
| SET-76 | Purge backups | Partial | snapshots exist; purge command unsure |
| SET-77 | Reuse exported image | Had | "Keep export image" (EXP-9) |
| SET-78 | Preview matches theme | Had | `dark-crops` |
| SET-79 | Default embed width and height | Partial | `figure-height`, `thumb-height` |
| SET-80 | Export defaults persisted (scale, padding, background, theme) | Partial | dialog has no stored defaults or background toggle |
| SET-81 | Embed scene in exported PNG/SVG | Not yet | Size M; no command yet |
| SET-82 | Per-drawing export keys | Not yet | Size M; attributes |
| SET-83 | PDF export (page, orientation, tiling, margin, paper, align) | Partial | print letter/a4/16:9 plus margin only |
| SET-84 | Auto-export (SVG, PNG, light and dark pair, keep in sync) | Partial | one image, on close |
| SET-85 | Legacy auto-export, sync .excalidraw | Left out | Not applicable: file format |
| SET-86 | PDF import (scale, border, frame, gap, columns, lock) | Left out | PDF machinery outside a Roam extension; Roam has its own PDF annotator |
| SET-87 | Embeddable appearance defaults and per-element dialog | Left out | Roam's Excalidraw has no embeddable renderer |
| SET-88 | Markdown-as-image defaults (width, height, font, colors, CSS) | Left out | Needs a note-to-image renderer; note cards cover the use |
| SET-89 | Paste code block as | Partial | Paste: "Paste as code block" makes a monospace text card; no choice of text or image |
| SET-90 | Image deletion preference | Had | fixed: block untouched |
| SET-91 | Font download policy, Google fonts catalogue, setup wizard | Left out | Too deep for an extension: custom font registry |
| SET-92 | Vault and local fonts, CJK packs, favorites | Left out | Too deep for an extension |
| SET-93 | Per-drawing font | Left out | Not applicable: markdown-embed styling |
| SET-94 | Script engine, field suggester, allow JS | Left out | Needs a script engine that runs arbitrary code |
| SET-95 | Autostart and onload scripts | Left out | Needs a script engine that runs arbitrary code |
| SET-96 | Command links (`cmd://`) | Left out | Needs a script engine that runs arbitrary code |
| SET-97 | LaTeX default, preamble | Left out | LaTeX needs a math renderer outside a Roam extension |
| SET-98 | OCR service and key | Left out | OCR needs an external service |
| SET-99 | File-type indicator, live-preview immersive, fade markup, suggestions | Left out | Not applicable: Obsidian editor |
| SET-100 | Linter dummy text, Zotero footnotes, sliding panes, legacy files | Left out | Not applicable in Roam |
| SET-101 | Settings recovery, copy settings, promo | Left out | Not applicable in Roam |
| SET-102 | Per-drawing option storage (attribute child blocks) | Not yet | Size M; foundation for 11, 30, 40, 59, 82, 84 |
| SET-103 | Drawing as crop mask (`mask`) | Not yet | Hard; needs own code |
| SET-104 | Plugin marker, open-md, embed-md keys | Left out | Not applicable: file format |

## View interactions (VIEW)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| VIEW-1 | Cmd/Ctrl-click a text link token opens target | Had | text-links.js, 0.10.0 |
| VIEW-2 | Alt/Shift modifier variants on link click (new pane, split, window) | Partial | Plexus has Alt = Compass and Shift; Roam has sidebar but no pane/window/popout targets |
| VIEW-3 | Configurable modifier map for link click, per action | Not yet | Size M; Plexus fixed map; no settings matrix |
| VIEW-4 | Click on element link (element/group/frame link) navigates in canvas | Had | 0.2.0, hover preview 0.21.0 |
| VIEW-5 | Hover preview of linked note on link hover | Had | hover-preview.js |
| VIEW-6 | Hover preview needs Ctrl option | Partial | Plexus has a setting (0.21.0); only partly matches Ctrl gate semantics, unverified in code |
| VIEW-7 | Link chooser when an element holds several links, with second-order links | Not yet | Size M; no second-order link concept in Plexus |
| VIEW-8 | Long-press on a link opens it (touch/pen) | Not yet | Size S; touch long-press on a link |
| VIEW-9 | Double-click behavior: open link in view mode, disable text editing option | Not yet | Size S; needs interception of Excalidraw dblclick, a plugin-owned setting |
| VIEW-10 | Click on a block-ref word in a text element | Had | 0.32.0 |
| VIEW-11 | Drop internal Roam block/page onto canvas as embed, link or label | Had | drop.js, 0.10.0 (default embed, Alt link, Shift label) |
| VIEW-12 | Drop modifier map is configurable, with hint chip | Partial | modifiers exist, no setting and no chip in drop.js (unverified) |
| VIEW-13 | Drop local file (image, PDF, md) onto canvas | Partial | Roam image drop is native Excalidraw; PDF, note or other file types handled only through Roam upload (unverified) |
| VIEW-14 | Drop web URL onto canvas as link, embed, bookmark or image | Not yet | Size M; no drop gesture for URLs; "Paste URL as link card" covers paste only |
| VIEW-15 | Drag an embedded-note's side drag handle | Left out | Not applicable: Obsidian file explorer drags; Roam equivalent is the block bullet drag (VIEW-11) |
| VIEW-16 | Paste block refs / page refs as live cards | Had | canvas-paste.js, 0.9.0 |
| VIEW-17 | Paste URL becomes embed or link card | Partial | Paste: "Paste URL as link card" makes a plain linked card; no embed, favicon or fetch, and no paste gesture |
| VIEW-18 | Paste code block as embeddable card or Markdown image (setting: ask) | Partial | Paste: "Paste as code block" makes a monospace text card; no image option and no paste gesture |
| VIEW-19 | Paste image and text transclusion helpers | Partial | image paste is native; text-to-image on submit absent |
| VIEW-20 | Embeddable note card on canvas, editable | Had | embeds.js, 0.3.0/0.5.0, note cards 0.9.0 |
| VIEW-21 | Embeddable card header menu (open, zoom, color, transparent, interaction lock) | Partial | Plexus embeds have an editing lock and fit; menu coverage is smaller |
| VIEW-22 | Website / YouTube / Vimeo embeddable with start time | Left out | Roam's Excalidraw has no embeddable renderer |
| VIEW-23 | PDF page embed with crop, bookmark and capture | Left out | Needs a PDF renderer; Roam has its own PDF annotator |
| VIEW-24 | Markdown-as-image (note rendered to SVG on canvas) | Not yet | Size L; side-panel editor, image reference round-trip |
| VIEW-25 | Raw vs parsed text mode toggle for a text element | Not yet | Size M; Plexus text elements are literal, links are tokenised only for click |
| VIEW-26 | Text element with link syntax shows resolved label | Partial | 0.32.0 block-ref words; page ref display is labels (refdisplay.js), no on-canvas live resolve for arbitrary text |
| VIEW-27 | Image-reference link: `#^group`, `#^area`, `#^frame`, `#^clippedframe` | Partial | region refs cover area and frame crops; no group or clipped-frame forms |
| VIEW-28 | Image width and size suffixes, padding on embedded drawing | Partial | padding exists in region embeds (override.pad); no `/WxH` grammar |
| VIEW-29 | PDF rect and rotation reference grammar | Left out | Needs a PDF renderer |
| VIEW-30 | Drawing embed in a note: click to open, long-press and double-click variants | Partial | Plexus embeds open on click/menu; only click path |
| VIEW-31 | Drawing embed toolbar (open, frame picker, padding slider, fullscreen, copy) | Partial | Plexus has region/crop popover and hover crop; no frame picker or padding slider in note embeds |
| VIEW-32 | Drag-resize embed that rewrites the embed link | Not yet | Size M; Roam has no embed-link syntax to rewrite; would persist in block props |
| VIEW-33 | Fullscreen preview of a drawing embed with PNG upgrade | Not yet | Size M; Roam native fullscreen icon exists on its own embed; Plexus embeds have none |
| VIEW-34 | Frame thumbnails and the marker-frame UI | Partial | frame-list.js 0.30.0; thumbnails only |
| VIEW-35 | Minimap | Had | minimap.js 0.23.0 |
| VIEW-36 | Zoom to fit on open, max zoom level, search | Left out | Native in Roam: Excalidraw native |
| VIEW-37 | Theme following (dark/light) of the drawing | Had | 0.16.0 |
| VIEW-38 | Per-image dark-mode invert | Partial | Images: "Invert image colours" swaps pixels once; no theme-following flag |
| VIEW-39 | LaTeX equation images on canvas | Left out | LaTeX needs a math renderer outside a Roam extension |
| VIEW-40 | Visual Resources panel (drop folders of images) | Left out | Not applicable: Obsidian vault file browser; Roam equivalent is the insert picker (0.26.0) |
| VIEW-41 | Image embed inserted from file chooser | Had | insert-picker.js / image-insert.js 0.26.0 |
| VIEW-42 | Link clipboard: copy element link | Left out | Native in Roam: native copyElementLink |
| VIEW-43 | Convert text to note card | Had | note-tool.js |
| VIEW-44 | URL image to local file | Left out | Not applicable: Roam uploads are native |
| VIEW-45 | onLinkClick / onLinkHover / onPaste / onDrop script hooks | Partial | RoamPlexus.addEventListener: change, scene, paste, drop, link-click; only link-click is cancelable |
| VIEW-46 | Drawing preview in notes rendered as image (reading and live preview) | Partial | Plexus embeds are live drawing overlays, not static SVG/PNG; no export-image-per-embed setting |
| VIEW-47 | Cmd-click on an image to open a drawing from the image | Not yet | Size S; tie-in to VIEW-31 |

## View interactions, rest (VIEWB)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| VIEWB-1 | Part refs: area, group, frame, clippedframe | Partial | area and rect are regions (0.x); frame refs open present-from-here; clippedframe (frame cropped to its contents) missing |
| VIEWB-2 | taskbone part ref | Left out | Not applicable: Obsidian Taskbone integration only |
| VIEWB-3 | as-image ref: block or section text rendered as an image | Partial | note card (hotkey N) and live block embeds exist; no "this block ref as picture" switch |
| VIEWB-4 | Padding suffix on a part ref | Had | `pad=` on regions; "Plexus: Card padding..." 0..48 |
| VIEWB-5 | Size tokens WxH and style in the embed alias | Partial | Roam has card size s/m/l and align, no pixel size |
| VIEWB-6 | Anchor at original size (100% suffix) | Not yet | Size S; no size suffix on region refs |
| VIEWB-7 | PNG vs SVG output and width-based scale tiers | Partial | unsure: host cache picks the render; no tier by display width confirmed |
| VIEWB-8 | Quick-preview reuse and persistent image cache with retention | Had | cache commands in the command list; retention setting unverified |
| VIEWB-9 | Theme follows app; per-drawing dark export override | Partial | `host/theme.js` follows Roam; per-region/per-drawing override missing |
| VIEWB-10 | Re-render on source change, debounce, stale-render guard | Had | `region-sync.js`; README "embed labels follow the source block" |
| VIEWB-11 | Text refs render as normal markdown | Left out | Native in Roam: block refs |
| VIEWB-12 | Table-cell and Live Preview source-token mapping | Left out | Not applicable: CodeMirror editor only |
| VIEWB-13 | Preview lightbox: zoom 0.25..8, wheel, pan, pinch, keys, read-only, movable window | Not yet | Size M; click opens the editable drawing, not a viewer |
| VIEWB-14 | Lightbox modifier-click opens the drawing | Had | click opens zoomed with spotlight, Shift-click sidebar |
| VIEWB-15 | Hover image preview popover | Had | `hover-preview.js`, Ctrl/Cmd option |
| VIEWB-16 | Embed toolbar with on/off setting | Partial | same actions sit in the ref context menu; no hover toolbar |
| VIEWB-17 | Open-action modifier map with tooltip | Partial | click, Shift, Alt exist; no tooltip legend |
| VIEWB-18 | Long-press (500 ms, 10 px) and double-click open | Not yet | Size S; touch path |
| VIEWB-19 | Frame picker on an existing embed | Not yet | Size S; no command yet |
| VIEWB-20 | Padding slider with live overlay | Partial | prompt, no live preview |
| VIEWB-21 | Edit embed syntax from toolbar | Left out | Native in Roam: edit the block text |
| VIEWB-22 | Drag and keyboard resize handle writing the size | Not yet | Size M; no command yet |
| VIEWB-23 | Each embed edit is one undo step | Left out | Native in Roam: block undo |
| VIEWB-24 | Image-element config dialog: view (default, scene, current, named frame), padding, anchor | Not yet | Size M; for a picture of another drawing placed on a canvas |
| VIEWB-25 | "All copies or only this" prompt on that dialog | Not yet | Size S; depends on 24 |
| VIEWB-26 | Frame thumbnail property, set and clear | Not yet | Size M; no command yet |
| VIEWB-27 | Thumbnail rename policy (unset, always, ask, never) | Not yet | Size S; depends on 26 |
| VIEWB-28 | Frame navigator fuzzy modal | Partial | Frames: "Go to frame…" picks from a word-matched, ranked list; not a fuzzy match |
| VIEWB-29 | Paste Excalidraw clipboard into editor as link or text | Partial | text paste ships (one bullet per line); link form missing |
| VIEWB-30 | `[[` suggester: file, alias, new-page modes | Had | `link-suggest.js` page search with create row |
| VIEWB-31 | Heading and block modes, auto block id | Had | block search; Roam uids need no id |
| VIEWB-32 | Frame, clippedframe and tag modes | Partial | tag (`#`) mode ships; frame and region picking in the suggester does not |
| VIEWB-33 | Recent-first, alias kept, `[` wraps selection, Enter/Tab/click | Partial | recent items ship; selection wrap unsure |
| VIEWB-34 | Ontology completion (K-Plex) | Left out | Not applicable: another Obsidian plugin |
| VIEWB-35 | Prompt library: input, suggester, multi-option with remember toggle | Partial | caption prompt and command list; no "remember my choice" |
| VIEWB-36 | LaTeX prompt and render | Left out | LaTeX needs a math renderer outside a Roam extension |
| VIEWB-37 | Text link syntaxes: page alias, url alias, transclusion with wrap, tag | Partial | page, tag, block refs open; markdown url alias and wrap length unsure |
| VIEWB-38 | First link becomes element link; several links get a chooser | Had | link chooser on Cmd-click |
| VIEWB-39 | Link prefix icons and bracket display | Not yet | Size S; no command yet |
| VIEWB-40 | Text parse options: checkbox, quote removal, char limit, comment strip | Not yet | Size S; no command yet |
| VIEWB-41 | Raw, parsed, locked text mode | Left out | Not applicable: Roam block text is the source and labels follow it |
| VIEWB-42 | Markdown-as-image core | Had | note card, live block embeds |
| VIEWB-43 | Per-element markdown style: font, color, border, CSS, width, padding | Partial | card size, bare, padding only |
| VIEWB-44 | Side-panel markdown editor | Had | embeds edit mode, one live block editor per anchor |
| VIEWB-45 | Convert markdown image to or from embeddable | Left out | Not applicable: no embeddable renderer in Roam 0.18 |
| VIEWB-46 | Extract markdown image to a note | Not yet | Size S; no command yet |
| VIEWB-47 | Crop and mask image (mask shapes, alpha result) | Not yet | Size M; rect crop ships, mask shapes do not |
| VIEWB-48 | Crop and mask a PDF page | Left out | Needs a PDF renderer |
| VIEWB-49 | Crop/annotate file naming settings | Left out | Not applicable: files |
| VIEWB-50 | Raster and SVG load, SVG color map | Partial | colorMap missing |
| VIEWB-51 | Nested drawings as images | Had | region refs across drawings |
| VIEWB-52 | Notes rendered as images | Had | block embeds |
| VIEWB-53 | PDF page as image with `rect=` crop and rotation, cache | Left out | Needs a PDF renderer |
| VIEWB-54 | External http/ftp/file image links | Partial | unsure: `image-source.js` not read |
| VIEWB-55 | Recursion guard for self-embedding | Partial | unsure |
| VIEWB-56 | Dark/light variants and invert-in-dark flag per image | Partial | Images: "Invert image colours" swaps pixels once; no per-image dark and light variants |
| VIEWB-57 | Per-drawing export settings (transparent, dark, padding, PNG scale, embed scene) | Not yet | Size M; no command yet |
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
| SCR-05 | Pin scripts to the Excalidraw toolbar (per-script icon, grouped by folder) | Not yet | Size M; Let the user pin any command to the Plexus toolbar |
| SCR-06 | Each script is a command "(Script) name" with assignable hotkey | Partial | Plexus has defaults and a Shortcuts list; no per-command user binding |
| SCR-07 | Per-script settings in plugin settings (value, description, dropdown, hidden) | Partial | Needed by ~25 ports below; no per-command settings UI yet |
| SCR-08 | Prompt and picker utilities (`inputPrompt`, `suggester`) | Shipped | Shared form and picker prompts used by every command pack |
| SCR-09 | Startup script + hooks (unload, mode change, link hover/click, drop, paste, file open/create, canvas color) | Left out | Needs a script engine that runs arbitrary code |
| SCR-10 | Per-drawing `excalidraw-onload-script` | Left out | Needs a script engine that runs arbitrary code |
| SCR-11 | Autostart permission list ("Autostart scripts" command) | Left out | Not applicable: Only exists because scripts are user code |
| SCR-12 | Sidepanel tabs hosting a script's UI | Not yet | Size L; Prerequisite for SCR-60, 61, 62, 63, 64 and others; see detail |
| SCR-13 | Selected-element action providers (extra action on selection, e.g. "Edit slideshow") | Not yet | Size M; PARKED UX-11 (mini toolbar) is the same surface |
| SCR-14 | Icon Library command routes to native panel when stock script | Left out | Not applicable: Obsidian plugin internals |
| SCR-15 | `cmd://` command links | Left out | Not applicable: Obsidian command ids |
| SCR-16 | Compiled script cache | Left out | Not applicable: Engine internal |
| SCR-17 | Contributor/AI docs (`ScriptSupportPlan`, AITrainingData) | Left out | Not applicable: Developer docs |
| SCR-18 | Execution sources (manual, startup, view-autostart, sidepanel restore) and `registerCleanup` | Left out | Not applicable: Script lifecycle only |
| SCR-19 | Mindmap Builder: add child / sibling / previous sibling, add-and-follow variants | Partial | Tab child and "+" button exist; sibling-before and follow variants unsure |
| SCR-20 | Mindmap Builder: growth modes (Radial, Right, Left, Right-Left, Up, Down, Up-Down) | Partial | Plexus has Right, Both sides, Org chart (down), Cause, Fishbone, Flow; Radial, Left, Up, Up-Down missing |
| SCR-21 | Mindmap Builder: Layout Configuration modal (spacing, radial, directional, vertical, visual, manual) | Not yet | Size M; Plexus has no tunables |
| SCR-22 | Mindmap Builder: map presets (save, apply, delete) | Not yet | Size S; Depends on SCR-21 |
| SCR-23 | Mindmap Builder | Partial | Node shape, connector and palette cycle exist; the rest missing |
| SCR-24 | Mindmap Builder: multicolor branches and custom palette | Partial | Palette cycle and tag colors exist; custom list and random order missing |
| SCR-25 | Mindmap Builder: subtree boundaries (Alt+Shift+B) | Not yet | Size M; Smoothed outline around a subtree |
| SCR-26 | Mindmap Builder: submaps (additional roots, Alt+J) | Shipped | Command list: "Submap from link" |
| SCR-27 | Mindmap Builder: cross-links between nodes + ontology arrow label | Partial | Block-ref dashed lines (cap 12) exist; free cross-links and labels not |
| SCR-28 | Mindmap Builder: box/unbox node, group/ungroup branch | Not yet | Size S; no command yet |
| SCR-29 | Mindmap Builder: task checkbox, calendar/priority dialog | Partial | Checkbox shipped (Alt+Enter); no date/priority dialog |
| SCR-30 | Mindmap Builder: Mermaid mindmap paste and copy | Not yet | Size S; Plexus has flowchart Mermaid only |
| SCR-31 | Mindmap Builder: import outline from headings of a linked file | Had | Outline is the source of truth (MM-*); Paste outline as child blocks |
| SCR-32 | Mindmap Builder: copy / cut / paste subtree (Alt+C/X/V) | Partial | Paste outline cap 40 exists; no subtree cut/copy as map |
| SCR-33 | Mindmap Builder: keyboard navigation (Alt+arrows, +zoom, +focus) | Partial | Shift+Tab parent and Ctrl/Cmd+Alt+Arrow centre exist |
| SCR-34 | Mindmap Builder: fold (Alt+1/2/3), fold badge | Partial | Fold badge shipped; fold-level and recursive folds unsure |
| SCR-35 | Mindmap Builder: pin/unpin node | Had | Cmd/Ctrl-drag pin |
| SCR-36 | Mindmap Builder: reorder and promote/demote (Mod+arrows) | Had | Alt+Shift+Up/Down reorder, drag reparent |
| SCR-37 | Mindmap Builder: auto-layout toggle (manual mode), rearrange (Alt+R) | Partial | Pins give manual placement; global toggle missing |
| SCR-38 | Mindmap Builder: cycle zoom (Alt+Z), focus node (Alt+F), preferred zoom level | Partial | Centre-view and focus mode exist; zoom-level cycle missing |
| SCR-39 | Mindmap Builder: docked/floating input box, hide-and-dock | Partial | Inline edit and "+" exist; no persistent input panel |
| SCR-40 | Mindmap Builder: hotkey scopes and customization | Partial | Shortcuts list; no user rebinding |
| SCR-41 | Mindmap Builder: embed vs link toggle (Alt+E), LaTeX and local-image nodes | Partial | Embed page/block exists; LaTeX rejected (EMB-10) |
| SCR-42 | Mindmap Builder: undo/redo | Left out | Native in Roam: Excalidraw history |
| SCR-43 | Mindmap Builder: `MindMapBuilderAPI` | Partial | `window.RoamPlexus` API v7 covers build/commit/open; no per-node actions |
| SCR-44 | Mindmap connector (right/down stub lines) | Not yet | Size S; Superseded by SCR-20 but still a standalone selection tool |
| SCR-45 | Mindmap format (pandoralink, left-to-right curved) | Had | Right layout with curved connectors |
| SCR-46 | Slideshow: frame deck, sorter, include/exclude, reorder | Partial | Frames as slides and Frame list shipped; sorter with exclude toggle not |
| SCR-47 | Slideshow: line/arrow path presentations (named, multiple) | Not yet | Size M; no command yet |
| SCR-48 | Slideshow: build effects (Appear, Fade, Slide in, Zoom in; timing; triggers) | Partial | PRES-7 builds hide later steps only |
| SCR-49 | Slideshow: presenter notes (N) | Had | Notes pane |
| SCR-50 | Slideshow: presenter view in popout window with next-state preview | Left out | Popup windows are blocked in the browser |
| SCR-51 | Slideshow: PDF print and handouts (notes layouts, page ranges, themes) | Partial | "Print frames…" has size/margin only |
| SCR-52 | Slideshow: export frame slides to Markdown | Partial | "Drawing to outline…" writes frames as headings; notes and order not |
| SCR-53 | Slideshow: launch modes (Start/Resume/Current, Fullscreen/Windowed, Slides only/With notes) and modifier-key launches | Partial | Present from here exists; resume and windowed unsure |
| SCR-54 | Slideshow: presentation keys (E, F, Home, End, Space, Backspace, Escape) | Partial | Arrows and progress bar exist; E/F/Home/End unsure |
| SCR-55 | Slideshow: settings (transition timing, edit zoom, fade level, print/presentation dimensions, max zoom) | Partial | Part of it exists; detail not recorded |
| SCR-56 | Slideshow: slide picker "Title (current/total)" | Had | Frame list |
| SCR-57 | Slideshow: auto-advance and slide timers | Not yet | Size M; timed steps, with SCR-48 |
| SCR-58 | Image Occlusion: reveal-on-click masks over image | Had | REF-16 |
| SCR-59 | Image Occlusion: card generation (Hide One/Hide All Guess One, masked exports, templated card files, delete cards) | Partial | Roam analog: flashcard blocks with `#card` and an image child per mask |
| SCR-60 | Printable Layout Wizard | Partial | See detail; frame-builder and page-range are missing |
| SCR-61 | Deconstruct selection into new drawing | Not yet | Size M; a no-image variant is feasible |
| SCR-62 | Auto Layout (ELK) | Not yet | Size L; own layout code, no elkjs |
| SCR-63 | Boolean Operations (union, intersect, difference, xor) | Not yet | Size L; needs own polygon clipping |
| SCR-64 | Palette Loader | Left out | Custom picker palette exists only in the fork |
| SCR-65 | Color Scheme Manager | Partial | Style: "Adjust colours…"; no named schemes |
| SCR-66 | Shade Master | Shipped | Style: "Adjust colours…" (hue, saturation, lightness, opacity) |
| SCR-67 | Text Aura | Shipped | Text: "Text outline…" |
| SCR-68 | Text Arch | Shipped | Text: "Text on arc…" |
| SCR-69 | Text to Path | Shipped | Text: "Text along line" |
| SCR-70 | Scribble Helper | Not yet | Size M; needs a live check on Roam mobile |
| SCR-71 | ExcaliAI | Left out | AI features need provider keys; not in core |
| SCR-72 | OCR | Left out | OCR needs an external service |
| SCR-73 | Full-Year Calendar Generator | Shipped | Generate: "Year calendar…" |
| SCR-74 | Linear Calendar Generator | Shipped | Generate: "Linear calendar…" |
| SCR-75 | Excalidraw Writing Machine | Partial | "Drawing to outline…" covers the tree; no fork heading levels or template |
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
| SCR-130 | Palm Guard | Not yet | Size M; no command yet |
| SCR-131 | Comicbook Callout Editor | Not yet | Size L; Panel plus geometry generation |
| SCR-132 | Comic Strip Director | Left out | Content packs are external and commercial |
| SCR-133 | ExcaliMath (formula tab) | Left out | LaTeX needs a math renderer outside a Roam extension |
| SCR-134 | ExcaliMath (graph plotter tab) | Shipped | Generate: "Plot function…" |
| SCR-135 | Icon Library | Partial | "Insert image or drawing…" lists this page; no vault-wide library with search |
| SCR-136 | LayerManager | Not yet | Size L; Layers tree panel |
| SCR-137 | Capture Note | Partial | "Turn into page" and Embed exist; no note-type rules |
| SCR-138 | Excalidraw Collaboration Frame | Left out | Roam's Excalidraw has no embeddable renderer |
| SCR-139 | Hardware Eraser Support / Auto Draw for Pen | Left out | Behaviour unconfirmed; nothing to port |
| SCR-140 | Reset LaTeX Size | Left out | LaTeX needs a math renderer outside a Roam extension |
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
| API-01 | Style state: stroke, background, angle, fill, stroke width/style, roughness, opacity, roundness, font family/size, text align, vertical align, arrowheads | Partial | `build({style})` keeps 7 of 15 keys; missing angle, strokeStyle, opacity, roundness, textAlign, verticalAlign, arrowheads |
| API-02 | Numeric style setters (`setFillStyle`, `setStrokeStyle`, `setStrokeSharpness`, `setFontFamily`, `setTheme`) and `setStyle` | Not yet | Size S; builder has `style(patch)` only |
| API-03 | Canvas state for generated drawings and exports (theme, background colour, grid size) | Not yet | Size S; `scene.exportSvg` takes no theme or background |
| API-04 | `clear()` / `reset()` the staging workbench | Had | `build()` returns a fresh builder; sealed after `commit` |
| API-05 | Rectangle, diamond, ellipse | Had | `build().rect/ellipse/diamond` (0.31-0.33) |
| API-06 | Text with wrap width, fixed size, alignment, boxing (box, blob, ellipse, diamond) and box padding | Partial | `text` and `box` exist; no wrap/align/padding/shape choice beyond rect, ellipse, diamond |
| API-07 | Blob: closed hand-wobbled freeform outline | Not yet | Size S; pure point generator plus a line |
| API-08 | Sticky note with fitted label and size/format options | Partial | "Sticky note" command (AUTH-6) shipped; no builder or API method |
| API-09 | Frame (name) and add elements to frame | Had | `build().frame(x,y,w,h,{name,children})` |
| API-10 | Line through points | Had | `build().line` |
| API-11 | Arrow through free points, with 8 arrowhead kinds and optional bound ends | Partial | `arrow(a,b)` needs two elements; no free-point arrow; head kinds limited |
| API-12 | Connect two objects: chosen sides, break points, padding, arrowheads | Partial | bound arrows only; no side choice, no waypoints, fixed 4 px gap |
| API-13 | Label on a line or arrow | Partial | `arrow(..., {label})` yes; plain line no |
| API-14 | Group elements (`addToGroup`) | Partial | px_apply accepts groupIds on add and update; no builder method |
| API-15 | Image element from vault file, URL, data URL, PDF page/rect, with scale and 100% anchor, colour map | Partial | "Insert image or drawing…" command (AUTH-14); `scene.add` rejects images; no API |
| API-16 | Embeddable of a vault note | Partial | "Embed page or block…" command shipped; no builder method |
| API-17 | Website embeddable / iframe | Left out | Roam's Excalidraw has no embeddable renderer |
| API-18 | Mermaid text to native elements (`addMermaid`) | Partial | EXP-6 imports flowchart only; see EXT-07 |
| API-19 | LaTeX element (`addLaTex`, `tex2dataURL`) | Left out | LaTeX needs a math renderer outside a Roam extension |
| API-20 | Lucide icon as grouped editable shapes (`addLucideIcon`) | Partial | Import: "Insert icon…" command; no API method |
| API-21 | SVG string to editable native geometry and text (`importSVG`) | Partial | Import: "Import SVG…" command; no API method |
| API-22 | Back-of-card note on a drawing | Had | "New note card" (0.2x) and note cards on the canvas |
| API-23 | Copy view elements into staging, edit, put back (cursor reposition, save, new elements on top or bottom, restore) | Partial | `scene.update/add/remove`; no cursor reposition, no z choice |
| API-24 | Merge keys into element `customData`, keeping existing keys | Had | `scene.update` merges `customData`, plexus sub-object too |
| API-25 | Clone elements (or clipboard JSON) with remapped ids, bindings, groups, containers | Not yet | Size S; needed by templates, nest, paste tools |
| API-26 | Bound text lookup (`getBoundTextElement`) and new-id generator | Not yet | Size S; trivial |
| API-27 | Text sizing: `measureText`, `wrapText`, `refreshTextElementSize` | Not yet | Size S; internal `measure` and `wrapLines` exist, not exposed |
| API-28 | Delete elements | Had | `scene.remove` behind the shrink guard |
| API-29 | Move element to z-index | Not yet | Size S; `update` forbids `index`; native menu does z-order by hand |
| API-30 | Line to freedraw, freedraw to line, concatenate open lines | Shipped | Lines: "Freehand to line…", "Line to freehand", "Join lines" |
| API-31 | Original image size and reset aspect ratio | Partial | Images: "Image to original size", "Restore image proportions"; no API method |
| API-32 | SVG image colour maps (read, derive, apply per image) | Left out | Needs a custom image renderer step |
| API-33 | Geometry helpers: bounding box, maximum groups, largest element, line/element intersection, common group, same-group, elements in frame | Not yet | Size S; `commonBounds`, `framesIn` internal only |
| API-34 | Elements in or intersecting an area (margin, marker frames, bound elements) | Not yet | Size S; region area crops compute this internally |
| API-35 | Target view and raw Excalidraw API handle | Had | `whenOpen(uid)` and `scene(uid)`; raw handle deliberately withheld |
| API-36 | Read view elements and selected elements (with or without frame children) | Partial | `elements()`, `appState().selectedElementIds`; no selected-elements helper |
| API-37 | Select elements by element or id | Had | `scene.select` |
| API-38 | Zoom to elements (select flag, margin) and zoom to fit | Partial | `scene.zoomTo(ids)` only |
| API-39 | Raw scene update (elements, appState, files) | Partial | guarded `add/update/remove` by design; no raw replace |
| API-40 | Full screen, view mode toggle, zen | Left out | Native in Roam: canvas menu (`phase6-contract.md:59`) |
| API-41 | Pointer position and viewport centre in scene coordinates | Not yet | Size S; `viewportToScene` internal |
| API-42 | Clear view dirty marker | Left out | Not applicable: Obsidian file save model; Roam autosaves |
| API-43 | Create a drawing: name, folder, template, frontmatter, plaintext, open in new pane | Partial | `create({pageUid,parentUid,title})`; template and initial elements missing |
| API-44 | Vault path and folder helpers (`checkAndCreateFolder`, `getNewUniqueFilepath`, `getDrawingFilePath`, `splitFolderAndFilename`, attachment path, `isExcalidrawFile`, mask check) | Left out | Not applicable: vault files; Roam has pages and uids |
| API-45 | List template files | Not yet | Size S; templates exist (command); no API list |
| API-46 | List embedded images and their file for an element or file id | Not yet | Size S; no API |
| API-47 | Read a closed drawing's elements (`getSceneFromFile`) | Not yet | Size S; `host.drawing(uid)` exists; only `linksOf/framesOf` use it |
| API-48 | Put elements on the clipboard (`toClipboard`) | Partial | Export scene JSON (EXP-4); no clipboard API |
| API-49 | Pane, leaf and new-file prompt helpers (`getLeaf`, `newFilePrompt`, `openFileInNewOrAdjacentLeaf`, `toggleViewMode`) | Left out | Not applicable: Obsidian workspace |
| API-50 | Parse drawing text with transclusion and link prefixes (`parseText`) | Left out | Not applicable: Obsidian text pipeline; EMB-7 covers block-ref text |
| API-51 | Compression, data-URL and code-block utilities | Left out | Not applicable: LZ format and Obsidian markdown |
| API-52 | SVG of workbench, template or view | Partial | `scene.exportSvg(ids)` on the open drawing only |
| API-53 | PNG and base64 PNG (`createPNG`, `createPNGBase64`, `createViewPNG` with scale) | Partial | Export dialog (EXP-2) does it by hand; no API |
| API-54 | Export a scene rectangle (`exportArea`: margin, marker frames, bound elements) | Partial | region crops are area exports; no API parameter |
| API-55 | Render a Markdown drawing embed (wiki or image link, frame/region refs, size, SVG/PNG, asset resolver) | Partial | `thumbnail(uid)` cache; no ref-string renderer |
| API-56 | PDF from SVGs (`createPDF`, `getPagePDFDimensions`: scale, margin, alignment, background) | Partial | "Print frames…" via browser print; letter, a4, 16:9; no API |
| API-57 | Export settings and embedded-files loader objects | Left out | Not applicable: Obsidian loader types |
| API-58 | Colour conversions: hex, rgb, hsl, colour name | Not yet | Size S; contrast pick only (AUTH-13) |
| API-59 | ColorMaster object (`getCM`): lighten, darken, mix, alpha, contrast | Not yet | Size M; write a small own colour module |
| API-60 | Colour palettes for canvas, element fill, stroke (`getViewColorPalette`) and anchored colour picker (`showColorPicker`) | Not yet | Size M; Roam's native picker is not callable |
| API-61 | Hook: scene changed, with app-state key filter and element tracking | Partial | `scene` event carries uid and count only |
| API-62 | Hook: view closed | Had | `editor-close` |
| API-63 | Hook: file opened, runs before the onload script | Had | `editor-open` |
| API-64 | Hook: file created | Partial | `change {kind:"drawing"}` after `create`; no create event |
| API-65 | Hook: view mode changed | Not yet | Size S; no command yet |
| API-66 | Hook: link hover, can veto native hover | Not yet | Size S; no command yet |
| API-67 | Hook: link click, can veto native navigation | Had | cancelable `link-click` |
| API-68 | Hook: drop, can take over | Partial | `drop` event is not cancelable |
| API-69 | Hook: paste, can take over | Partial | `paste` event is not cancelable |
| API-70 | Hook: canvas colour changed | Not yet | Size S; no command yet |
| API-71 | Hook: image file path on paste | Left out | Not applicable: vault attachment naming |
| API-72 | Hook: export file path (export, move, delete) | Left out | Not applicable: vault export files |
| API-73 | Hook: override autoexport config on save | Left out | Not applicable: file autoexport; EXP-9 keep-image has no hook |
| API-74 | Hook: rewrite internal links in exported SVG | Left out | Not applicable: Obsidian link form |
| API-75 | Per-view hook server registration | Left out | Not applicable: one editor at a time in Roam |
| API-76 | Cleanup registry (`registerCleanup`), `destroy` | Had | listener closers; `onDispose` |
| API-77 | Sidepanel tabs for scripts (create, title, content, persist, toggle, restore skip, leaf access) | Not yet | Size M; right sidebar exists; no panel host API |
| API-78 | Element action provider: buttons over the selected element | Left out | No mini toolbar host in Roam |
| API-79 | Prompt and suggester dialogs for scripts | Left out | Needs a script engine that runs arbitrary code |
| API-80 | Inline link/tag suggester on an input | Partial | UX-8 inside Plexus inputs; not exposed |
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
| API-92 | Self-describing API: `help(target)`, `spec()`, `listMethods()`, per-method `validate(args)`, error codes | Partial | `help()`, `spec()`, `validate(name,value)` for three names only |
| API-93 | Event listener registration | Had | `addEventListener/removeEventListener`, 7 events |
| API-94 | Minimum version check | Had | `apiVersion`, `validate("apiVersion")` |
| API-95 | MindMap Builder scripting API (introspection, nodes, markdown import/export, config, role-based ids) | Partial | outline blocks are the data (native to Roam MCP); layout and config not callable |
| API-96 | Per-drawing frontmatter keys | Left out | Not applicable: belongs to settings slice; no frontmatter in Roam |
| API-97 | Startup timing, URL audit, release notes helpers | Left out | Not applicable: "Copy diagnostics" (DATA-4) covers the useful part |
| CLI-01 | `help`: list commands and workflow | Partial | Tool Hub shows tool list and guide; no workflow text for write tools |
| CLI-02 | `status`: readiness, version, capabilities, optional components | Not yet | Size S; a status tool from isAvailable() and spec() |
| CLI-03 | `schema action=`: JSON schema, side effects and runnable example per command | Partial | extension tools carry JSON-schema `parameters`; no examples field |
| CLI-04 | `api surface=ea or lib`: search API docs and the supported Excalidraw lib subset | Not yet | Size S; `spec()` lists method names only |
| CLI-05 | `skill`: portable instructions; "Show CLI and agent instructions" command | Shipped | Agent: "Agent instructions"; Tool Hub guide |
| CLI-06 | `list`: drawing paths by folder, paged | Shipped | px_list_drawings |
| CLI-07 | `read`: summary, elements (50 per page, max 200), ids filter, selected only, pinned revision | Partial | px_read_scene: selectionOnly, revision, truncation flag; no paging or id filter |
| CLI-08 | `read detail=images`: image inventory, MIME, load state, sizes, labels, tags | Not yet | Size M; needs image element and asset facts from Roam files |
| CLI-09 | `open`: explicit view, returns view id | Partial | `open`, `whenOpen`; no tool |
| CLI-10 | `create`: exact new path, template, skeleton batch, icons, id map | Not yet | Size M; `px_create_drawing`; builder holds the skeleton |
| CLI-11 | Skeleton types: rectangle, ellipse, diamond, text, arrow, line, frame, stickynote; labels, bindings, children, polygon, point limits | Partial | builder covers most; sticky and polygon missing |
| CLI-12 | `apply` add: append a skeleton batch | Shipped | px_apply op add |
| CLI-13 | `apply` update: x, y, size, angle, colours, fill, stroke, roughness, opacity, locked, link, text and font fields | Shipped | px_apply op update |
| CLI-14 | `apply` delete: tombstones, binding cleanup, frame children delete or detach | Shipped | px_apply op delete; bindings dropped, no detach mode |
| CLI-15 | `apply` connect: arrow between two existing elements by side | Partial | px_apply add arrow with start and end element ids only (no x, y or points); the ends sit at the nearest outline points, with no choice of side |
| CLI-16 | `apply` group and ungroup | Partial | px_apply sets groupIds on add and update; no group or ungroup op |
| CLI-17 | `apply` image: place an image or another drawing, scale and anchor | Not yet | Size M; needs API-15 |
| CLI-18 | `apply` imageMetadata: label and tags on an image | Not yet | Size S; `customData.plexus` merge |
| CLI-19 | `apply` latex | Left out | LaTeX needs a math renderer outside a Roam extension |
| CLI-20 | `icons` discovery and `apply` lucide with group map | Partial | Import: "Insert icon…" for people; no agent op |
| CLI-21 | `export` SVG or PNG to a path: theme, padding 0-200, scale, area, selection, live or disk | Partial | px_export_image: PNG of the saved drawing or SVG of the open one; no theme, padding or area |
| CLI-22 | Export `imagePolicy`: per-image original, thumbnail or placeholder, rules, labels, size and byte budgets, receipt | Not yet | Size L; needed for image-heavy drawings and agent token cost |
| CLI-23 | `selection`: handoff packet of selected ids and bound labels, bounds, revision; "Copy selected elements for agent" | Shipped | px_get_selection; Agent: "Copy selection for agent" |
| CLI-24 | `script`: run a trusted local script once with JSON input | Left out | Needs a script engine that runs arbitrary code; px_apply replaces it |
| CLI-25 | `result`: look up a receipt by request id | Partial | A repeated requestId replays the first receipt; no lookup tool |
| CLI-26 | Response envelope: apiVersion, session, status, ok, mutation, persistence, warnings, target, revision, error with code and recovery | Partial | Results carry ok, revision and error; no apiVersion or session fields |
| CLI-27 | Revision model: opaque scene revision, `expectedRevision` on writes, `STALE_REVISION`, paging pinned to a revision | Shipped | px_apply expectedRevision; stale returns the current revision and writes nothing |
| CLI-28 | Request ids and idempotent replay | Shipped | px_apply requestId replays the first receipt; different ops under one id are refused |
| CLI-29 | Per-target lock: `BUSY`, retry rule when refused before execution | Not yet | Size S; one editor at a time already; `whenOpen` returns `Busy opening` |
| CLI-30 | Persistence receipt: `saved`, `unsaved`, `unknown`; mutation `applied`, `not-applied`, `unknown` | Not yet | Size M; read props back after write |
| CLI-31 | Stage whole edit, recheck identity and scene, publish once, one undo step | Shipped | px_apply is one guarded write and one undo step |
| CLI-32 | Limits: 2 MiB input | Partial | px_apply allows at most 500 ops; other limits not set |
| CLI-33 | Path and target safety | Partial | uid is exact; no tool refuses "active drawing" guessing |
| CLI-34 | Stable error codes with recovery text and no payload leak | Not yet | Size S; list of 17 codes in source |
| CLI-35 | Safety net before bulk writes | Had | write guard, "before Build" snapshot, ring restore (0.2x) |
| CLI-36 | In-process `ea.executeCLI(request)` | Not yet | Size S; `RoamPlexus.execute(request)` sharing the tool dispatcher |
| CLI-37 | Native transport: `obsidian vault=... plugin:command`, input file or inline json | Left out | Not applicable: Roam MCP `call_extension_tool` is the transport |
| CLI-38 | Agent skill rules | Partial | Tool Hub guide for the px_ tools; no full rule set |
| CLI-39 | `doctor`: read-only readiness report | Not yet | Size S; same as `px_status` |
| CLI-40 | Client helpers: unique ids, paged read-all with restart on changed revision, receipt recovery, private state dir | Left out | Not applicable: agent keeps its own state; Plexus forbids a shadow database |
| CLI-41 | Layout helpers | Not yet | Size M; `px_check_layout` |
| CLI-42 | Scene validator: missing ids, out of canvas, text overflow, unexpected overlap, unmeasured bounds | Not yet | Size M; same tool |
| CLI-43 | Library inspection: caps, hash, per-item bounds, groups, bindings, text, assets, unresolved assets, provenance | Not yet | Size M; pairs with the library slice |
| CLI-44 | Examples: first drawing, badge, layers, lucide, inspect library | Not yet | Size S; examples inside tool guide |
| CLI-45 | Authoring guidance: continuous contours, filled polygons, drawing images, custom free-draw strokes | Not yet | Size S; text for the guide; polygon needs CLI-11 |
| CLI-46 | Image preview workflow: inventory, placeholder overview, original detail for chosen ids | Not yet | Size M; depends on CLI-08 and CLI-22 |
| CLI-47 | MindMap Builder install, start and API wrapper workflow | Left out | Not applicable: mind map is built in; outline blocks are the API |
| CLI-48 | Mermaid and SVG import guidance (native vs image output) | Partial | EXP-6 covers flowchart; guide text missing |
| CLI-49 | Custom script development workflow | Left out | Needs a script engine that runs arbitrary code |
| CLI-50 | Stroke conversion and concatenation reachable from scripts | Shipped | px_run_command with "Join lines", "Freehand to line…", "Line to freehand" |
| EXT-01 | Companion split: heavy dependencies and privileged calls in a separate plugin, detected and called by the main one | Not yet | Size M; a second Depot extension keeps Plexus at zero dependencies |
| EXT-02 | MathJax TeX to SVG data URL: scale (default 4), display math, file id, size | Left out | LaTeX needs a math renderer outside a Roam extension |
| EXT-03 | MathJax package set (29 packages: ams, mhchem, physics-like set, cancel, color, braket and so on) | Left out | Too deep for an extension: tied to EXT-02 |
| EXT-04 | Strict mode: errors thrown instead of soft-rendered | Left out | Too deep for an extension: tied to EXT-02 |
| EXT-05 | Preamble with macros, inline and display delimiters | Left out | Too deep for an extension: tied to EXT-02 |
| EXT-06 | Renderer init failure contained; one notice; retry on forced enable | Not yet | Size S; pattern for any companion |
| EXT-07 | Mermaid converter module | Left out | Needs a Mermaid parser dependency |
| EXT-08 | Mermaid legacy `flowchart.curve` linear or basis | Left out | Follows EXT-07 |
| EXT-09 | PDF export via desktop IPC print | Partial | browser print gives letter, a4, 16:9 and margin 0-40 mm |
| EXT-10 | Page size table (A0-A6, Legal, Letter, Tabloid, Ledger, HD Screen, match image) and custom page | Not yet | Size S; print kit has three sizes |
| EXT-11 | Local file system read, text and binary, outside the vault | Left out | Not applicable: browser sandbox; Roam has file upload |
| EXT-12 | Per-component feature gate: setting toggles, `isActive`, `enable(minutes / session / permanent)`, `disable`, expiry notice, "temporarily enabled" label | Not yet | Size S; consent pattern for companion features |
| EXT-13 | Caller check by stack name | Left out | Not applicable: source calls it a diagnostic, not security |
| EXT-14 | Settings migration from the main plugin | Left out | Not applicable in Roam |
| EXT-15 | Version handshake: component versions object; main plugin refuses incompatible and shows an update-required dialog; CLI preflight reports `DEPENDENCY_UNAVAILABLE` | Not yet | Size S; needed once EXT-01 exists |
| EXT-16 | LaTeX editor tooltip positioning fix (per window, anchor CSS) | Left out | Not applicable: CodeMirror in Obsidian |
| EXT-17 | Typed API package for consumers | Left out | Not applicable in Roam |
| EXT-18 | Declarative settings tab with search | Left out | Not applicable: Obsidian 1.13 |

## New since 2.28 (NEW, REL)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| NEW-01 | Thinking Frameworks picker on new drawing | Partial | Frameworks: "Thinking framework…"; not offered on a new drawing |
| NEW-02 | Thinking Frameworks: 49 framework templates in 8 groups | Partial | Frameworks: 18 frameworks built in; more can be added |
| NEW-03 | Framework library browser, update check, install | Partial | Frameworks: "Find framework…"; built in, no download or update check |
| NEW-04 | Insert a framework into an open drawing (like a stencil) | Shipped | Frameworks: "Thinking framework…" inserts one frame into the open drawing |
| NEW-05 | Visual Resource Manager (browser for icons, images, drawings, frames, notes) | Not yet | Size L; Plexus has Drawing gallery and Frame list only |
| NEW-06 | VRM discovery rules (regex, folders, property, tag) | Not yet | Size M; Roam equivalent is a query or tag |
| NEW-07 | VRM collections and favorites | Not yet | Size M; pairs with AUTH-12 |
| NEW-08 | VRM multi-select batch actions | Not yet | Size S; no command yet |
| NEW-09 | VRM frame pane ("Browse named frames") | Had | "Frame list" |
| NEW-10 | VRM thumbnails cache (IndexedDB, LRU, purge) | Had | thumbnails and cache in Plexus |
| NEW-11 | Stencil libraries as vault files, rename/move between libraries | Partial | Shape library: "Save selection as library…", "Import library file…"; no rename or move |
| NEW-12 | Insert Lucide icon (picker, three sizes, grouped strokes) | Shipped | Import: "Insert icon…", "Insert icon as image…" |
| NEW-13 | Import SVG as editable elements | Shipped | Import: "Import SVG…", "Import SVG file…" |
| NEW-14 | Convert one image to editable elements (right-click) | Shipped | Import: "Image to shapes" |
| NEW-15 | Mermaid: Gantt, quadrant, timeline, ERD, state diagrams | Not yet | Size L; needs own parsers for each diagram type |
| NEW-16 | Mermaid convert-or-keep-SVG prompt | Left out | Not applicable: Plexus never inserts Mermaid SVG |
| NEW-17 | Drawing embed hover toolbar (fullscreen, frame picker, padding, resize) | Partial | region ref padding and size exist; no hover toolbar |
| NEW-18 | Fullscreen drawing preview with zoom and pan | Had | Present / focus mode |
| NEW-19 | Configure drawing preview in scene (view, padding, anchor, apply to copies) | Partial | "Region settings" |
| NEW-20 | Frame as drawing thumbnail (`excalidraw-thumbnail`) | Not yet | Size S; per-drawing attribute |
| NEW-21 | Frame anchors list and "Navigate to frame" | Shipped | Frames: "Go to frame…", "Next frame", "Previous frame"; "Frame list" |
| NEW-22 | Frame rename policy (update thumbnail property) | Left out | Not applicable: follows from NEW-20; Roam refs are by uid |
| NEW-23 | K-Plex ontology completion in link inputs | Not yet | Size M; Compass tie, see detail |
| NEW-24 | SVG source relationship field via K-Plex ontology | Not yet | Size S; Compass tie |
| NEW-25 | Copy canvas as Mindmap Builder Markdown / Mermaid mindmap paste | Partial | "Mind map from outline", "Paste outline as branch…" |
| NEW-26 | Mindmap Builder LaTeX nodes | Left out | LaTeX needs a math renderer outside a Roam extension |
| NEW-27 | Vault fonts, Google Fonts offline, CJK packs | Left out | Too deep for an extension: Roam 0.18.0 has no font registry hook |
| NEW-28 | CLI for AI agents (apply ops, export, receipts) | Partial | `RoamPlexus.build` and `scene(uid)` exist |
| NEW-29 | Copy selected elements for agent (JSON packet) | Shipped | Agent: "Copy selection for agent"; px_get_selection |
| NEW-30 | Excalidraw.com features merged by fork (sticky N, wrap W, Alt-click cycle, pie, minimap) | Left out | Native in Roam: probe the 0.18.0 bundle; Plexus has sticky (AUTH-6) |
| NEW-31 | AI reasoning effort, SecretStorage keys, provider profiles | Left out | AI features need provider keys; not in core |
| NEW-32 | Taskbone OCR | Left out | OCR needs an external service |
| NEW-33 | Insert Any File: single-format direct insert, named-frame choice | Partial | "Insert image or drawing…" |
| NEW-34 | New-file dialog with folder and filename | Left out | Not applicable: Roam pages have titles only |
| NEW-35 | Paste code block as interactive embeddable or Markdown image | Partial | Paste: "Paste as code block" makes a monospace text card; no embeddable or image form |
| NEW-36 | Markdown image SVG copy for AI prompting | Left out | Not applicable: no Markdown-image file format |
| NEW-37 | Sidepanel popout | Left out | Not applicable: Roam has the right sidebar |
| NEW-38 | Pen tool: P returns to selection | Left out | Native in Roam: key handling in 0.18.0 bundle, unsure |
| NEW-39 | Alt+arrow flowchart navigation | Not yet | Size S; Alt+arrow to the visually next node |
| NEW-40 | Lasso respects contain/overlap mode | Left out | Native in Roam: present in Roam's Excalidraw build |
| NEW-41 | Slideshow: print to PDF dialog (layouts, handout, page ranges, margins) | Partial | "Print frames…" has size and margin only |
| NEW-42 | Slideshow: export frame slides to Markdown | Partial | Drawing to outline… writes frames as headings; no slide notes |
| NEW-43 | Slideshow: slide sorter with exclusions and titles | Not yet | Size M; slide sorter with exclusions |
| NEW-44 | Slideshow: animation steps with entrance/exit | Not yet | Size L; entrance and exit steps |
| NEW-45 | Printable Layout Wizard (marker frames, page ranges, previews) | Partial | overlaps NEW-41 |
| NEW-46 | Script Store (Community Script Store) | Left out | Not applicable: Plexus forbids dynamically loaded scripts |
| NEW-47 | `.js` scripts with optional load | Left out | Not applicable: same rule |
| NEW-48 | Searchable multi-page settings | Had | "Region settings" and Roam Depot settings; unsure of depth |
| NEW-49 | Hide drawing embed toolbar setting | Left out | Not applicable: follows NEW-17 |
| NEW-50 | Convert line to freedraw and back, concatenate lines | Shipped | Lines: "Freehand to line…", "Line to freehand", "Join lines" |
| NEW-51 | Movable arrow labels | Left out | Native in Roam: present in Roam's Excalidraw build |
| NEW-52 | Refresh selected or all images | Left out | Not applicable: Roam uploads every image |
| NEW-53 | Image cache and placeholder image | Left out | Not applicable: Roam owns image loading |
| REL-01 | Image Occlusion script | Partial | Reveal-on-click masks exist; no card generation |
| REL-02 | Shade Master (lightness, hue, saturation, opacity of selection) | Shipped | Style: "Adjust colours…" |
| REL-03 | Text Arch and Text to Path | Shipped | Text: "Text on arc…", "Text along line" |
| REL-04 | Boolean operations and Split Ellipse scripts | Partial | Lines: "Split ellipse…", "Pie wedge…"; no boolean operations |
| REL-05 | Per-image "invert in dark mode" toggle | Partial | Images: "Invert image colours" swaps pixels once; no dark-mode-only flag |
| REL-06 | Mind map up-facing, down-facing, up-down layouts | Partial | org chart is down; no up or up-down |
| REL-07 | Mind map submaps with own layout | Had | "Submap from link" |
| REL-08 | Mind map public API (`MindMapBuilderAPI`) | Had | `RoamPlexus.build`, apiVersion 7 |
| REL-09 | Duplicate image with a new image ID | Shipped | Images: "Duplicate image as copy" |
| REL-10 | Excalidraw Writing Machine (document from mind map) | Partial | "Drawing to outline…" |
| REL-11 | Visual thinking badges and rank | Left out | Rejected by the owner |
| REL-12 | Frame settings (`clippedframe=` reference type) | Partial | unsure whether frame refs clip |
| REL-13 | PDF++ crop and "insert active PDF page" | Left out | Not applicable: Roam's native PDF annotator owns PDFs |
| REL-14 | Zotero links | Left out | Not applicable in Roam |
| REL-15 | Multi-page PDF export with tiling | Partial | "Print frames…" |
| REL-16 | Screenshot export including embeds | Left out | Not applicable: browser capture, not portable |
| REL-17 | Switch all open drawings to view mode | Partial | Select and view: "View mode" for the open drawing only |
| REL-18 | Grid customization (hide vertical or horizontal lines) | Left out | Native in Roam: grid mode in 0.18.0, unsure of per-axis |
| REL-19 | Inline link suggester triggers (`#`, `![[drawing#^frame=`) | Left out | Native in Roam: `[[`, `#`, `((` autocomplete; Plexus adds closers |
| REL-20 | Toggle link as text vs embeddable (Alt+E) | Had | "Turn into page", "Embed page or block…" |
| REL-21 | Mermaid chat-style TextToDiagram | Left out | AI features need provider keys; not in core |
| REL-22 | Laser tool follows links and embeds | Not yet | Size S; pointer routing |
| REL-23 | New crowfoot and ERD arrowheads | Left out | Native in Roam: fork feature, probe bundle |
| REL-24 | Line polygons (closed line snaps to polygon) | Left out | Native in Roam: present in Roam's Excalidraw build |

## Excalidraw fork canvas features (FORK)

| ID | Feature | Status | Where in Plexus / why not |
|---|---|---|---|
| FORK-01 | Lasso selection tool (free-form path, live selection, Shift adds) | Shipped | Select and view: "Lasso select", "Lasso select (repeat)" |
| FORK-02 | Box-selection mode preference: contain vs overlap | Shipped | Select and view: "Lasso mode…" (fully inside or touching) |
| FORK-03 | Alt-click cycles the selection through overlapping elements | Shipped | Select and view gestures: Alt-click cycles the stack under the pointer |
| FORK-04 | Unlocked element wins over a locked one under the pointer | Not yet | Size S; fork selection rule |
| FORK-05 | Escape clears the selection (`deselect` action) | Shipped | Select and view gestures: Escape clears the selection while the drawing is idle |
| FORK-06 | Right-button drag pans the canvas | Left out | macOS opens the context menu on right mouse down, so right-drag pan cannot work |
| FORK-07 | Wheel-button zoom and input-device preference (wheel pans or zooms) | Partial | Select and view: "Wheel zooms" toggle; no wheel-button zoom |
| FORK-08 | Keyboard zoom anchors on the caret while editing text | Left out | Too deep for an extension: needs the text editor internals |
| FORK-09 | Shift while drawing a line keeps its angle | Left out | Too deep for an extension: pointer-gesture internals |
| FORK-10 | Enter on a selected line opens point editing | Partial | Select and view gestures: Enter on one selected line opens point editing; arrows keep the native Enter, which edits the arrow label |
| FORK-11 | `w` wraps / unwraps the selection (text in container, frame, bound text) | Partial | Text: "Wrap texts in boxes", "Unwrap boxes"; no W key |
| FORK-12 | Text auto-resize: Alt+W toggle, wide wrap when zoomed out, side drag while editing | Partial | Text: "Fit text width…"; no Alt+W key or side drag |
| FORK-13 | Text tool: click edits only the label itself, hover shows what a click does | Left out | Too deep for an extension: text tool internals |
| FORK-14 | Keep editing text when the window loses focus | Left out | Too deep for an extension: blur handling in the editor |
| FORK-15 | Paste multiline text as one element, toast to split into lines, remembered | Not yet | Size M; no command yet |
| FORK-16 | Duplicate advances list markers (`1.` to `2.`, `a)` to `b)`) | Partial | Plexus "Number stamp" 0.29.0 stamps, does not follow duplicate |
| FORK-17 | Labels of rotated/bound containers stay horizontal | Left out | Too deep for an extension: renderer |
| FORK-18 | Wrap several selected texts into containers at once | Shipped | Text: "Wrap texts in boxes" |
| FORK-19 | Sticky note element (auto-fit font, flat, creation-date footer, own colour domain) | Partial | Plexus "Sticky note" 0.29.0 is a yellow rectangle with bound text |
| FORK-20 | Element creation timestamps (`created`) | Not yet | Size S; store in `customData` |
| FORK-21 | Draw to shape (freehand stroke recognized as rectangle, ellipse, diamond, line, arrow) | Not yet | Size L; tool `autoshape` |
| FORK-22 | Switch shape: Tab opens a panel to change rectangle/diamond/ellipse and linear types | Shipped | Style: "Change shape…"; no Tab panel |
| FORK-23 | Bucket fill tool (fill the enclosed region under the click) | Not yet | Size L; plus bucket-fill colour picker |
| FORK-24 | Polygon toggle for closed lines | Shipped | Lines: "Close line", "Open line" |
| FORK-25 | Ellipse arcs: pie wedges, Sweep/Start, drag the sides | Partial | Lines: "Pie wedge…", "Split ellipse…"; no drag handles |
| FORK-26 | Extra fill styles (dots, dashed, zigzag-line) | Shipped | Style: "Fill pattern…" |
| FORK-27 | Extra stroke widths: extra thin 0.5, extra bold 8 | Shipped | Style: "Stroke width…", "Hairline stroke", "Heavy stroke" |
| FORK-28 | Extra font sizes: XS, zoom-scaled (Shift), Fibonacci (Alt) | Partial | Text: "Font size up", "Font size down"; no XS or Fibonacci steps |
| FORK-29 | Custom pen presets (finetip, fountain, marker, thick-thin, thin-thick-thin) | Partial | Pens: "Pen preset…", "Fine liner pen", "Marker pen" set width, opacity and colour; Lines: "Taper stroke…" profiles through pressure; no toolbar pens and no pressure curves |
| FORK-30 | Highlighter pen (translucent, behind content) | Shipped | Lines: "Highlighter stroke"; Pens: "Highlighter pen" |
| FORK-31 | Constant-width freedraw mode | Shipped | Lines: "Even-width stroke" |
| FORK-32 | Marker (outline-only) frames, `frameRole` | Shipped | Style: "Marker frame" |
| FORK-33 | Arrows are not clipped to their frame and may cross frames | Left out | Too deep for an extension: renderer and frame membership |
| FORK-34 | A frame snaps to its children | Left out | Too deep for an extension: snapping internals |
| FORK-35 | Elbow arrow: hold Alt to bind inline (end stays where dropped, inside the shape) | Left out | Too deep for an extension: binding logic |
| FORK-36 | Elbow arrows started inside an enclosing shape bind "inside" | Left out | Too deep for an extension: binding logic |
| FORK-37 | Simple arrows: fixed-point binding, jump out, midpoint snapping, 5 px gap | Left out | Too deep for an extension: binding logic |
| FORK-38 | Arrow binding and midpoint snapping as saved preferences | Partial | `isBindingEnabled` exists in 0.18.0 state; midpoint toggle does not |
| FORK-39 | Arrowheads fitted to short last segments, filled along the outline | Left out | Too deep for an extension: renderer |
| FORK-40 | ERD cardinality arrowheads (one, many, one-or-many, exactly-one, zero-or-one, zero-or-many) | Not yet | Size M; fake with small line elements |
| FORK-41 | Double-click an arrow end to toggle its arrowhead | Partial | Arrows: "Cycle arrowheads"; no double-click on the end |
| FORK-42 | Drag an arrow's label along the arrow (`labelPosition`) | Left out | Too deep for an extension: new element field |
| FORK-43 | Bind text to an arrow endpoint | Left out | Too deep for an extension: new binding kind |
| FORK-44 | Alt+arrow moves to the flowchart node that is visually next | Partial | Plexus NAV-10 does anchors only; Roam has the older Alt+arrow |
| FORK-45 | Flowchart creation (Ctrl/Cmd+arrow adds a linked node) | Left out | Native in Roam: 0.18.0; plain arrows now count as links in the fork |
| FORK-46 | Diamond quarter snap points | Left out | Too deep for an extension: snapping internals |
| FORK-47 | Paste chart: multi-series bar and line, radar, header and delimiter detection | Shipped | Generate: "Chart from table…" (bars, lines, radar, header detection) |
| FORK-48 | Mermaid conversion for all diagram types (converter 3, elbow flowcharts) | Left out | Too deep for an extension: needs a parser and layout engine |
| FORK-49 | Mermaid flowchart import and export | Had | 0.31.0 Export/Import mermaid (flowchart only) |
| FORK-50 | Mermaid code editor with live preview; paste of mermaid text becomes a diagram | Left out | Too deep for an extension: depends on FORK-48; unsure whether Roam has the TTD dialog |
| FORK-51 | Text-to-diagram AI chat | Left out | AI features need provider keys; not in core |
| FORK-52 | Minimap | Had | 0.23.0 NAV-8 |
| FORK-53 | Zoom menu (zoom in/out, fit, fit selection, reset) | Shipped | Select and view: "Zoom…", "Zoom to…"; "Fit drawing", "Fit selection" |
| FORK-54 | Viewport lock: lock pan/zoom to a target, rubberband overscroll | Shipped | Select and view: "Lock view", "Back to locked view"; no rubberband |
| FORK-55 | Laser pointer (colour and decay, laser in view mode, laser clicks links) | Had | presenter laser and pen 0.24.0; tool native |
| FORK-56 | Eraser (Alt restores) | Left out | Native in Roam: in 0.18.0 |
| FORK-57 | Canvas search | Left out | Native in Roam: `searchMenu` action present in Roam's build |
| FORK-58 | Search also matches frame names; match highlight persists until selection changes | Left out | Too deep for an extension: search internals |
| FORK-59 | Stats panel extras (Sweep/Start, canvas grid size, wrap from stats) | Left out | Too deep for an extension: React panel inside Excalidraw |
| FORK-60 | Grid: separate horizontal/vertical lines, regular and bold colours, grid size | Left out | Too deep for an extension: static renderer |
| FORK-61 | Command palette: recents, selection-aware commands, view-mode rules | Partial | Roam owns Cmd+P; Plexus has its own list with recent commands first on an empty query and ranked search; no selection-aware commands |
| FORK-62 | Context menu redesign with submenus and icons | Partial | Plexus injects flyout submenus (0.13.0) |
| FORK-63 | Library: search, display names | Left out | Too deep for an extension: unsure Roam exposes the library |
| FORK-64 | Export dialog: display's pixel scale, output size shown | Partial | Plexus export dialog (0.24.0) has scale, no display scale |
| FORK-65 | Export sizing: width/height, fit, position, export a region | Partial | whole drawing or selection only |
| FORK-66 | Colour picker: customizable top picks, eyedropper fixes, invalid-hex message | Left out | Too deep for an extension: React UI |
| FORK-67 | Font picker with search, favorites, font providers, Google Fonts | Left out | Too deep for an extension: font model and UI |
| FORK-68 | Element link dialog and copy-link actions | Left out | Native in Roam: `copyElementLink`, `linkToElement` present |
| FORK-69 | Embed providers (Instagram, Drive video autoplay, YouTube timestamps, scaled video) | Left out | Roam's Excalidraw has no embeddable renderer |
| FORK-70 | `renderOverrides`: per-element opacity and offset without writing the scene | Left out | Too deep for an extension: Plexus writes opacity for slide builds |
| FORK-71 | Crop editor: modifiers as in resizing, double-click a handle to uncrop | Left out | Too deep for an extension: crop is native; gestures are internals |
| FORK-72 | Dropping a `.excalidraw` file (Shift merges into the scene) | Partial | Plexus imports into a new drawing only (0.25.0) |
| FORK-73 | Re-route arrows after programmatic moves (`refreshAllArrows`) | Shipped | Arrows: "Re-aim bound arrows" |
| FORK-74 | Pen mode and stylus handling | Left out | Native in Roam: in 0.18.0 |
| FORK-75 | Dark-mode canvas without CSS filter; image inversion flags; device-pixel snapping; text legibility flag | Left out | Not applicable: rendering inside Roam's bundle; not reachable |
| FORK-76 | Host APIs and props (`interaction`, `ui`, `activeTool`, Region API, `onExport`, `onDuplicate`, selection API, `onEvent`, `exportScene`, `ExcalidrawAPIProvider`) | Left out | Not applicable: embedding-host surface; the imperative equivalents are already used through the fiber |
| FORK-77 | UI chrome (regions layout, compact/tray/mobile toolbars, zen polish, hint viewer, viewport status frame, focus indicator, sidebars) | Left out | Not applicable: Roam hosts the editor UI |
| FORK-78 | Obsidian-only | Left out | Not applicable: vault, plugin and Obsidian window APIs have no Roam meaning |
## Added beyond parity

Commands and tools with no inventory row. These are Roam-side improvements.

- Arrows: "Branch lines".
- Select and view: "Invert selection", "Select connected", "Select frame contents", "Select all text", "Lasso select (repeat)", "Zen mode", "Snap to objects", "Canvas stats".
- Text: "Join texts", "Unwrap boxes".
- Compass: "Add Compass neighbours", "Add Compass neighbours…", "Find page with Compass…", "Compass trail to canvas", "Show selection in Compass", "Typed relation…", "Compass commands…". Neighbours attach to the selected card, reuse cards already on the canvas, and reuse the page card as the centre.
- Boards: "Send selection to board…", "Send frame to board…", "Show on board…", "Embed card from board…", "Board to drawing…", "Open board…". Send skips cards already on the board.
- Frameworks: "Framework list as text".
- Frames: "Rename frame…", "Number frames…", "Fit frame to contents…", "Frames in a grid…", "Select empty frames".
- Images: "Replace image…", "Fit image to frame".
- Shape library: "Add selection to library", "Import library file…", "Insert from library file…".
- Links: "Link shapes to block…", "Link shapes to URL…", "Remove links", "Select shapes with links", "Select shapes without links", "Copy links", "List links…".
- Paste: "Paste lines as cards…" (also links `[[page]]` and `((uid))` lines), "Paste table as grid…" (from TSV, CSV or a Markdown table).
- Pens: "Previous pen", "Pen preset to selection…", "Pen from current style…", "Remove custom pen…".
- Seam: bound arrows follow shapes that a pack command moved or resized; SVG capture keeps the canvas theme, view mode and zen mode.
- Agent tools: px_list_drawings, px_read_scene, px_revision, px_apply, px_get_selection, px_list_commands, px_run_command, px_export_image. px_apply adds an arrow from start and end ids alone; px_list_commands filters by query, group and limit.
- Public API 8: `commands()` lists the command list and `run(id, { answers })` runs one command with scripted answers, so a script or agent can drive a command that asks questions. Commands that need a person are marked `interactive: true` and refuse a scripted run.
- Command packs: a new group of commands is one file in `src/packs/`, with its own optional setup and CSS.

## Largest remaining gaps

The ten `Not yet` rows that would matter most to a Roam user, apart from the deferred items below.

1. NEW-05: a browser for images, icons, drawings and frames (Visual Resource Manager).
2. CMD-074: insert any file, with a frame choice.
3. VIEWB-13: a read-only preview viewer with zoom and pan for drawing embeds.
4. CMD-086 to CMD-090: back-of-note cards.
5. FORK-15: paste multi-line text as one element, with a split choice.
6. NEW-43: a slide sorter with exclusions.
7. NEW-44: slide animation steps with entrance and exit.
8. CMD-052: set a frame as the drawing thumbnail.
9. CLI-10: an agent tool that creates a drawing.
10. API-25: clone elements with remapped ids, bindings and groups.

## Deferred, with reasons

- Per-drawing options stored as attribute blocks (SET-102): needs a decision on the Roam attribute layout first. SET-11, SET-82, VIEWB-57 and NEW-20 wait on it.
- Mind map growth modes and the layout dialog (SCR-20, SCR-21, SCR-22, REL-06): the mind map core is being changed in other work.
- PDF export (CMD-120, EXT-10; SET-83, EXT-09, NEW-41 and REL-15 stay Partial).
- Pen mode on open (SET-40), and toolbar pins for packs (SCR-05, CMD-133 to CMD-135).
- Link variants for group, frame and area (CMD-054 to CMD-058).
- URL drop gesture (VIEW-14), favicon and embed link cards (VIEW-17): they need a network fetch.
- Pressure and easing options for pens (SET-45, FORK-29): the bundled Excalidraw does not expose them. It ignores stroke style and roughness on freehand strokes.
- Elbow arrows after a command moves one of their two shapes: the arrow keeps its route until the shape is next dragged, because the bundled Excalidraw does not expose its elbow router. An elbow arrow whose two shapes move together moves with them.

Other `Not yet` clusters of five or more rows:

- Embeddable and web-embed actions: CMD-094 to CMD-099 and CMD-103 to CMD-106 (10 rows).
- Drawing embed viewer, toolbar and size: VIEWB-6, VIEWB-13, VIEWB-18, VIEWB-19, VIEWB-22, VIEWB-24, VIEWB-25, VIEW-32, VIEW-33, VIEW-47 (10 rows).
- Small settings: SET-19, SET-20, SET-25, SET-33, SET-34, SET-35, SET-38, SET-50, SET-54, SET-59, SET-62, SET-63, SET-64, SET-66, SET-73 (15 rows).
- Agent tool gaps: CLI-02, CLI-04, CLI-08, CLI-10, CLI-17, CLI-18, CLI-22, CLI-29, CLI-30, CLI-34, CLI-36, CLI-39, CLI-41 to CLI-46 (18 rows).
- Script API gaps: API-02, API-03, API-07, API-25 to API-27, API-29, API-33, API-34, API-41, API-45 to API-47, API-58 to API-60, API-65, API-66, API-70 (19 rows).
- Visual Resource Manager and side panel: CMD-080, CMD-081, NEW-05 to NEW-08, SCR-12, API-77 (8 rows).
- Large script ports: SCR-61, SCR-62, SCR-63, SCR-70, SCR-130, SCR-131, SCR-136 (7 rows).
- Canvas behaviours: FORK-04, FORK-15, FORK-20, FORK-21, FORK-23, FORK-40 (6 rows).
- Back-of-note cards and text to file: CMD-086 to CMD-090 (5 rows).
- Markdown images: CMD-082, CMD-083, CMD-084, VIEW-24, VIEWB-46 (5 rows).
- Drawing thumbnail frame: CMD-052, SET-11, NEW-20, VIEWB-26, VIEWB-27 (5 rows).
