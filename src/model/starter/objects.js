import { C, arcPts, defineCategory, gearPts } from "./kit.js";

// Everyday objects, tools, office items, and reading props (18 shapes).
export const OBJECTS_SHAPES = defineCategory("objects", [
  ["Key", "key, unlock, access, solution, secret, opener", (k) => {
    k.circle(28, 32, 24, { fill: C.yellow, sw: 2 });
    k.circle(24, 32, 8, { fill: C.paper, sw: 2 });
    k.line([[52, 32], [116, 32]], { sw: 2 });
    k.line([[86, 32], [86, 48]], { sw: 2 });
    k.line([[104, 32], [104, 52]], { sw: 2 });
  }, "vn-52c01da0"],

  ["Compass", "compass, direction, navigation, guide, north, wayfinding", (k) => {
    k.circle(52, 52, 48, { fill: C.paper, sw: 2 });
    k.circle(52, 52, 40, { fill: C.none, sw: 1, stroke: C.muted });
    k.line([[52, 6], [52, 14]], { sw: 2 });
    k.line([[52, 90], [52, 98]], { sw: 1 });
    k.line([[6, 52], [14, 52]], { sw: 1 });
    k.line([[90, 52], [98, 52]], { sw: 1 });
    k.poly([[52, 18], [62, 52], [42, 52]], { fill: C.coral, sw: 2 });
    k.poly([[42, 52], [62, 52], [52, 86]], { fill: C.blue, sw: 2 });
    k.circle(52, 52, 4, { fill: C.ink, sw: 1 });
  }, "vn-3dc9aa7b"],

  ["Hourglass", "hourglass, time, timer, sand, deadline, patience", (k) => {
    k.rect(8, 0, 68, 10, { fill: C.sand, sw: 2 });
    k.rect(8, 102, 68, 10, { fill: C.sand, sw: 2 });
    k.poly([[16, 10], [68, 10], [42, 56], [68, 102], [16, 102], [42, 56]], { fill: C.paper, sw: 2 });
    k.poly([[26, 26], [58, 26], [42, 52]], { fill: C.yellow, sw: 1 });
    k.poly([[42, 74], [62, 100], [22, 100]], { fill: C.yellow, sw: 1 });
    k.line([[42, 56], [42, 74]], { sw: 1, stroke: C.amberInk, strokeStyle: "dotted" });
  }, "vn-2fa0f639"],

  ["Gear", "gear, cog, system, settings, process, mechanics", (k) => {
    k.poly(gearPts(52, 52, 48, 35, 8), { fill: C.sand, sw: 2 });
    k.circle(52, 52, 18, { fill: C.paper, sw: 2 });
  }, "vn-78619cf2"],

  ["Stack of books", "books, stack, reading, library, study, knowledge", (k) => {
    k.rect(0, 68, 106, 26, { fill: C.blue, sw: 2 });
    k.line([[14, 68], [14, 94]], { sw: 1 });
    k.line([[90, 77], [104, 77]], { sw: 1 });
    k.line([[90, 85], [104, 85]], { sw: 1 });
    k.rect(10, 40, 102, 26, { fill: C.green, sw: 2 });
    k.line([[24, 40], [24, 66]], { sw: 1 });
    k.line([[96, 49], [110, 49]], { sw: 1 });
    k.line([[96, 57], [110, 57]], { sw: 1 });
    k.rect(4, 12, 98, 26, { fill: C.coral, sw: 2 });
    k.line([[18, 12], [18, 38]], { sw: 1 });
    k.line([[86, 21], [100, 21]], { sw: 1 });
    k.line([[86, 29], [100, 29]], { sw: 1 });
  }, "vn-9193ea8e"],

  ["Open book", "book, open, read, pages, study, journal", (k) => {
    k.poly([[4, 14], [32, 6], [62, 16], [62, 84], [32, 74], [4, 82]], { fill: C.paper, sw: 2, curved: true });
    k.poly([[62, 16], [92, 6], [120, 14], [120, 82], [92, 74], [62, 84]], { fill: C.paper, sw: 2, curved: true });
    for (const dy of [28, 42, 56]) {
      k.line([[16, dy], [50, dy + 2]], { sw: 1, stroke: C.muted });
      k.line([[74, dy + 2], [108, dy]], { sw: 1, stroke: C.muted });
    }
    k.line([[62, 16], [62, 86]], { sw: 2, stroke: C.ink });
  }, "vn-3d6ca44a"],

  ["Pen", "pen, pencil, write, draw, edit, note", (k) => {
    k.poly([[26, 74], [86, 14], [102, 30], [42, 90]], { fill: C.yellow, sw: 2 });
    k.poly([[86, 14], [98, 2], [114, 18], [102, 30]], { fill: C.coral, sw: 2 });
    k.poly([[26, 74], [42, 90], [10, 106]], { fill: C.sand, sw: 2 });
    k.poly([[16, 94], [22, 100], [10, 106]], { fill: C.ink, sw: 1 });
  }, "vn-2fea36bc"],

  ["Flag", "flag, milestone, marker, finish, goal, banner", (k) => {
    k.line([[12, 0], [12, 108]], { sw: 2, stroke: C.ink });
    k.circle(12, 4, 4, { fill: C.yellow, sw: 1 });
    k.poly([[12, 10], [48, 4], [88, 16], [88, 56], [48, 44], [12, 52]], { fill: C.coral, sw: 2, curved: true });
  }, "vn-e5799b73"],

  ["Anchor", "anchor, stability, ground, stay, harbor, core", (k) => {
    k.circle(48, 14, 10, { fill: C.yellow, sw: 2 });
    k.line([[24, 38], [72, 38]], { sw: 2 });
    k.line([[48, 24], [48, 96]], { sw: 2 });
    k.line(arcPts(48, 60, 38, 36, 0.25, Math.PI - 0.25, 12), { curved: true, sw: 2 });
    k.poly([[12, 66], [4, 78], [20, 76]], { fill: C.blue, sw: 2 });
    k.poly([[84, 66], [92, 78], [76, 76]], { fill: C.blue, sw: 2 });
  }, "vn-585b71a8"],

  // --- New object shapes (9) ---

  ["Clock", "clock, time, schedule, watch, deadline, hour", (k) => {
    k.circle(52, 52, 48, { fill: C.paper, sw: 2 });
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const r0 = i % 3 === 0 ? 36 : 40;
      k.line([
        [52 + r0 * Math.cos(a), 52 + r0 * Math.sin(a)],
        [52 + 44 * Math.cos(a), 52 + 44 * Math.sin(a)],
      ], { sw: i % 3 === 0 ? 2 : 1 });
    }
    k.line([[52, 52], [32, 36]], { sw: 2, stroke: C.ink });
    k.line([[52, 52], [74, 32]], { sw: 2, stroke: C.teal });
    k.circle(52, 52, 4, { fill: C.ink, sw: 1 });
  }],

  ["Calendar", "calendar, date, schedule, plan, month, event", (k) => {
    k.rect(0, 12, 104, 96, { fill: C.paper, sw: 2 });
    k.rect(0, 12, 104, 28, { fill: C.coral, sw: 2 });
    // Binding rings
    k.rect(22, 0, 10, 20, { fill: C.sand, sw: 2 });
    k.rect(72, 0, 10, 20, { fill: C.sand, sw: 2 });
    // Grid dots
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        k.rect(14 + c * 21, 50 + r * 17, 12, 10, {
          fill: r === 1 && c === 2 ? C.yellow : C.none,
          stroke: C.subtle,
          sw: 1,
          sharp: true,
        });
      }
    }
  }],

  ["Envelope", "envelope, mail, letter, email, message, send", (k) => {
    k.rect(0, 0, 124, 82, { fill: C.paper, sw: 2, sharp: true });
    k.poly([[0, 0], [62, 48], [124, 0]], { fill: C.sand, sw: 2 });
    k.line([[0, 82], [44, 36]], { sw: 1, stroke: C.muted });
    k.line([[124, 82], [80, 36]], { sw: 1, stroke: C.muted });
  }],

  ["Smartphone", "phone, mobile, smartphone, call, device, handheld", (k) => {
    k.rect(0, 0, 64, 114, { fill: C.sand, sw: 2 });
    k.rect(7, 14, 50, 80, { fill: C.blue, opacity: 60, sw: 1, sharp: true });
    k.line([[24, 7], [40, 7]], { sw: 1, stroke: C.subtle });
    k.circle(32, 104, 4, { fill: C.paper, sw: 1 });
  }],

  ["Camera", "camera, photo, snapshot, capture, lens, picture", (k) => {
    k.rect(78, 4, 20, 12, { fill: C.sand, sw: 2 });
    k.poly([[28, 16], [38, 0], [72, 0], [82, 16]], { fill: C.sand, sw: 2 });
    k.rect(0, 16, 120, 76, { fill: C.paper, sw: 2 });
    k.circle(60, 54, 24, { fill: C.blue, sw: 2 });
    k.circle(60, 54, 12, { fill: C.paper, sw: 1 });
    k.circle(18, 32, 5, { fill: C.yellow, sw: 1 });
  }],

  ["Coffee cup", "coffee, tea, mug, break, drink, warm", (k) => {
    // Steam wisps
    k.line([[32, 24], [28, 12], [36, 0]], { curved: true, sw: 1, stroke: C.muted });
    k.line([[52, 22], [48, 10], [56, 0]], { curved: true, sw: 1, stroke: C.muted });
    // Handle
    k.line(arcPts(80, 60, 18, 16, -Math.PI * 0.45, Math.PI * 0.45, 8), { curved: true, sw: 2 });
    // Mug body + saucer
    k.poly([[12, 34], [82, 34], [76, 92], [18, 92]], { fill: C.yellow, sw: 2 });
    k.ellipse(4, 90, 86, 14, { fill: C.sand, sw: 2 });
  }],

  ["Wrench", "wrench, tool, fix, repair, build, spanner", (k) => {
    const pts = [
      [18, 6], [32, 20], [22, 30], [8, 16],
      [4, 26], [14, 42], [32, 44], [86, 98],
      [98, 98], [104, 92], [104, 80], [50, 26], [48, 8], [32, 0],
    ];
    k.poly(pts, { fill: C.sand, sw: 2 });
    k.circle(92, 86, 5, { fill: C.paper, sw: 1 });
  }],

  ["Padlock", "lock, security, private, safe, protect, closed", (k) => {
    // U-shaped shackle
    const shackle = [
      [24, 46],
      ...arcPts(48, 28, 24, 24, Math.PI, Math.PI * 2, 10),
      [72, 46],
    ];
    k.line(shackle, { curved: true, sw: 2, stroke: C.subtle });
    // Lock body
    k.rect(8, 46, 80, 62, { fill: C.yellow, sw: 2 });
    k.circle(48, 70, 7, { fill: C.ink, sw: 1 });
    k.line([[48, 77], [48, 92]], { sw: 2, stroke: C.ink });
  }],

  ["Trophy", "trophy, award, win, prize, champion, achievement", (k) => {
    // Side handles
    k.line(arcPts(22, 34, 16, 18, Math.PI * 0.55, Math.PI * 1.45, 8), { curved: true, sw: 2 });
    k.line(arcPts(86, 34, 16, 18, -Math.PI * 0.45, Math.PI * 0.45, 8), { curved: true, sw: 2 });
    // Cup bowl
    k.poly([[22, 10], [86, 10], [78, 56], [54, 72], [30, 56]], { fill: C.yellow, sw: 2 });
    // Stem + base
    k.rect(48, 72, 12, 22, { fill: C.yellow, sw: 2, sharp: true });
    k.rect(28, 94, 52, 16, { fill: C.sand, sw: 2 });
  }],
]);
