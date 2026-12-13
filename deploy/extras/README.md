# Plexus Extras

A companion to the Plexus extension for Roam Research. Plexus has no runtime dependencies; the heavy pieces live
here instead. Extras does nothing alone: Plexus finds it and calls it when you run a command that needs it.

## What it adds

- **LaTeX formulas.** In a drawing, run the Plexus command "LaTeX formula…", type TeX, and see a live preview. The
  formula lands on the drawing as an SVG image that keeps its TeX, so "Edit LaTeX formula" opens it again. Rendering
  is MathJax, bundled: nothing is fetched from the network.
- **PDF pages.** In a drawing, run the Plexus command "Insert PDF pages…", pick a PDF on your computer, and choose
  the pages (for example `1-5` or `1, 3, 7`, up to 30 at a time), the sharpness, and a column, row or grid layout.
  Each page lands as an image, optionally in its own frame and locked so you can draw on top of it. The PDF is read
  and drawn in Roam with pdf.js, bundled: nothing is fetched from the network. Only the page images are uploaded,
  like any image you add to a drawing. PDFs up to 50 MB.

## Install

In Roam: Settings, Roam Depot, Developer extensions, then add
`https://svyk.github.io/roam-plexus/extras/`. Plexus must be installed too.

## Settings

**LaTeX formulas**

- Off: Plexus does not render formulas.
- Ask each time (default): the first formula of a session asks whether to allow LaTeX for 30 minutes, for this
  session, or always.
- Allow for 30 minutes: on now; after 30 minutes it goes back to asking and shows one notice.
- Always: on until you change it.

**PDF pages**

The same four choices, for "Insert PDF pages…". Ask each time (default) asks on the first import of a session.

If a renderer cannot start, Extras shows one notice and turns that feature off for the session. Pick its setting
again to retry.

## For other extensions

`window.PlexusExtras` holds `versions` (`api`, `extras`, `tex`, `pdf`), `features.tex` and `features.pdf` (each with
`isActive()`, `mode()`, `label()`, `failed()`, `enable("minutes", 30)`, `enable("session")` or `enable("permanent")`,
`disable()`, `setMode(mode)`), and:

- `tex2svg(tex, { display, color, fontSize })`, which resolves to an SVG string.
- `inspectPdf(bytes)`, which resolves to `{ numPages, pages: [{ page, width, height }] }` (sizes in PDF points).
- `renderPdfPages(bytes, { pages, scale, format, quality, maxDim })`, which resolves to
  `{ numPages, rendered: [{ page, width, height, pixelWidth, pixelHeight, dataURL, mimeType }] }`. `pages` is a list
  such as `"1-5"` or `"1, 3, 7"` (default all, up to 30); `scale` defaults to 2.

`bytes` is a `Uint8Array` or an `ArrayBuffer`. Errors carry a `code`: `FEATURE_OFF`, `RENDERER_FAILED`,
`PDF_BAD_RANGE`, `PDF_BAD_INPUT`, `PDF_TOO_LARGE` or `PDF_OPEN_FAILED`. Events on `window`: `plexus-extras-ready` when it loads, `plexus-extras-gone` when it
unloads.

## Licence

MIT. The bundle includes MathJax and pdf.js (`pdfjs-dist`), both Apache-2.0; see `THIRD-PARTY-LICENSES.txt`.
