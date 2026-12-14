// Pure windowed-grid geometry maths for scrolling thousands of shape tiles while keeping DOM node counts small.
// Renders visible rows plus one screen of buffer (half a screen above, half a screen below), capped so even very
// wide or tall viewports stay <= MAX_WINDOW_TILES (~150 nodes).
export const DEFAULT_MIN_TILE_WIDTH = 96;
export const DEFAULT_TILE_HEIGHT = 104;
export const DEFAULT_LIST_ROW_HEIGHT = 44;
export const DEFAULT_GRID_GAP = 8;
export const DEFAULT_LIST_GAP = 4;
export const MAX_WINDOW_TILES = 150;
// Browser CSS height guard: keeps virtual spacer height safely below Chromium/Firefox/Safari scroll limits even at 500k+ rows.
export const MAX_SCROLL_HEIGHT = 10_000_000;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const pos = (n, fallback) => (finite(n) && n > 0 ? n : fallback);

export function computeGridWindow({
  total = 0,
  scrollTop = 0,
  viewportHeight = 600,
  containerWidth = 320,
  minTileWidth = DEFAULT_MIN_TILE_WIDTH,
  tileHeight = null,
  gap = null,
  listMode = false,
  bufferScreens = 1,
  maxTiles = MAX_WINDOW_TILES,
} = {}) {
  const count = Math.max(0, Math.floor(finite(total) ? total : 0));
  const vw = pos(containerWidth, 320);
  const vh = pos(viewportHeight, 600);
  const g = gap != null && finite(gap) && gap >= 0 ? gap : (listMode ? DEFAULT_LIST_GAP : DEFAULT_GRID_GAP);
  const th = pos(tileHeight, listMode ? DEFAULT_LIST_ROW_HEIGHT : DEFAULT_TILE_HEIGHT);
  const columns = listMode ? 1 : Math.max(1, Math.floor((vw + g) / (pos(minTileWidth, DEFAULT_MIN_TILE_WIDTH) + g)));
  const rowHeight = th + g;
  const totalRows = Math.ceil(count / columns);
  const rawTotalHeight = totalRows > 0 ? totalRows * rowHeight - g : 0;

  if (count === 0) {
    return {
      columns, rowHeight, totalRows: 0, totalHeight: 0,
      startRow: 0, endRow: 0, startIndex: 0, endIndex: 0,
      topSpacer: 0, bottomSpacer: 0, rendered: 0,
    };
  }

  // When raw height stays <= MAX_SCROLL_HEIGHT (normal & up to ~200k rows), keep exact 1:1 pixel geometry.
  // Above MAX_SCROLL_HEIGHT, compress spacer height proportionally so scrollbars stay usable without CSS clamping.
  const compressed = rawTotalHeight > MAX_SCROLL_HEIGHT;
  const totalHeight = compressed ? MAX_SCROLL_HEIGHT : rawTotalHeight;
  const maxScroll = Math.max(0, totalHeight - vh);
  const clampedScroll = Math.max(0, Math.min(finite(scrollTop) ? scrollTop : 0, maxScroll));
  const virtualScroll = compressed && maxScroll > 0
    ? (clampedScroll / maxScroll) * Math.max(0, rawTotalHeight - vh)
    : clampedScroll;
  const visibleRows = Math.max(1, Math.ceil(vh / rowHeight));
  // One screen of buffer total (half above, half below), capped so rendered tiles <= maxTiles.
  const maxRows = Math.max(visibleRows, Math.floor(pos(maxTiles, MAX_WINDOW_TILES) / columns));
  const bufferTotalRows = Math.max(2, Math.ceil((vh * Math.max(0, finite(bufferScreens) ? bufferScreens : 1)) / rowHeight));
  const allowedBufferRows = Math.max(0, Math.min(bufferTotalRows, maxRows - visibleRows));
  const above = Math.floor(allowedBufferRows / 2);
  const below = allowedBufferRows - above;

  const firstVisibleRow = Math.floor(virtualScroll / rowHeight);
  const lastVisibleRow = Math.min(totalRows - 1, Math.floor((virtualScroll + vh) / rowHeight));

  let startRow = Math.max(0, firstVisibleRow - above);
  let endRow = Math.min(totalRows, lastVisibleRow + 1 + below);

  // Enforce hard cap on rendered tile count (e.g. <= 150) while always keeping the visible anchor row in view.
  const capRows = Math.max(1, Math.floor(pos(maxTiles, MAX_WINDOW_TILES) / columns));
  if (endRow - startRow > capRows) {
    const center = Math.floor((firstVisibleRow + lastVisibleRow) / 2);
    startRow = Math.max(0, Math.min(totalRows - capRows, center - Math.floor(capRows / 2)));
    endRow = Math.min(totalRows, startRow + capRows);
  }

  const startIndex = startRow * columns;
  const endIndex = Math.min(count, endRow * columns);
  let topSpacer = startRow * rowHeight;
  const remainingRows = totalRows - endRow;
  let bottomSpacer = remainingRows > 0 ? remainingRows * rowHeight : 0;
  if (compressed) {
    const renderedHeight = Math.max(0, (endRow - startRow) * rowHeight);
    const spare = Math.max(0, totalHeight - renderedHeight);
    const ratio = maxScroll > 0 ? clampedScroll / maxScroll : 0;
    topSpacer = Math.round(spare * ratio);
    bottomSpacer = Math.max(0, spare - topSpacer);
  }

  return {
    columns,
    rowHeight,
    totalRows,
    totalHeight,
    startRow,
    endRow,
    startIndex,
    endIndex,
    topSpacer,
    bottomSpacer,
    rendered: endIndex - startIndex,
  };
}
