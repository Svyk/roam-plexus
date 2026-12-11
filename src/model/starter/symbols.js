import { C, arcPts, cubicPts, defineCategory, starPts } from "./kit.js";

// Symbols, badges, numbers, checkboxes, emphasis marks, and indicators (21 shapes).
export const SYMBOLS_SHAPES = defineCategory("symbols", [
  ["Warning", "warning, alert, caution, danger, triangle, attention", (k) => {
    k.poly([[52, 4], [102, 92], [2, 92]], { fill: C.yellow, sw: 2 });
    k.line([[52, 32], [52, 64]], { sw: 3, stroke: C.ink });
    k.circle(52, 78, 4, { fill: C.ink, sw: 1 });
  }, "vn-06bc28bb"],

  ["Check", "check, done, yes, approve, correct, tick", (k) => {
    k.circle(44, 44, 40, { fill: C.green, sw: 2 });
    k.line([[24, 46], [38, 60], [66, 28]], { sw: 3, stroke: C.teal });
  }, "vn-8ae2711b"],

  ["Cross", "cross, no, cancel, wrong, reject, close", (k) => {
    k.circle(44, 44, 40, { fill: C.coral, sw: 2 });
    k.line([[28, 28], [60, 60]], { sw: 3, stroke: C.redInk });
    k.line([[60, 28], [28, 60]], { sw: 3, stroke: C.redInk });
  }, "vn-9b73580f"],

  ["Question mark", "question, help, unknown, ask, query, doubt", (k) => {
    k.circle(44, 44, 40, { fill: C.blue, sw: 2 });
    const hook = [
      ...arcPts(44, 34, 14, 13, Math.PI * 1.05, Math.PI * 2.25, 10),
      [44, 50], [44, 56],
    ];
    k.line(hook, { curved: true, sw: 3, stroke: C.ink });
    k.circle(44, 67, 3.5, { fill: C.ink, sw: 1 });
  }, "vn-a64e3626"],

  ["Star", "star, favorite, rating, highlight, best, award", (k) => {
    k.poly(starPts(48, 50, 46, 20, 5), { fill: C.yellow, sw: 2 });
  }, "vn-79b33e5d"],

  // --- New symbol shapes (16) ---

  ["Number 1 badge", "one, first, number, step, badge, circle", (k) => {
    k.circle(34, 34, 32, { fill: C.blue, sw: 2 });
    k.text("1", 34, 34, { size: 30, color: C.ink });
  }],

  ["Number 2 badge", "two, second, number, step, badge, circle", (k) => {
    k.circle(34, 34, 32, { fill: C.green, sw: 2 });
    k.text("2", 34, 34, { size: 30, color: C.ink });
  }],

  ["Number 3 badge", "three, third, number, step, badge, circle", (k) => {
    k.circle(34, 34, 32, { fill: C.yellow, sw: 2 });
    k.text("3", 34, 34, { size: 30, color: C.ink });
  }],

  ["Number 4 badge", "four, fourth, number, step, badge, circle", (k) => {
    k.circle(34, 34, 32, { fill: C.coral, sw: 2 });
    k.text("4", 34, 34, { size: 30, color: C.ink });
  }],

  ["Number 5 badge", "five, fifth, number, step, badge, circle", (k) => {
    k.circle(34, 34, 32, { fill: C.sand, sw: 2 });
    k.text("5", 34, 34, { size: 30, color: C.ink });
  }],

  ["Plus / Minus", "plus, minus, math, tradeoff, positive, negative", (k) => {
    k.circle(34, 34, 30, { fill: C.green, sw: 2 });
    k.line([[20, 34], [48, 34]], { sw: 2, stroke: C.teal });
    k.line([[34, 20], [34, 48]], { sw: 2, stroke: C.teal });
    k.circle(106, 34, 30, { fill: C.coral, sw: 2 });
    k.line([[92, 34], [120, 34]], { sw: 2, stroke: C.redInk });
  }],

  ["Infinity", "infinity, endless, loop, forever, unlimited, math", (k) => {
    const pts = [
      ...cubicPts([64, 34], [44, 0], [0, 4], [0, 34], 8),
      ...cubicPts([0, 34], [0, 64], [44, 68], [64, 34], 8).slice(1),
      ...cubicPts([64, 34], [84, 0], [128, 4], [128, 34], 8).slice(1),
      ...cubicPts([128, 34], [128, 64], [84, 68], [64, 34], 8).slice(1),
    ];
    k.line(pts, { curved: true, sw: 2, stroke: C.teal });
  }],

  ["Hashtag", "hashtag, tag, number, topic, pound, label", (k) => {
    k.line([[28, 0], [18, 84]], { sw: 2, stroke: C.blueInk });
    k.line([[64, 0], [54, 84]], { sw: 2, stroke: C.blueInk });
    k.line([[6, 28], [80, 28]], { sw: 2, stroke: C.blueInk });
    k.line([[0, 58], [74, 58]], { sw: 2, stroke: C.blueInk });
  }],

  ["Exclamation", "exclamation, alert, important, bang, emphasis, notice", (k) => {
    k.circle(40, 40, 38, { fill: C.yellow, sw: 2 });
    k.line([[40, 16], [40, 50]], { sw: 2, stroke: C.redInk });
    k.circle(40, 62, 4, { fill: C.redInk, sw: 1 });
  }],

  ["Emphasis lines", "emphasis, rays, accent, highlight, burst, attention", (k) => {
    k.line([[14, 72], [0, 40]], { sw: 2, stroke: C.amberInk });
    k.line([[38, 60], [42, 16]], { sw: 2, stroke: C.amberInk });
    k.line([[64, 70], [88, 42]], { sw: 2, stroke: C.amberInk });
  }],

  ["Star burst", "starburst, pow, callout, highlight, badge, flash", (k) => {
    k.poly(starPts(68, 56, 64, 38, 10), { fill: C.yellow, stroke: C.amberInk, sw: 2 });
    k.text("New!", 68, 56, { size: 19, color: C.redInk });
  }],

  ["Underline swash", "underline, swash, accent, highlight, stroke, emphasis", (k) => {
    k.line(cubicPts([0, 16], [64, 6], [136, 4], [204, 12], 10), { curved: true, sw: 2, stroke: C.teal });
    k.line(cubicPts([24, 28], [84, 20], [132, 20], [180, 24], 8), { curved: true, sw: 1, stroke: C.amberInk });
  }],

  ["Circle-around mark", "circle, handdrawn, encircle, emphasis, focus, loop", (k) => {
    // Organic overlapping hand-drawn oval loop to circle text
    const pts = [];
    const steps = 26;
    for (let i = 0; i <= steps; i++) {
      const a = -0.25 + (i / steps) * (Math.PI * 2 + 0.55);
      const rx = 74 + (i / steps) * 6;
      const ry = 36 + Math.sin(a * 2) * 3;
      pts.push([80 + rx * Math.cos(a), 42 + ry * Math.sin(a)]);
    }
    k.line(pts, { curved: true, sw: 2, stroke: C.redInk });
  }],

  ["Checkbox (empty)", "checkbox, todo, task, unchecked, box, empty", (k) => {
    k.rect(0, 0, 68, 68, { fill: C.paper, sw: 2 });
  }],

  ["Checkbox (checked)", "checkbox, done, complete, checked, task, todo", (k) => {
    k.rect(0, 0, 68, 68, { fill: C.green, sw: 2 });
    k.line([[16, 36], [30, 50], [54, 18]], { sw: 2, stroke: C.teal });
  }],

  ["Trend up arrow", "trend, growth, rise, up, increase, chart", (k) => {
    k.arrow([[0, 74], [38, 44], [62, 58], [110, 6]], { sw: 2, stroke: C.teal });
  }],
]);
