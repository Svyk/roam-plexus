# Vendored lift core

Source: Plexus Diagram (`~/system-setup/plugins/roam/plexus-Diagram`), worktree `~/wo/pxd-poster/wt-lift`,
branch `feat/poster-lift`, commit `db8f2612b0e3a68907b088fab468f4b92473077e`, folder `src/model/lift/`.
Copied 2026-12-14. Every `*.js` here is byte for byte that commit's file. Do not edit them here; a needed change goes
back to Diagram, then copy again.

`../ink-excalidraw.js` is Diagram's `inkToExcalidrawElements` from `src/model/ink.js` (unchanged between cf17ee58 and this commit; its header still names cf17ee58), with only
the helpers it calls.

To update: copy `src/model/lift/*.js` from the new Diagram commit over these files with
`git -C <worktree> show <commit>:src/model/lift/<file> > src/vendor/lift/<file>`, then recompute the sums
(`shasum -a 256 src/vendor/lift/*.js`), put them in `test/vendor-lift.test.js`, and update the commit above.
