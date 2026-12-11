import { C, arcPts, cloudPts, cubicPts, defineCategory } from "./kit.js";

// Plants, weather, landscapes, buildings, and world travel (11 shapes).
export const NATURE_SHAPES = defineCategory("nature", [
  ["Seedling", "plant, sprout, growth, start, seed, nature", (k) => {
    k.poly(arcPts(50, 96, 42, 16, Math.PI, Math.PI * 2, 10), { fill: C.sand, sw: 2, curved: true });
    k.line([[50, 82], [50, 44]], { curved: true, sw: 2, stroke: C.teal });
    k.poly([
      ...cubicPts([50, 52], [32, 22], [4, 24], [8, 48], 6),
      ...cubicPts([8, 48], [18, 62], [38, 60], [50, 52], 6).slice(1),
    ], { fill: C.green, sw: 2, curved: true });
    k.poly([
      ...cubicPts([50, 44], [64, 14], [94, 14], [90, 38], 6),
      ...cubicPts([90, 38], [82, 54], [62, 52], [50, 44], 6).slice(1),
    ], { fill: C.green, sw: 2, curved: true });
  }, "vn-bb6bb9cc"],

  // --- New nature & places shapes (10) ---

  ["Sun", "sun, daylight, energy, bright, warm, weather", (k) => {
    k.circle(54, 54, 26, { fill: C.yellow, stroke: C.amberInk, sw: 2 });
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r1 = i % 2 === 0 ? 50 : 44;
      k.line([
        [54 + 34 * Math.cos(a), 54 + 34 * Math.sin(a)],
        [54 + r1 * Math.cos(a), 54 + r1 * Math.sin(a)],
      ], { sw: 2, stroke: C.amberInk });
    }
  }],

  ["Moon", "moon, night, sleep, crescent, lunar, calm", (k) => {
    const crescent = [
      ...arcPts(52, 52, 42, 42, -Math.PI * 0.35, -Math.PI * 1.65, 14),
      ...arcPts(72, 52, 37, 37, Math.PI * 0.5, Math.PI * 1.5, 10),
    ];
    k.poly(crescent, { fill: C.yellow, sw: 2, curved: true });
    k.circle(78, 26, 4, { fill: C.blue, sw: 1 });
    k.circle(92, 48, 3, { fill: C.blue, sw: 1 });
  }],

  ["Cloud", "cloud, sky, weather, overcast, air, soft", (k) => {
    const pts = [
      [24, 72],
      ...arcPts(28, 52, 22, 20, Math.PI * 0.5, Math.PI * 1.45, 7),
      ...arcPts(60, 34, 28, 24, Math.PI * 1.05, Math.PI * 1.95, 8),
      ...arcPts(94, 50, 22, 22, -Math.PI * 0.55, Math.PI * 0.5, 7),
    ];
    k.poly(pts, { fill: C.blue, opacity: 70, sw: 2, curved: true });
  }],

  ["Rain cloud", "rain, storm, shower, weather, drops, cloud", (k) => {
    const pts = [
      [24, 60],
      ...arcPts(28, 42, 20, 18, Math.PI * 0.5, Math.PI * 1.45, 7),
      ...arcPts(58, 26, 26, 22, Math.PI * 1.05, Math.PI * 1.95, 8),
      ...arcPts(90, 40, 20, 20, -Math.PI * 0.55, Math.PI * 0.5, 7),
    ];
    k.poly(pts, { fill: C.sand, sw: 2, curved: true });
    for (const x of [34, 58, 82]) {
      k.line([[x, 72], [x - 8, 94]], { sw: 2, stroke: C.blueInk });
    }
  }],

  ["Lightning bolt", "lightning, bolt, power, energy, zap, storm", (k) => {
    k.poly([
      [48, 0], [10, 56], [40, 56], [24, 108], [80, 44], [48, 44],
    ], { fill: C.yellow, stroke: C.amberInk, sw: 2 });
  }],

  ["Mountain range", "mountains, peaks, range, landscape, nature, hills", (k) => {
    k.poly([[68, 100], [116, 22], [164, 100]], { fill: C.blue, sw: 2 });
    k.poly([[0, 100], [50, 12], [102, 100]], { fill: C.sand, sw: 2 });
    k.poly([[112, 100], [150, 44], [190, 100]], { fill: C.green, sw: 2 });
    k.poly([[36, 36], [50, 12], [64, 36], [54, 32], [44, 36]], { fill: C.paper, sw: 1 });
  }],

  ["Tree", "tree, forest, nature, canopy, growth, wood", (k) => {
    k.poly([[44, 72], [60, 72], [64, 118], [40, 118]], { fill: C.sand, sw: 2 });
    k.poly(cloudPts(52, 42, 42, 34, 8), { fill: C.green, sw: 2, curved: true });
    k.line([[52, 74], [38, 56]], { sw: 1, stroke: C.subtle });
    k.line([[52, 70], [66, 54]], { sw: 1, stroke: C.subtle });
  }],

  ["Leaf", "leaf, eco, botanical, plant, organic, green", (k) => {
    const blade = [
      ...cubicPts([14, 94], [10, 42], [48, 10], [96, 8], 10),
      ...cubicPts([96, 8], [94, 58], [62, 92], [14, 94], 10).slice(1),
    ];
    k.poly(blade, { fill: C.green, sw: 2, curved: true });
    k.line([[6, 102], [82, 22]], { curved: true, sw: 2, stroke: C.teal });
    k.line([[38, 68], [32, 46]], { sw: 1, stroke: C.teal });
    k.line([[56, 50], [72, 54]], { sw: 1, stroke: C.teal });
  }],

  ["House", "house, home, building, shelter, roof, place", (k) => {
    k.rect(80, 14, 14, 30, { fill: C.sand, sw: 2, sharp: true });
    k.rect(18, 48, 84, 64, { fill: C.paper, sw: 2, sharp: true });
    k.poly([[6, 52], [60, 8], [114, 52]], { fill: C.coral, sw: 2 });
    k.rect(48, 76, 24, 36, { fill: C.sand, sw: 2, sharp: true });
    k.rect(26, 62, 16, 16, { fill: C.blue, sw: 1, sharp: true });
    k.rect(78, 62, 16, 16, { fill: C.blue, sw: 1, sharp: true });
  }],

  ["Globe", "globe, earth, world, global, planet, travel", (k) => {
    k.circle(52, 52, 48, { fill: C.blue, opacity: 75, sw: 2 });
    k.ellipse(28, 4, 48, 96, { fill: C.none, sw: 1, stroke: C.blueInk });
    k.line([[52, 4], [52, 100]], { sw: 1, stroke: C.blueInk });
    k.line([[4, 52], [100, 52]], { sw: 1, stroke: C.blueInk });
    k.line(arcPts(52, 20, 42, 14, 0.1, Math.PI - 0.1, 8), { curved: true, sw: 1, stroke: C.blueInk });
    k.line(arcPts(52, 84, 42, 14, Math.PI + 0.1, Math.PI * 2 - 0.1, 8), { curved: true, sw: 1, stroke: C.blueInk });
  }],
]);
