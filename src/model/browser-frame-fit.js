// NEW-33: put inserted elements inside a frame of the open drawing, fitted to it. Pure: no DOM, no Roam calls.
import { commonBounds } from "./scene.js";

const isFrame = (el) => !!el && !el.isDeleted && (el.type === "frame" || el.type === "magicframe");
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

// Frames to offer: [{ id, name, el }] in scene order; an unnamed frame is "Frame N".
export function namedFrames(elements) {
  return (Array.isArray(elements) ? elements : []).filter(isFrame).map((el, i) => ({ id: el.id, name: String(el.name ?? "").trim() || `Frame ${i + 1}`, el }));
}

// The elements moved (and shrunk when they do not fit, never grown) so they sit centred inside `frame` with `pad`
// around them, every one of them a child of the frame. Text keeps its proportions (font size scales with the box);
// lines and arrows scale their points. Returns the input unchanged when the frame or the elements have no size.
export function fitIntoFrame(elements, frame, { pad = 16 } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  if (!list.length || !isFrame(frame)) return list;
  const box = commonBounds(list);
  const fw = Math.abs(num(frame.width));
  const fh = Math.abs(num(frame.height));
  if (!box || fw <= 0 || fh <= 0) return list;
  const [x1, y1, x2, y2] = box;
  const w = Math.max(1, x2 - x1);
  const h = Math.max(1, y2 - y1);
  const room = Math.max(1, Math.min(fw, fh) / 2 - 1);
  const p = Math.max(0, Math.min(num(pad, 16), room));
  const scale = Math.min(1, (fw - 2 * p) / w, (fh - 2 * p) / h);
  const ox = num(frame.x) + (fw - w * scale) / 2;
  const oy = num(frame.y) + (fh - h * scale) / 2;
  return list.map((el) => {
    const out = { ...el, x: ox + (num(el.x) - x1) * scale, y: oy + (num(el.y) - y1) * scale, frameId: frame.id };
    if (scale !== 1) {
      out.width = num(el.width) * scale;
      out.height = num(el.height) * scale;
      if (el.type === "text" && Number.isFinite(Number(el.fontSize))) out.fontSize = Math.max(1, Number(el.fontSize) * scale);
      if (Array.isArray(el.points)) out.points = el.points.map(([px, py]) => [num(px) * scale, num(py) * scale]);
    }
    return out;
  });
}
