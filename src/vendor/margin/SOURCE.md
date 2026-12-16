# Vendored margin-notes core

Source: Roam Margin Notes (repository `Svyk/roam-margin-notes`), release 0.3.0, commit
`64f11c7d44a3d2aa8d6fc13885010104bfcdab3c`, folder `src/core/` (`CORE_REV = 1`). Every `core/*.js` here is byte for byte
that commit's file. Do not edit them here; a needed change goes back to Roam Margin Notes, then copy again.

To update: copy `src/core/*.js` from the new commit over these files with
`git -C <roam-margin-notes checkout> show <commit>:src/core/<file> > src/vendor/margin/core/<file>`, then recompute the
sums (`shasum -a 256 src/vendor/margin/core/*.js`), put them in `test/vendor-margin.test.js`, and update the commit above.
