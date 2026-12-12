// Read-only graph reader for {{[[plexus-sketch-log]]}}: resolves the block's target day (daily page date or today),
// runs the single batched datalog query over that day's window, and maps the result to tile data.

import { nameOfDrawing } from "../model/drawing-name.js";
import { buildSketchLogQuery, mapSketchLogRows, resolveSketchDate } from "../model/sketch-log.js";

export function createSketchLogData({ host, api = globalThis.roamAlphaAPI, now = () => new Date() } = {}) {
  return {
    read(blockUid) {
      let pageTitle = "";
      try { pageTitle = host?.blockInfo?.(blockUid)?.pageTitle ?? ""; } catch { pageTitle = ""; }
      const dateInfo = resolveSketchDate({
        pageTitle,
        pageTitleToDate: (t) => api?.util?.pageTitleToDate?.(t),
        dateToPageTitle: (d) => api?.util?.dateToPageTitle?.(d),
        now,
      });
      const built = buildSketchLogQuery(dateInfo.date);
      let raw = [];
      if (built && typeof api?.data?.q === "function") {
        raw = api.data.q(built.query, ...built.args) || [];
      }
      const nameOf = (uid) => {
        try { return nameOfDrawing((u) => host?.pullBlock?.(u), uid); } catch { return ""; }
      };
      return {
        dateLabel: dateInfo.label,
        isDailyPage: dateInfo.isDailyPage,
        items: mapSketchLogRows(raw, { nameOf }),
      };
    },
  };
}
