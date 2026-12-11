import { C, arcPts, defineCategory, pieSlicePts } from "./kit.js";

// Charts, tables, gauges, meters, and rating scales (11 shapes).
export const CHART_SHAPES = defineCategory("chart", [
  ["Bar chart", "bar, column, chart, graph, comparison, data", (k) => {
    k.line([[16, 10], [16, 146], [210, 146]], { sw: 2, stroke: C.ink });
    const bars = [
      { h: 52, fill: C.blue },
      { h: 96, fill: C.green },
      { h: 72, fill: C.yellow },
      { h: 122, fill: C.coral },
    ];
    bars.forEach((b, i) => {
      k.rect(34 + i * 42, 146 - b.h, 28, b.h, { fill: b.fill, sw: 2, sharp: true });
    });
  }],

  ["Line chart", "line, trend, graph, growth, series, chart", (k) => {
    k.line([[14, 10], [14, 144], [216, 144]], { sw: 2, stroke: C.ink });
    for (const y of [44, 78, 112]) {
      k.line([[14, y], [210, y]], { sw: 1, stroke: C.muted, strokeStyle: "dotted" });
    }
    const pts = [[30, 122], [74, 92], [116, 104], [160, 56], [202, 28]];
    k.line(pts, { sw: 2, stroke: C.teal });
    for (const [x, y] of pts) {
      k.circle(x, y, 5, { fill: C.yellow, stroke: C.teal, sw: 2 });
    }
  }],

  ["Pie chart", "pie, share, proportion, slices, breakdown, chart", (k) => {
    const cx = 74;
    const cy = 74;
    const r = 68;
    const slices = [
      { a0: -Math.PI / 2, a1: Math.PI * 0.2, fill: C.blue },
      { a0: Math.PI * 0.2, a1: Math.PI * 0.85, fill: C.green },
      { a0: Math.PI * 0.85, a1: Math.PI * 1.25, fill: C.yellow },
      { a0: Math.PI * 1.25, a1: Math.PI * 1.5, fill: C.coral },
    ];
    for (const s of slices) {
      k.poly(pieSlicePts(cx, cy, r, s.a0, s.a1, 10), { fill: s.fill, sw: 2 });
    }
  }],

  ["Donut chart", "donut, ring, kpi, ratio, percentage, chart", (k) => {
    const cx = 76;
    const cy = 76;
    const r = 70;
    k.poly(pieSlicePts(cx, cy, r, -Math.PI / 2, Math.PI * 0.55, 12), { fill: C.teal, opacity: 60, sw: 2 });
    k.poly(pieSlicePts(cx, cy, r, Math.PI * 0.55, Math.PI * 1.15, 10), { fill: C.yellow, sw: 2 });
    k.poly(pieSlicePts(cx, cy, r, Math.PI * 1.15, Math.PI * 1.5, 8), { fill: C.blue, sw: 2 });
    k.circle(cx, cy, 38, { fill: C.paper, sw: 2 });
    k.text("68%", cx, cy, { size: 19, color: C.ink });
  }],

  ["Gauge", "gauge, meter, dial, speedometer, score, level", (k) => {
    const cx = 92;
    const cy = 96;
    const r = 78;
    k.poly(pieSlicePts(cx, cy, r, Math.PI, Math.PI * 1.33, 8), { fill: C.coral, sw: 2 });
    k.poly(pieSlicePts(cx, cy, r, Math.PI * 1.33, Math.PI * 1.67, 8), { fill: C.yellow, sw: 2 });
    k.poly(pieSlicePts(cx, cy, r, Math.PI * 1.67, Math.PI * 2, 8), { fill: C.green, sw: 2 });
    k.poly(pieSlicePts(cx, cy, 42, Math.PI, Math.PI * 2, 12), { fill: C.paper, sw: 2 });
    // Needle pointing to ~75%
    k.arrow([[cx, cy], [cx + 46, cy - 48]], { sw: 2, stroke: C.ink });
    k.circle(cx, cy, 8, { fill: C.ink, sw: 1 });
  }],

  ["Histogram", "histogram, distribution, bell, frequency, stats, bars", (k) => {
    k.line([[10, 130], [218, 130]], { sw: 2, stroke: C.ink });
    const heights = [20, 48, 86, 114, 94, 56, 26];
    heights.forEach((h, i) => {
      k.rect(20 + i * 26, 130 - h, 26, h, {
        fill: i === 3 ? C.teal : C.blue,
        opacity: i === 3 ? 65 : 75,
        sw: 2,
        sharp: true,
      });
    });
  }],

  ["Scatter plot", "scatter, dots, correlation, cluster, xy, plot", (k) => {
    k.line([[14, 10], [14, 146], [210, 146]], { sw: 2, stroke: C.ink });
    k.line([[26, 132], [198, 28]], { sw: 1, stroke: C.teal, strokeStyle: "dashed" });
    const dots = [
      [34, 124], [52, 108], [66, 118], [84, 92], [98, 98],
      [114, 74], [128, 84], [146, 56], [164, 62], [180, 38], [194, 34],
    ];
    for (const [x, y] of dots) {
      k.circle(x, y, 5, { fill: C.blue, stroke: C.blueInk, sw: 2 });
    }
  }],

  ["Table 3x3", "table, grid, matrix, rows, columns, data", (k) => {
    k.rect(0, 0, 270, 148, { fill: C.paper, sw: 2, sharp: true });
    k.rect(0, 0, 270, 38, { fill: C.sand, sw: 2, sharp: true });
    k.line([[90, 0], [90, 148]], { sw: 1, stroke: C.subtle });
    k.line([[180, 0], [180, 148]], { sw: 1, stroke: C.subtle });
    k.line([[0, 76], [270, 76]], { sw: 1, stroke: C.subtle });
    k.line([[0, 112], [270, 112]], { sw: 1, stroke: C.subtle });
    k.text("Col A", 45, 19, { size: 14, color: C.ink });
    k.text("Col B", 135, 19, { size: 14, color: C.ink });
    k.text("Col C", 225, 19, { size: 14, color: C.ink });
  }],

  ["Progress bar", "progress, bar, completion, percent, loading, meter", (k) => {
    k.rect(0, 22, 240, 34, { fill: C.paper, sw: 2 });
    k.rect(2, 24, 168, 30, { fill: C.green, fillStyle: "hachure", stroke: C.teal, sw: 2 });
    k.text("70%", 120, 8, { size: 15, color: C.teal });
  }],

  ["Goal thermometer", "thermometer, goal, target, meter, fundraising, level", (k) => {
    // Tube + bulb outline
    k.rect(22, 0, 28, 122, { fill: C.paper, sw: 2 });
    k.circle(36, 134, 24, { fill: C.coral, sw: 2 });
    // Mercury fill inside tube
    k.rect(27, 46, 18, 76, { fill: C.coral, stroke: C.coral, sw: 1, sharp: true });
    // Measurement ticks
    for (let i = 0; i < 4; i++) {
      const y = 20 + i * 24;
      k.line([[54, y], [68, y]], { sw: 1, stroke: C.subtle });
    }
    k.text("Goal", 86, 20, { size: 13, align: "left", color: C.redInk });
  }],

  ["Rating scale", "scale, likert, slider, spectrum, score, rating", (k) => {
    k.line([[16, 36], [256, 36]], { sw: 2, stroke: C.ink });
    for (let i = 0; i < 5; i++) {
      const x = 16 + i * 60;
      k.line([[x, 26], [x, 46]], { sw: 2, stroke: C.ink });
      k.text(String(i + 1), x, 64, { size: 14, color: C.subtle });
    }
    // Highlighted selection on 4
    k.circle(196, 36, 11, { fill: C.yellow, stroke: C.teal, sw: 2 });
    k.text("Low", 16, 8, { size: 12, color: C.muted });
    k.text("High", 256, 8, { size: 12, color: C.teal });
  }],
]);
