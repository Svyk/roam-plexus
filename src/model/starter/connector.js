import { C, arcPts, cubicPts, defineCategory, round2 } from "./kit.js";

// Arrows, curves, branches, cycles, pointers, and flows (17 shapes).
export const CONNECTOR_SHAPES = defineCategory("connector", [
  ["Curved arrow", "arrow, curve, arc, flow, pointer, link", (k) => {
    k.arrow(cubicPts([0, 62], [44, 2], [136, 2], [180, 54], 8), { curved: true, sw: 2, stroke: C.ink });
  }, "vn-b683ef2d"],

  ["Branching arrow (1 to 3)", "branch, fan, split, three, diverge, options", (k) => {
    k.arrow([[0, 75], [64, 75], [160, 12]], { curved: true, sw: 2, stroke: C.teal });
    k.arrow([[0, 75], [160, 75]], { sw: 2, stroke: C.blueInk });
    k.arrow([[0, 75], [64, 75], [160, 138]], { curved: true, sw: 2, stroke: C.amberInk });
  }, "vn-d9b6982a"],

  ["3-step cycle", "cycle, loop, three, feedback, repeat, arrows", (k) => {
    const cx = 80;
    const cy = 80;
    const r = 64;
    const colors = [C.teal, C.blueInk, C.amberInk];
    for (let i = 0; i < 3; i++) {
      const a0 = -Math.PI / 2 + i * ((Math.PI * 2) / 3) + 0.22;
      const a1 = a0 + (Math.PI * 2) / 3 - 0.44;
      k.arrow(arcPts(cx, cy, r, r, a0, a1, 8), { curved: true, sw: 2, stroke: colors[i] });
    }
    k.text("Cycle", cx, cy, { size: 16, color: C.ink });
  }, "vn-75a6433d"],

  ["Double arrow", "bidirectional, tradeoff, both, exchange, relation, arrow", (k) => {
    k.arrow([[0, 32], [200, 32]], { startHead: "arrow", endHead: "arrow", sw: 2, stroke: C.ink });
    k.text("Trade-off", 100, 10, { size: 14, color: C.muted });
  }, "vn-625030cd"],

  ["Numbered steps", "steps, sequence, process, workflow, order, 123", (k) => {
    const fills = [C.yellow, C.blue, C.green];
    for (let i = 0; i < 3; i++) {
      const cx = 24 + i * 116;
      k.circle(cx, 24, 22, { fill: fills[i], sw: 2 });
      k.text(String(i + 1), cx, 24, { size: 18, color: C.ink });
      k.text(`Step ${i + 1}`, cx, 62, { size: 14, color: C.ink });
      if (i < 2) k.arrow([[cx + 28, 24], [cx + 88, 24]], { sw: 2, stroke: C.ink });
    }
  }, "vn-3ca78ada"],

  ["Swoosh pointer", "swoosh, loop, callout, pointer, handdrawn, arrow", (k) => {
    const pts = [
      ...cubicPts([0, 92], [22, 32], [86, 12], [104, 46], 6),
      ...cubicPts([104, 46], [116, 70], [74, 76], [78, 48], 6).slice(1),
      ...cubicPts([78, 48], [82, 18], [132, 14], [178, 14], 6).slice(1),
    ];
    k.arrow(pts, { curved: true, sw: 2, stroke: C.teal });
  }, "vn-b199f79f"],

  ["Wide flow arrow", "block, wide, flow, direction, transition, arrow", (k) => {
    k.poly([
      [0, 22], [106, 22], [106, 0], [160, 42], [106, 84], [106, 62], [0, 62],
    ], { fill: C.blue, fillStyle: "hachure", sw: 2 });
  }, "vn-497074a7"],

  // --- New connector shapes (10) ---

  ["Elbow arrow", "elbow, orthogonal, corner, stepped, connector, arrow", (k) => {
    k.arrow([[0, 0], [0, 74], [150, 74]], { sw: 2, stroke: C.ink });
  }],

  ["Zigzag arrow", "zigzag, jagged, step, redirect, abrupt, arrow", (k) => {
    k.arrow([[0, 70], [48, 20], [88, 66], [138, 16], [184, 52]], { sw: 2, stroke: C.amberInk });
  }],

  ["U-turn arrow", "uturn, reverse, pivot, backtrack, return, arrow", (k) => {
    const pts = [
      [0, 12],
      ...arcPts(96, 48, 36, 36, -Math.PI / 2, Math.PI / 2, 10),
      [0, 84],
    ];
    k.arrow(pts, { curved: true, sw: 2, stroke: C.redInk });
  }],

  ["Spiral arrow", "spiral, swirl, drill, iterate, vortex, arrow", (k) => {
    const pts = [];
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = t * Math.PI * 3.6;
      const r = 10 + t * 56;
      pts.push([round2(72 + r * Math.cos(a)), round2(72 + r * Math.sin(a))]);
    }
    k.arrow(pts, { curved: true, sw: 2, stroke: C.blueInk });
  }],

  ["Merge arrow (2 to 1)", "merge, converge, combine, join, unify, arrow", (k) => {
    k.line([[0, 10], [64, 10], [104, 54]], { curved: true, sw: 2, stroke: C.blueInk });
    k.line([[0, 98], [64, 98], [104, 54]], { curved: true, sw: 2, stroke: C.teal });
    k.arrow([[104, 54], [180, 54]], { sw: 2, stroke: C.ink });
  }],

  ["Split arrow (1 to 2)", "split, fork, diverge, branch, divide, arrow", (k) => {
    k.line([[0, 54], [76, 54]], { sw: 2, stroke: C.ink });
    k.arrow([[76, 54], [116, 10], [180, 10]], { curved: true, sw: 2, stroke: C.teal });
    k.arrow([[76, 54], [116, 98], [180, 98]], { curved: true, sw: 2, stroke: C.amberInk });
  }],

  ["Underline arrow", "underline, emphasis, annotate, swash, pointer, arrow", (k) => {
    const pts = [
      ...cubicPts([0, 48], [60, 56], [128, 52], [166, 36], 8),
      ...cubicPts([166, 36], [186, 26], [192, 12], [188, 0], 5).slice(1),
    ];
    k.arrow(pts, { curved: true, sw: 2, stroke: C.teal });
  }],

  ["Circular refresh", "refresh, reload, sync, repeat, loop, cycle", (k) => {
    k.arrow(arcPts(56, 56, 46, 46, -Math.PI * 0.85, -Math.PI * 0.12, 10), { curved: true, sw: 2, stroke: C.teal });
    k.arrow(arcPts(56, 56, 46, 46, Math.PI * 0.15, Math.PI * 0.88, 10), { curved: true, sw: 2, stroke: C.blueInk });
  }],

  ["Bidirectional loop", "feedback, loop, mutual, exchange, cycle, bidirectional", (k) => {
    k.rect(0, 32, 62, 40, { fill: C.blue, sw: 2 });
    k.text("A", 31, 52, { size: 16, color: C.ink });
    k.rect(158, 32, 62, 40, { fill: C.green, sw: 2 });
    k.text("B", 189, 52, { size: 16, color: C.ink });
    k.arrow(cubicPts([48, 28], [84, 0], [136, 0], [172, 28], 8), { curved: true, sw: 2, stroke: C.teal });
    k.arrow(cubicPts([172, 76], [136, 104], [84, 104], [48, 76], 8), { curved: true, sw: 2, stroke: C.amberInk });
  }],

  ["Dotted path", "dotted, dashed, trail, route, journey, path", (k) => {
    const pts = [
      ...cubicPts([0, 74], [52, 10], [108, 12], [132, 54], 8),
      ...cubicPts([132, 54], [154, 92], [204, 88], [238, 30], 8).slice(1),
    ];
    k.arrow(pts, { curved: true, sw: 2, strokeStyle: "dashed", stroke: C.subtle });
    k.circle(0, 74, 6, { fill: C.yellow, sw: 2 });
  }],
]);
