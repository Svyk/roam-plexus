import { C, arcPts, cubicPts, defineCategory, regPolyPts } from "./kit.js";

// Lab glassware, molecules, biology, body, health, and medicine (10 shapes).
export const SCIENCE_SHAPES = defineCategory("science", [
  ["Heart", "heart, health, love, core, emotion, pulse", (k) => {
    const pts = [
      ...cubicPts([50, 26], [38, 0], [0, 4], [0, 36], 8),
      ...cubicPts([0, 36], [0, 64], [28, 80], [50, 98], 8).slice(1),
      ...cubicPts([50, 98], [72, 80], [100, 64], [100, 36], 8).slice(1),
      ...cubicPts([100, 36], [100, 4], [62, 0], [50, 26], 8).slice(1),
    ];
    k.poly(pts, { fill: C.coral, sw: 2, curved: true });
  }, "vn-56313a7f"],

  // --- New science & health shapes (9) ---

  ["Flask", "flask, beaker, chemistry, experiment, lab, potion", (k) => {
    k.rect(34, 0, 32, 10, { fill: C.paper, sw: 2 });
    k.poly([[38, 10], [62, 10], [62, 42], [94, 106], [6, 106], [38, 42]], { fill: C.paper, sw: 2 });
    k.poly([[24, 72], [76, 72], [90, 102], [10, 102]], { fill: C.green, sw: 1 });
    k.circle(44, 86, 4, { fill: C.paper, sw: 1 });
    k.circle(58, 92, 3, { fill: C.paper, sw: 1 });
  }],

  ["Test tube", "tube, sample, lab, test, experiment, chemistry", (k) => {
    k.line([[26, 12], [58, 12]], { sw: 2, stroke: C.ink });
    const tube = [
      [30, 12], [54, 12],
      ...arcPts(42, 90, 12, 12, 0, Math.PI, 8),
    ];
    k.poly(tube, { fill: C.paper, sw: 2 });
    const liquid = [
      [32, 54], [52, 54],
      ...arcPts(42, 88, 10, 10, 0, Math.PI, 8),
    ];
    k.poly(liquid, { fill: C.blue, sw: 1 });
    for (const y of [32, 46, 60, 74]) {
      k.line([[44, y], [52, y]], { sw: 1, stroke: C.subtle });
    }
  }],

  ["Microscope", "microscope, lab, biology, inspect, science, zoom", (k) => {
    // Base + stage
    k.rect(10, 104, 88, 14, { fill: C.sand, sw: 2 });
    k.line([[24, 82], [68, 82]], { sw: 2, stroke: C.ink });
    // Curved C-arm
    k.line(arcPts(52, 66, 36, 36, -Math.PI * 0.45, Math.PI * 0.45, 10), { curved: true, sw: 2, stroke: C.subtle });
    // Angled optical tube + eyepiece
    k.rect(34, 10, 20, 56, { fill: C.blue, sw: 2, angle: 0.3 });
    k.rect(46, 2, 16, 10, { fill: C.yellow, sw: 2, angle: 0.3 });
  }],

  ["Atom", "atom, physics, quantum, nuclear, science, orbit", (k) => {
    k.ellipse(4, 34, 104, 42, { fill: C.none, sw: 2, stroke: C.blueInk, angle: 0 });
    k.ellipse(4, 34, 104, 42, { fill: C.none, sw: 2, stroke: C.teal, angle: Math.PI / 3 });
    k.ellipse(4, 34, 104, 42, { fill: C.none, sw: 2, stroke: C.amberInk, angle: -Math.PI / 3 });
    k.circle(56, 55, 11, { fill: C.coral, sw: 2 });
  }],

  ["Molecule", "molecule, bond, chemistry, compound, structure, benzene", (k) => {
    const hex = regPolyPts(56, 56, 36, 6);
    k.poly(hex, { fill: C.paper, sw: 2 });
    k.circle(56, 56, 20, { fill: C.none, sw: 1, stroke: C.teal, strokeStyle: "dashed" });
    const fills = [C.blue, C.yellow, C.green, C.coral, C.blue, C.yellow];
    hex.forEach(([x, y], i) => {
      k.circle(x, y, 9, { fill: fills[i], sw: 2 });
    });
  }],

  ["DNA helix", "dna, genetics, helix, biology, genome, code", (k) => {
    const s1 = [];
    const s2 = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const y = t * 124;
      const dx = Math.sin(t * Math.PI * 2) * 26;
      s1.push([42 + dx, y]);
      s2.push([42 - dx, y]);
    }
    // Base-pair rungs
    for (let i = 2; i < steps; i += 2) {
      k.line([s1[i], s2[i]], { sw: 1, stroke: C.subtle });
    }
    k.line(s1, { curved: true, sw: 2, stroke: C.blueInk });
    k.line(s2, { curved: true, sw: 2, stroke: C.teal });
  }],

  ["Cell", "cell, biology, nucleus, organism, life, membrane", (k) => {
    k.ellipse(0, 8, 114, 86, { fill: C.green, opacity: 65, sw: 2 });
    k.circle(52, 50, 20, { fill: C.blue, sw: 2 });
    k.circle(52, 50, 7, { fill: C.blueInk, sw: 1 });
    // Organelles
    k.ellipse(78, 30, 18, 10, { fill: C.yellow, sw: 1, angle: 0.4 });
    k.ellipse(20, 62, 16, 9, { fill: C.coral, sw: 1, angle: -0.3 });
    k.circle(84, 66, 5, { fill: C.paper, sw: 1 });
  }],

  ["Pill", "pill, capsule, medicine, health, pharmacy, dose", (k) => {
    // Two-tone capsule tilted at 45 degrees
    const topHalf = [
      ...arcPts(68, 32, 20, 20, -Math.PI * 0.75, Math.PI * 0.25, 10),
      [64.1, 64.1],
      [35.9, 35.9],
    ];
    const botHalf = [
      [64.1, 64.1],
      ...arcPts(32, 68, 20, 20, Math.PI * 0.25, Math.PI * 1.25, 10),
      [35.9, 35.9],
    ];
    k.poly(topHalf, { fill: C.coral, sw: 2 });
    k.poly(botHalf, { fill: C.paper, sw: 2 });
  }],

  ["Heartbeat line", "heartbeat, ecg, pulse, vital, health, monitor", (k) => {
    k.line([
      [0, 52], [30, 52], [42, 36], [52, 52],
      [62, 66], [74, 6], [88, 86], [98, 52],
      [114, 52], [126, 40], [138, 52], [164, 52],
    ], { sw: 2, stroke: C.redInk });
    k.circle(164, 52, 4, { fill: C.redInk, sw: 1 });
  }],
]);
