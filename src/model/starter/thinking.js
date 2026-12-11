import { C, arcPts, cloudPts, cubicPts, defineCategory, starPts } from "./kit.js";

// Ideas, cognition, strategy, focus, and thinking metaphors (14 shapes).
export const THINKING_SHAPES = defineCategory("thinking", [
  ["Lightbulb", "idea, insight, aha, eureka, bright, thought", (k) => {
    const rays = [
      [[56, 0], [56, 12]], [[16, 16], [24, 24]], [[96, 16], [88, 24]],
      [[0, 54], [12, 54]], [[100, 54], [112, 54]],
    ];
    for (const r of rays) k.line(r, { sw: 2, stroke: C.amberInk });
    const bulb = [
      ...arcPts(56, 54, 32, 32, Math.PI * 0.72, Math.PI * 2.28, 16),
      [70, 96], [42, 96],
    ];
    k.poly(bulb, { fill: C.yellow, sw: 2, curved: true });
    k.line([[48, 86], [52, 64], [56, 70], [60, 64], [64, 86]], { sw: 1, stroke: C.amberInk });
    k.rect(42, 96, 28, 16, { fill: C.sand, sw: 2 });
    k.line([[44, 104], [68, 104]], { sw: 1 });
    k.line([[48, 116], [64, 116]], { sw: 2 });
  }, "vn-56c29b58"],

  ["Brain", "brain, mind, thinking, memory, cognition, mental", (k) => {
    const left = [
      [56, 16], [42, 8], [22, 14], [14, 30], [6, 44], [12, 62],
      [10, 80], [26, 94], [44, 96], [56, 86],
    ];
    const right = left.map(([x, y]) => [112 - x, y]);
    k.poly(left, { fill: C.coral, sw: 2, curved: true });
    k.poly(right, { fill: C.coral, sw: 2, curved: true });
    k.line([[24, 38], [42, 34], [48, 48]], { curved: true, sw: 1 });
    k.line([[20, 66], [38, 62], [46, 74]], { curved: true, sw: 1 });
    k.line([[88, 38], [70, 34], [64, 48]], { curved: true, sw: 1 });
    k.line([[92, 66], [74, 62], [66, 74]], { curved: true, sw: 1 });
  }, "vn-05e63f67"],

  ["Eye", "eye, vision, focus, perspective, see, observe", (k) => {
    const lid = [
      ...cubicPts([0, 36], [28, 0], [84, 0], [112, 36], 8),
      ...cubicPts([112, 36], [84, 72], [28, 72], [0, 36], 8).slice(1),
    ];
    k.poly(lid, { fill: C.paper, sw: 2, curved: true });
    k.circle(56, 36, 20, { fill: C.blue, sw: 2 });
    k.circle(56, 36, 8, { fill: C.ink, sw: 1 });
    k.circle(50, 30, 3, { fill: C.paper, stroke: C.paper, sw: 1 });
  }, "vn-85450c86"],

  ["Target", "target, goal, bullseye, aim, focus, objective", (k) => {
    k.circle(50, 58, 46, { fill: C.coral, sw: 2 });
    k.circle(50, 58, 30, { fill: C.paper, sw: 2 });
    k.circle(50, 58, 14, { fill: C.coral, sw: 2 });
    k.circle(50, 58, 4, { fill: C.ink, sw: 1 });
    k.arrow([[106, 4], [55, 53]], { sw: 2, stroke: C.ink });
    k.poly([[94, 2], [106, 4], [98, 12], [88, 10]], { fill: C.teal, sw: 1 });
    k.poly([[108, 16], [106, 4], [98, 12], [100, 22]], { fill: C.teal, sw: 1 });
  }, "vn-0ee2f5bc"],

  ["Magnifier", "search, inspect, zoom, research, clue, discover", (k) => {
    k.circle(40, 40, 34, { fill: C.blue, opacity: 70, sw: 2 });
    k.line(arcPts(40, 40, 22, 22, -Math.PI * 0.8, -Math.PI * 0.35, 6), { curved: true, sw: 2, stroke: C.paper });
    k.line([[64, 64], [100, 100]], { sw: 4, stroke: C.ink });
  }, "vn-752f6aab"],

  ["Puzzle piece", "puzzle, fit, problem, piece, system, solution", (k) => {
    const pts = [
      [0, 24], [32, 24],
      ...arcPts(45, 13, 14, 13, Math.PI * 0.72, Math.PI * 2.28, 10),
      [58, 24], [90, 24], [90, 52],
      ...arcPts(101, 65, 13, 14, -Math.PI * 0.78, Math.PI * 0.78, 10),
      [90, 78], [90, 108], [58, 108],
      ...arcPts(45, 97, 14, 13, Math.PI * 0.28, -Math.PI * 1.28, 10),
      [32, 108], [0, 108],
    ];
    k.poly(pts, { fill: C.blue, sw: 2 });
  }, "vn-fcca580b"],

  // --- New thinking shapes (8) ---

  ["Maze", "maze, labyrinth, problem, stuck, path, complexity", (k) => {
    k.rect(0, 0, 120, 120, { fill: C.paper, sw: 2, sharp: true });
    // Internal walls
    k.line([[0, 30], [60, 30], [60, 60]], { sw: 2 });
    k.line([[90, 0], [90, 60], [30, 60], [30, 90]], { sw: 2 });
    k.line([[60, 90], [120, 90]], { sw: 2 });
    k.line([[60, 90], [60, 120]], { sw: 2 });
    // Suggested solution thread
    k.arrow([[14, 14], [74, 14], [74, 44], [14, 44], [14, 104], [46, 104]], { sw: 1, stroke: C.teal, strokeStyle: "dashed" });
  }],

  ["Crossroads", "crossroads, choice, decision, fork, options, path", (k) => {
    // Vertical and horizontal intersecting roads
    k.rect(48, 0, 32, 128, { fill: C.sand, sw: 2, sharp: true });
    k.rect(0, 48, 128, 32, { fill: C.sand, sw: 2, sharp: true });
    k.rect(50, 50, 28, 28, { fill: C.sand, stroke: C.sand, sw: 1, sharp: true });
    // Direction arrows
    k.arrow([[64, 58], [64, 12]], { sw: 2, stroke: C.teal });
    k.arrow([[70, 64], [116, 64]], { sw: 2, stroke: C.blueInk });
    k.arrow([[58, 64], [12, 64]], { sw: 2, stroke: C.amberInk });
  }],

  ["Magnet", "magnet, attract, pull, focus, gravity, draw", (k) => {
    const outer = [
      [14, 0], [14, 56],
      ...arcPts(52, 56, 38, 38, Math.PI, 0, 12),
      [90, 0], [66, 0], [66, 56],
      ...arcPts(52, 56, 14, 14, 0, Math.PI, 10),
      [38, 0],
    ];
    k.poly(outer, { fill: C.coral, sw: 2 });
    k.rect(14, 0, 24, 18, { fill: C.paper, sw: 2, sharp: true });
    k.rect(66, 0, 24, 18, { fill: C.paper, sw: 2, sharp: true });
    // Field lines above poles
    k.line(arcPts(52, 4, 24, 14, Math.PI * 1.15, Math.PI * 1.85, 6), { curved: true, sw: 1, stroke: C.blueInk, strokeStyle: "dashed" });
    k.line(arcPts(52, -4, 36, 18, Math.PI * 1.15, Math.PI * 1.85, 6), { curved: true, sw: 1, stroke: C.blueInk, strokeStyle: "dashed" });
  }],

  ["Lens and focus", "lens, focus, converge, clarity, optics, beam", (k) => {
    // Incoming parallel rays
    for (const y of [22, 50, 78]) {
      k.line([[0, y], [52, y]], { sw: 2, stroke: C.muted });
    }
    // Biconvex lens
    const lens = [
      ...cubicPts([58, 6], [76, 32], [76, 68], [58, 94], 8),
      ...cubicPts([58, 94], [40, 68], [40, 32], [58, 6], 8).slice(1),
    ];
    k.poly(lens, { fill: C.blue, opacity: 75, sw: 2, curved: true });
    // Converging rays to bright focal point
    k.line([[66, 22], [134, 50]], { sw: 2, stroke: C.amberInk });
    k.line([[68, 50], [134, 50]], { sw: 2, stroke: C.amberInk });
    k.line([[66, 78], [134, 50]], { sw: 2, stroke: C.amberInk });
    k.poly(starPts(142, 50, 14, 5, 6), { fill: C.yellow, stroke: C.amberInk, sw: 1 });
  }],

  ["Spark", "spark, flash, inspiration, burst, glint, idea", (k) => {
    k.poly(starPts(52, 54, 46, 12, 4), { fill: C.yellow, stroke: C.amberInk, sw: 2 });
    k.poly(starPts(94, 20, 16, 5, 4), { fill: C.yellow, stroke: C.amberInk, sw: 1 });
    k.poly(starPts(16, 86, 12, 4, 4), { fill: C.blue, stroke: C.blueInk, sw: 1 });
  }],

  ["Idea cloud", "brainstorm, idea, cloud, imagination, creativity, thought", (k) => {
    k.poly(cloudPts(78, 56, 66, 42, 9), { fill: C.paper, sw: 2, curved: true });
    // Small glowing bulb inside cloud
    k.circle(78, 46, 16, { fill: C.yellow, sw: 2 });
    k.rect(71, 62, 14, 9, { fill: C.sand, sw: 1 });
    k.line([[78, 22], [78, 27]], { sw: 1, stroke: C.amberInk });
    k.line([[56, 36], [60, 39]], { sw: 1, stroke: C.amberInk });
    k.line([[100, 36], [96, 39]], { sw: 1, stroke: C.amberInk });
  }],

  ["Compass rose", "compass, north, orientation, direction, guiding, star", (k) => {
    k.poly(starPts(64, 64, 46, 14, 4), { fill: C.blue, sw: 2 });
    k.poly(starPts(64, 64, 30, 10, 4, -Math.PI / 4), { fill: C.yellow, sw: 1 });
    k.circle(64, 64, 6, { fill: C.paper, sw: 1 });
    k.text("N", 64, 6, { size: 14, color: C.redInk });
    k.text("S", 64, 122, { size: 13, color: C.subtle });
    k.text("E", 122, 64, { size: 13, color: C.subtle });
    k.text("W", 6, 64, { size: 13, color: C.subtle });
  }],

  ["Connection dots", "network, nodes, graph, links, synthesis, dots", (k) => {
    const pts = [[18, 52], [58, 14], [114, 28], [76, 86], [126, 82]];
    const edges = [[0, 1], [1, 2], [0, 3], [1, 3], [2, 3], [2, 4], [3, 4]];
    for (const [a, b] of edges) {
      k.line([pts[a], pts[b]], { sw: 2, stroke: C.subtle });
    }
    const fills = [C.blue, C.yellow, C.green, C.coral, C.sand];
    pts.forEach(([x, y], i) => {
      k.circle(x, y, 10, { fill: fills[i], sw: 2 });
    });
  }],
]);
