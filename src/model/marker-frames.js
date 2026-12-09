// CMD-050: which frames count as marker frames. Plexus marks a frame that is a print page or a slide with a numeric
// customData.plexus.order (see slides.js and frames.js). Excalidraw can only draw all frames or none, so the toggle in
// the modes pack uses these helpers to tell the user whether the switch has anything to act on. Pure.
const isFrame = (el) => !!el && !el.isDeleted && (el.type === "frame" || el.type === "magicframe");

export const isMarkerFrame = (el) => isFrame(el) && typeof el.customData?.plexus?.order === "number" && Number.isFinite(el.customData.plexus.order);

// { markers, others }: live frames that carry an order, and live frames that do not.
export function countFrames(elements) {
  let markers = 0;
  let others = 0;
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!isFrame(el)) continue;
    if (isMarkerFrame(el)) markers += 1;
    else others += 1;
  }
  return { markers, others };
}

// The markerFrames setting: shown unless it is false.
export const markersShownBySetting = (value) => !(value === false || value === "false");
