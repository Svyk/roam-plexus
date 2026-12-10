# Plexus Extras

A companion to the Plexus extension for Roam Research. Plexus has no runtime dependencies; the heavy pieces live
here instead. Extras does nothing alone: Plexus finds it and calls it when you run a command that needs it.

## What it adds

- **LaTeX formulas.** In a drawing, run the Plexus command "LaTeX formula…", type TeX, and see a live preview. The
  formula lands on the drawing as an SVG image that keeps its TeX, so "Edit LaTeX formula" opens it again. Rendering
  is MathJax, bundled: nothing is fetched from the network.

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

If the renderer cannot start, Extras shows one notice and turns the feature off for the session. Pick a setting
again to retry.

## For other extensions

`window.PlexusExtras` holds `versions` (`api`, `extras`, `tex`), `features.tex` (`isActive()`, `mode()`, `label()`,
`enable("minutes", 30)`, `enable("session")` or `enable("permanent")`, `disable()`) and `tex2svg(tex, { display, color, fontSize })`,
which resolves to an SVG string. Events on `window`: `plexus-extras-ready` when it loads, `plexus-extras-gone` when it
unloads.

## Licence

MIT. The bundle includes MathJax (Apache-2.0); see `THIRD-PARTY-LICENSES.txt`.
