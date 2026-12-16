# Vendored lift core

Source: Plexus Diagram (repository `Svyk/plexus-diagram`), release 3.69.0 (tag `v3.69.0`), folder `src/model/lift/`.
Every `*.js` here is byte for byte that release's file. Only `classify.js` differs from the previous copy, which was
Plexus Diagram 3.67.0's. Do not edit them here; a needed change goes back to Plexus Diagram, then copy again.

`../ink-excalidraw.js` is Plexus Diagram's `inkToExcalidrawElements` from `src/model/ink.js`, with only the helpers it
calls. That function has not changed since it was copied, so the copy was not refreshed; since then `ink.js` gained
`INK_MAX_WIDTH` (the same 64 as `MAX_WIDTH`) and `readLift`, and neither is used here.

To update: copy `src/model/lift/*.js` from the new release over these files with
`git -C <plexus-diagram checkout> show <tag>:src/model/lift/<file> > src/vendor/lift/<file>`, then recompute the sums
(`shasum -a 256 src/vendor/lift/*.js`), put them in `test/vendor-lift.test.js`, and update the release above.
