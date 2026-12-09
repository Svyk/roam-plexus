import { absPoints, withAbsPoints } from "./elements.js";

// Patch that swaps an arrow's direction: points reversed (first point is [0, 0] again), bindings and arrowheads
// swapped. Angle is left alone: the reversed points have the same bounds, so the rotation centre does not move.
export function reverseArrow(el) {
  return {
    ...withAbsPoints(el, absPoints(el).reverse()),
    startBinding: el.endBinding ?? null,
    endBinding: el.startBinding ?? null,
    startArrowhead: el.endArrowhead ?? null,
    endArrowhead: el.startArrowhead ?? null,
    ...(el.elbowed ? { fixedSegments: null, startIsSpecial: null, endIsSpecial: null } : {}),
  };
}
