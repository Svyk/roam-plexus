import { C, arcPts, defineCategory } from "./kit.js";

// Devices, screens, data, networks, code, AI, and engineering (12 shapes).
export const TECH_SHAPES = defineCategory("tech", [
  ["Rocket", "rocket, launch, startup, speed, space, ship", (k) => {
    k.poly([[36, 94], [52, 94], [44, 118]], { fill: C.yellow, sw: 2 });
    k.poly([[24, 68], [6, 96], [28, 92]], { fill: C.coral, sw: 2 });
    k.poly([[64, 68], [82, 96], [60, 92]], { fill: C.coral, sw: 2 });
    k.poly([
      [44, 0], [64, 28], [66, 74], [58, 94], [30, 94], [22, 74], [24, 28],
    ], { fill: C.paper, sw: 2, curved: true });
    k.circle(44, 46, 11, { fill: C.blue, sw: 2 });
  }, "vn-c46743f1"],

  ["Chain link", "link, url, chain, connection, web, bond", (k) => {
    k.rect(8, 28, 64, 34, { fill: C.none, sw: 3, stroke: C.ink, angle: -0.55 });
    k.rect(42, 16, 64, 34, { fill: C.none, sw: 3, stroke: C.teal, angle: -0.55 });
  }, "vn-80c94a26"],

  // --- New tech shapes (10) ---

  ["Laptop", "laptop, computer, notebook, work, device, screen", (k) => {
    k.rect(14, 0, 104, 68, { fill: C.paper, sw: 2 });
    k.rect(22, 8, 88, 52, { fill: C.blue, opacity: 60, sw: 1, sharp: true });
    k.poly([[10, 70], [122, 70], [132, 86], [0, 86]], { fill: C.sand, sw: 2 });
    k.line([[54, 78], [78, 78]], { sw: 1, stroke: C.subtle });
  }],

  ["Monitor", "monitor, desktop, display, screen, computer, workspace", (k) => {
    k.rect(0, 0, 128, 84, { fill: C.paper, sw: 2 });
    k.rect(8, 8, 112, 62, { fill: C.blue, opacity: 55, sw: 1, sharp: true });
    k.rect(54, 84, 20, 18, { fill: C.sand, sw: 2, sharp: true });
    k.line([[34, 102], [94, 102]], { sw: 2, stroke: C.ink });
  }],

  ["Server", "server, rack, host, backend, compute, infrastructure", (k) => {
    for (let i = 0; i < 3; i++) {
      const y = i * 36;
      k.rect(0, y, 104, 30, { fill: i === 0 ? C.blue : C.sand, sw: 2 });
      k.circle(16, y + 15, 4, { fill: i === 0 ? C.green : C.yellow, sw: 1 });
      k.circle(30, y + 15, 4, { fill: C.paper, sw: 1 });
      k.line([[54, y + 11], [90, y + 11]], { sw: 1, stroke: C.subtle });
      k.line([[54, y + 19], [90, y + 19]], { sw: 1, stroke: C.subtle });
    }
  }],

  ["Database cylinder", "database, storage, sql, data, cylinder, store", (k) => {
    k.rect(0, 16, 92, 84, { fill: C.blue, sw: 2, sharp: true });
    k.ellipse(0, 84, 92, 26, { fill: C.blue, sw: 2 });
    k.ellipse(0, 0, 92, 26, { fill: C.paper, sw: 2 });
    k.line(arcPts(46, 44, 46, 12, 0.05, Math.PI - 0.05, 10), { curved: true, sw: 1, stroke: C.blueInk });
    k.line(arcPts(46, 70, 46, 12, 0.05, Math.PI - 0.05, 10), { curved: true, sw: 1, stroke: C.blueInk });
  }],

  ["Cloud upload", "cloud, upload, sync, backup, deploy, transfer", (k) => {
    const pts = [
      [24, 70],
      ...arcPts(28, 52, 20, 18, Math.PI * 0.5, Math.PI * 1.45, 7),
      ...arcPts(62, 34, 28, 24, Math.PI * 1.05, Math.PI * 1.95, 8),
      ...arcPts(96, 50, 20, 20, -Math.PI * 0.55, Math.PI * 0.5, 7),
    ];
    k.poly(pts, { fill: C.paper, sw: 2, curved: true });
    k.arrow([[62, 92], [62, 44]], { sw: 2, stroke: C.teal });
  }],

  ["Wi-Fi", "wifi, wireless, signal, network, internet, radio", (k) => {
    k.circle(54, 78, 7, { fill: C.teal, sw: 2 });
    k.line(arcPts(54, 78, 22, 22, Math.PI * 1.25, Math.PI * 1.75, 8), { curved: true, sw: 2, stroke: C.teal });
    k.line(arcPts(54, 78, 40, 40, Math.PI * 1.25, Math.PI * 1.75, 10), { curved: true, sw: 2, stroke: C.blueInk });
    k.line(arcPts(54, 78, 58, 58, Math.PI * 1.25, Math.PI * 1.75, 12), { curved: true, sw: 2, stroke: C.ink });
  }],

  ["Battery", "battery, power, charge, energy, level, fuel", (k) => {
    k.rect(0, 12, 104, 52, { fill: C.paper, sw: 2 });
    k.rect(104, 26, 10, 24, { fill: C.sand, sw: 2, sharp: true });
    k.rect(8, 20, 24, 36, { fill: C.green, sw: 1, sharp: true });
    k.rect(38, 20, 24, 36, { fill: C.green, sw: 1, sharp: true });
    k.rect(68, 20, 24, 36, { fill: C.yellow, sw: 1, sharp: true });
  }],

  ["Code brackets", "code, brackets, programming, dev, html, syntax", (k) => {
    k.line([[36, 14], [4, 46], [36, 78]], { sw: 2, stroke: C.blueInk });
    k.line([[72, 6], [48, 86]], { sw: 2, stroke: C.teal });
    k.line([[84, 14], [116, 46], [84, 78]], { sw: 2, stroke: C.blueInk });
  }],

  ["Robot", "robot, ai, bot, automation, agent, machine", (k) => {
    k.line([[52, 0], [52, 22]], { sw: 2, stroke: C.ink });
    k.circle(52, 4, 6, { fill: C.coral, sw: 2 });
    k.rect(10, 22, 84, 72, { fill: C.blue, sw: 2 });
    k.rect(0, 46, 10, 24, { fill: C.sand, sw: 2 });
    k.rect(94, 46, 10, 24, { fill: C.sand, sw: 2 });
    k.circle(34, 52, 9, { fill: C.yellow, sw: 2 });
    k.circle(70, 52, 9, { fill: C.yellow, sw: 2 });
    k.rect(30, 74, 44, 10, { fill: C.paper, sw: 1 });
    k.line([[44, 74], [44, 84]], { sw: 1 });
    k.line([[60, 74], [60, 84]], { sw: 1 });
  }],

  ["Microchip", "chip, cpu, processor, silicon, hardware, circuit", (k) => {
    k.rect(20, 20, 68, 68, { fill: C.sand, sw: 2 });
    k.rect(34, 34, 40, 40, { fill: C.blue, sw: 1 });
    for (const p of [34, 54, 74]) {
      k.line([[p, 2], [p, 20]], { sw: 2, stroke: C.ink });
      k.line([[p, 88], [p, 106]], { sw: 2, stroke: C.ink });
      k.line([[2, p], [20, p]], { sw: 2, stroke: C.ink });
      k.line([[88, p], [106, p]], { sw: 2, stroke: C.ink });
    }
  }],
]);
