import { C, arcPts, cloudPts, cubicPts, defineCategory } from "./kit.js";

// Diagrams & mental models: Venn, pyramid, funnel, matrix, cycles, frameworks (22 shapes).
export const DIAGRAM_SHAPES = defineCategory("diagram", [
  ["2-circle Venn", "venn, overlap, intersection, compare, two, circles", (k) => {
    k.circle(78, 80, 74, { fill: C.blue, opacity: 65, sw: 2 });
    k.circle(162, 80, 74, { fill: C.yellow, opacity: 65, sw: 2 });
    k.text("A", 54, 80, { size: 18, color: C.ink });
    k.text("B", 186, 80, { size: 18, color: C.ink });
    k.text("Both", 120, 80, { size: 14, color: C.ink });
  }, "vn-7203f073"],

  ["3-circle Venn", "venn, ikigai, overlap, three, sweetspot, circles", (k) => {
    k.circle(110, 72, 64, { fill: C.yellow, opacity: 60, sw: 2 });
    k.circle(74, 132, 64, { fill: C.blue, opacity: 60, sw: 2 });
    k.circle(146, 132, 64, { fill: C.coral, opacity: 60, sw: 2 });
    k.text("A", 110, 48, { size: 16, color: C.ink });
    k.text("B", 54, 146, { size: 16, color: C.ink });
    k.text("C", 166, 146, { size: 16, color: C.ink });
  }, "vn-1b7207c4"],

  ["3-level pyramid", "pyramid, hierarchy, tiers, maslow, levels, triangle", (k) => {
    k.poly([[0, 210], [260, 210], [218, 140], [42, 140]], { fill: C.green, fillStyle: "hachure", sw: 2 });
    k.poly([[42, 140], [218, 140], [174, 70], [86, 70]], { fill: C.yellow, fillStyle: "hachure", sw: 2 });
    k.poly([[86, 70], [174, 70], [130, 0]], { fill: C.coral, fillStyle: "hachure", sw: 2 });
    k.text("Top", 130, 48, { size: 14, color: C.ink });
    k.text("Middle", 130, 108, { size: 15, color: C.ink });
    k.text("Foundation", 130, 178, { size: 16, color: C.ink });
  }, "vn-f3e9830b"],

  ["Funnel", "funnel, filter, pipeline, distill, conversion, stages", (k) => {
    k.arrow([[40, 0], [40, 26]], { sw: 1, stroke: C.muted });
    k.arrow([[105, 0], [105, 26]], { sw: 1, stroke: C.muted });
    k.arrow([[170, 0], [170, 26]], { sw: 1, stroke: C.muted });
    k.poly([[10, 34], [200, 34], [174, 82], [36, 82]], { fill: C.blue, sw: 2 });
    k.poly([[36, 82], [174, 82], [148, 130], [62, 130]], { fill: C.yellow, sw: 2 });
    k.poly([[62, 130], [148, 130], [124, 178], [86, 178]], { fill: C.green, sw: 2 });
    k.text("Capture", 105, 58, { size: 15, color: C.ink });
    k.text("Filter", 105, 106, { size: 15, color: C.ink });
    k.text("Core", 105, 154, { size: 14, color: C.ink });
    k.arrow([[105, 184], [105, 214]], { sw: 2, stroke: C.teal });
  }, "vn-5528ceaf"],

  ["Iceberg", "iceberg, hidden, surface, depth, subconscious, systems", (k) => {
    k.poly([[130, 0], [178, 72], [82, 72]], { fill: C.paper, sw: 2 });
    k.poly([[82, 72], [178, 72], [220, 144], [164, 224], [84, 210], [42, 136]], { fill: C.blue, fillStyle: "hachure", sw: 2 });
    k.line([[0, 72], [38, 66], [76, 78], [116, 66], [156, 78], [196, 66], [260, 72]], { curved: true, sw: 2, stroke: C.blueInk });
    k.text("Visible", 218, 36, { size: 15, color: C.ink });
    k.text("Hidden", 130, 148, { size: 18, color: C.ink });
  }, "vn-46e97610"],

  ["Timeline (5 ticks)", "timeline, chronology, milestones, history, sequence, ticks", (k) => {
    k.arrow([[0, 52], [350, 52]], { sw: 2, stroke: C.ink });
    const fills = [C.sand, C.yellow, C.blue, C.green, C.coral];
    for (let i = 0; i < 5; i++) {
      const x = 30 + i * 72;
      k.line([[x, 38], [x, 66]], { sw: 2, stroke: C.ink });
      k.circle(x, 52, 7, { fill: fills[i], sw: 2 });
      k.text(`T${i + 1}`, x, i % 2 === 0 ? 18 : 86, { size: 14, color: C.ink });
    }
  }, "vn-0b570208"],

  ["2x2 matrix", "matrix, quadrant, eisenhower, grid, framework, axes", (k) => {
    k.rect(24, 0, 140, 120, { fill: C.blue, opacity: 75, sw: 1, sharp: true });
    k.rect(164, 0, 140, 120, { fill: C.green, opacity: 75, sw: 1, sharp: true });
    k.rect(24, 120, 140, 120, { fill: C.sand, opacity: 75, sw: 1, sharp: true });
    k.rect(164, 120, 140, 120, { fill: C.yellow, opacity: 75, sw: 1, sharp: true });
    k.rect(24, 0, 280, 240, { fill: C.none, sw: 2, sharp: true });
    k.line([[164, 0], [164, 240]], { sw: 2, strokeStyle: "dashed" });
    k.line([[24, 120], [304, 120]], { sw: 2, strokeStyle: "dashed" });
    k.text("Q1", 94, 60, { size: 16, color: C.ink });
    k.text("Q2", 234, 60, { size: 16, color: C.ink });
    k.text("Q3", 94, 180, { size: 16, color: C.ink });
    k.text("Q4", 234, 180, { size: 16, color: C.ink });
    k.text("Y", 8, 120, { size: 15, color: C.muted });
    k.text("X axis", 164, 256, { size: 15, color: C.muted });
  }, "vn-fc85059a"],

  ["T-chart (pros & cons)", "tchart, pros, cons, compare, contrast, table", (k) => {
    k.rect(0, 0, 140, 38, { fill: C.green, sw: 2 });
    k.rect(140, 0, 140, 38, { fill: C.coral, sw: 2 });
    k.text("Pros", 70, 19, { size: 17, color: C.ink });
    k.text("Cons", 210, 19, { size: 17, color: C.ink });
    k.line([[140, 38], [140, 186]], { sw: 2, stroke: C.ink });
    k.line([[0, 38], [280, 38]], { sw: 2, stroke: C.ink });
    for (let i = 0; i < 3; i++) {
      const y = 70 + i * 40;
      k.text("+", 18, y, { size: 16, color: C.teal });
      k.line([[32, y + 4], [124, y + 4]], { sw: 1, stroke: C.muted });
      k.text("−", 158, y, { size: 16, color: C.redInk });
      k.line([[172, y + 4], [264, y + 4]], { sw: 1, stroke: C.muted });
    }
  }, "vn-587ce4d2"],

  ["Stairs", "stairs, steps, progress, growth, ascent, climb", (k) => {
    k.poly([
      [0, 160], [0, 124], [52, 124], [52, 88], [104, 88],
      [104, 52], [156, 52], [156, 16], [212, 16], [212, 160],
    ], { fill: C.sand, sw: 2 });
    k.arrow([[16, 100], [144, 14]], { sw: 2, stroke: C.teal });
    k.text("Progress", 64, 34, { size: 16, color: C.teal });
  }, "vn-7475e855"],

  ["Mountain with flag", "mountain, summit, goal, achievement, peak, milestone", (k) => {
    k.poly([[120, 168], [186, 68], [248, 168]], { fill: C.blue, sw: 2 });
    k.poly([[0, 168], [102, 26], [198, 168]], { fill: C.sand, sw: 2 });
    k.poly([[74, 65], [102, 26], [128, 65], [112, 58], [100, 68], [88, 58]], { fill: C.paper, sw: 1 });
    k.line([[102, 26], [102, 0]], { sw: 2, stroke: C.ink });
    k.poly([[102, 0], [142, 10], [102, 20]], { fill: C.coral, sw: 2 });
    k.text("Goal", 172, 12, { size: 15, color: C.redInk });
  }, "vn-32bb6612"],

  ["Path with signpost", "signpost, choice, path, decision, direction, fork", (k) => {
    k.line([[96, 190], [116, 152], [86, 118], [102, 88]], { curved: true, sw: 2, stroke: C.muted });
    k.line([[116, 190], [136, 152], [106, 118], [112, 88]], { curved: true, sw: 2, stroke: C.muted });
    k.rect(100, 10, 14, 126, { fill: C.sand, sw: 2, sharp: true });
    k.poly([[100, 22], [202, 22], [218, 38], [202, 54], [100, 54]], { fill: C.green, sw: 2 });
    k.text("Path A", 156, 38, { size: 15, color: C.ink });
    k.poly([[114, 64], [16, 64], [0, 80], [16, 96], [114, 96]], { fill: C.yellow, sw: 2 });
    k.text("Path B", 60, 80, { size: 15, color: C.ink });
  }, "vn-759a8a43"],

  ["Balance scale", "scale, balance, tradeoff, weigh, justice, compare", (k) => {
    k.poly([[68, 160], [152, 160], [138, 144], [82, 144]], { fill: C.sand, sw: 2 });
    k.line([[110, 144], [110, 22]], { sw: 2 });
    k.circle(110, 20, 8, { fill: C.yellow, sw: 2 });
    k.line([[28, 36], [192, 36]], { sw: 2 });
    k.line([[32, 36], [12, 98]], { sw: 1 });
    k.line([[32, 36], [52, 98]], { sw: 1 });
    k.poly([[4, 98], [60, 98], [50, 116], [14, 116]], { fill: C.blue, sw: 2 });
    k.line([[188, 36], [168, 98]], { sw: 1 });
    k.line([[188, 36], [208, 98]], { sw: 1 });
    k.poly([[160, 98], [216, 98], [206, 116], [170, 116]], { fill: C.green, sw: 2 });
  }, "vn-1cb7a2d7"],

  ["Tree with roots", "roots, cause, results, tree, origin, outcomes", (k) => {
    k.poly(cloudPts(110, 58, 72, 46, 9), { fill: C.green, sw: 2, curved: true });
    k.poly([[96, 96], [124, 96], [130, 152], [90, 152]], { fill: C.sand, sw: 2 });
    k.line([[10, 152], [210, 152]], { sw: 2, strokeStyle: "dashed", stroke: C.subtle });
    k.line([[102, 152], [86, 182], [58, 202]], { curved: true, sw: 2, stroke: C.subtle });
    k.line([[110, 152], [110, 188], [102, 212]], { curved: true, sw: 2, stroke: C.subtle });
    k.line([[118, 152], [138, 182], [164, 204]], { curved: true, sw: 2, stroke: C.subtle });
    k.text("Results", 110, 58, { size: 16, color: C.ink });
    k.text("Roots", 174, 178, { size: 14, color: C.muted });
  }, "vn-da3a7758"],

  // --- New diagram shapes (9) ---

  ["4-step cycle", "cycle, loop, four, habit, pdca, stages", (k) => {
    const cx = 120;
    const cy = 110;
    const nodes = [
      { x: cx, y: 26, label: "1. Cue", fill: C.blue },
      { x: 214, y: cy, label: "2. Act", fill: C.yellow },
      { x: cx, y: 194, label: "3. Gain", fill: C.green },
      { x: 26, y: cy, label: "4. Loop", fill: C.coral },
    ];
    for (let i = 0; i < 4; i++) {
      const a0 = -Math.PI / 2 + i * (Math.PI / 2) + 0.36;
      const a1 = a0 + Math.PI / 2 - 0.72;
      k.arrow(arcPts(cx, cy, 86, 78, a0, a1, 8), { curved: true, sw: 2, stroke: C.subtle });
    }
    for (const n of nodes) {
      k.rect(n.x - 36, n.y - 18, 72, 36, { fill: n.fill, sw: 2 });
      k.text(n.label, n.x, n.y, { size: 13, color: C.ink });
    }
  }],

  ["Fishbone diagram", "fishbone, ishikawa, cause, effect, root, rca", (k) => {
    // Central spine + head
    k.arrow([[16, 96], [244, 96]], { sw: 2, stroke: C.ink });
    k.rect(248, 66, 92, 60, { fill: C.coral, sw: 2 });
    k.text("Effect", 294, 96, { size: 15, color: C.ink });
    // Upper and lower cause ribs
    const ribs = [
      { x: 76, labelTop: "People", labelBot: "Method" },
      { x: 146, labelTop: "Tools", labelBot: "Data" },
      { x: 216, labelTop: "Context", labelBot: "Time" },
    ];
    for (const r of ribs) {
      k.line([[r.x - 36, 28], [r.x, 96]], { sw: 2, stroke: C.teal });
      k.text(r.labelTop, r.x - 36, 12, { size: 13, color: C.teal });
      k.line([[r.x - 36, 164], [r.x, 96]], { sw: 2, stroke: C.blueInk });
      k.text(r.labelBot, r.x - 36, 180, { size: 13, color: C.blueInk });
    }
  }],

  ["Mind-map hub", "mindmap, brainstorm, branches, radial, topic, map", (k) => {
    const cx = 160;
    const cy = 96;
    const branches = [
      { x: 38, y: 26, c1: [96, 86], c2: [86, 26], color: C.blueInk, label: "Branch 1" },
      { x: 282, y: 26, c1: [224, 86], c2: [234, 26], color: C.teal, label: "Branch 2" },
      { x: 38, y: 166, c1: [96, 106], c2: [86, 166], color: C.amberInk, label: "Branch 3" },
      { x: 282, y: 166, c1: [224, 106], c2: [234, 166], color: C.redInk, label: "Branch 4" },
    ];
    for (const b of branches) {
      k.line(cubicPts([cx, cy], b.c1, b.c2, [b.x, b.y], 8), { curved: true, sw: 2, stroke: b.color });
      k.text(b.label, b.x, b.y - 14, { size: 13, color: b.color });
    }
    k.ellipse(cx - 52, cy - 28, 104, 56, { fill: C.yellow, sw: 2 });
    k.text("Central Idea", cx, cy, { size: 14, color: C.ink });
  }],

  ["Concentric circles", "concentric, rings, layers, core, golden, onion", (k) => {
    k.circle(110, 110, 102, { fill: C.sand, sw: 2 });
    k.circle(110, 110, 68, { fill: C.blue, sw: 2 });
    k.circle(110, 110, 34, { fill: C.yellow, sw: 2 });
    k.text("Core", 110, 110, { size: 14, color: C.ink });
    k.text("Process", 110, 56, { size: 13, color: C.ink });
    k.text("Outer", 110, 22, { size: 13, color: C.ink });
  }],

  ["See-saw", "seesaw, lever, tradeoff, balance, fulcrum, tilt", (k) => {
    k.poly([[110, 96], [142, 146], [78, 146]], { fill: C.sand, sw: 2 });
    k.line([[22, 112], [198, 72]], { sw: 2, stroke: C.ink });
    k.rect(24, 70, 44, 34, { fill: C.blue, sw: 2, angle: -0.22 });
    k.text("Heavy", 46, 54, { size: 13, color: C.blueInk });
    k.rect(158, 38, 36, 28, { fill: C.yellow, sw: 2, angle: -0.22 });
    k.text("Light", 176, 22, { size: 13, color: C.amberInk });
  }],

  ["Bridge (gap to goal)", "bridge, gap, goal, chasm, span, strategy", (k) => {
    // Left and right cliffs
    k.poly([[0, 96], [88, 96], [102, 166], [0, 166]], { fill: C.sand, sw: 2 });
    k.poly([[232, 96], [320, 96], [320, 166], [218, 166]], { fill: C.green, sw: 2 });
    // Arched bridge deck + trusses
    k.line([[82, 96], [238, 96]], { sw: 2, stroke: C.ink });
    k.line(arcPts(160, 120, 78, 60, Math.PI * 1.13, Math.PI * 1.87, 12), { curved: true, sw: 2, stroke: C.teal });
    k.line([[118, 96], [118, 70]], { sw: 1, stroke: C.teal });
    k.line([[160, 96], [160, 60]], { sw: 1, stroke: C.teal });
    k.line([[202, 96], [202, 70]], { sw: 1, stroke: C.teal });
    k.text("Now", 44, 130, { size: 16, color: C.ink });
    k.text("Goal", 276, 130, { size: 16, color: C.ink });
    k.text("Strategy", 160, 46, { size: 14, color: C.teal });
  }],

  ["Process chevrons", "chevrons, process, pipeline, workflow, stages, steps", (k) => {
    const fills = [C.blue, C.green, C.yellow, C.coral];
    const labels = ["Plan", "Build", "Test", "Ship"];
    for (let i = 0; i < 4; i++) {
      const x = i * 84;
      const pts = i === 0
        ? [[x, 0], [x + 70, 0], [x + 88, 32], [x + 70, 64], [x, 64]]
        : [[x, 0], [x + 70, 0], [x + 88, 32], [x + 70, 64], [x, 64], [x + 18, 32]];
      k.poly(pts, { fill: fills[i], sw: 2 });
      k.text(labels[i], x + 44, 32, { size: 14, color: C.ink });
    }
  }],

  ["Decision diamond flow", "decision, flowchart, branch, yes, no, logic", (k) => {
    k.arrow([[0, 74], [48, 74]], { sw: 2, stroke: C.ink });
    k.diamond(52, 24, 108, 100, { fill: C.yellow, sw: 2 });
    k.text("Check?", 106, 74, { size: 15, color: C.ink });
    // Yes branch (right)
    k.arrow([[164, 74], [220, 74]], { sw: 2, stroke: C.teal });
    k.text("Yes", 190, 58, { size: 13, color: C.teal });
    k.rect(224, 52, 86, 44, { fill: C.green, sw: 2 });
    k.text("Action A", 267, 74, { size: 14, color: C.ink });
    // No branch (down)
    k.arrow([[106, 128], [106, 174]], { sw: 2, stroke: C.redInk });
    k.text("No", 124, 150, { size: 13, color: C.redInk });
    k.rect(63, 178, 86, 44, { fill: C.coral, sw: 2 });
    k.text("Action B", 106, 200, { size: 14, color: C.ink });
  }],

  ["Kanban board", "kanban, board, columns, agile, workflow, tasks", (k) => {
    const cols = [
      { title: "To Do", fill: C.sand, cards: 2 },
      { title: "Doing", fill: C.blue, cards: 2 },
      { title: "Done", fill: C.green, cards: 1 },
    ];
    cols.forEach((col, i) => {
      const x = i * 114;
      k.rect(x, 0, 104, 194, { fill: C.paper, sw: 2 });
      k.rect(x, 0, 104, 34, { fill: col.fill, sw: 2 });
      k.text(col.title, x + 52, 17, { size: 14, color: C.ink });
      for (let c = 0; c < col.cards; c++) {
        k.rect(x + 10, 46 + c * 52, 84, 42, { fill: C.yellow, opacity: 75, sw: 1 });
        k.line([[x + 20, 62 + c * 52], [x + 80, 62 + c * 52]], { sw: 1, stroke: C.subtle });
        k.line([[x + 20, 74 + c * 52], [x + 64, 74 + c * 52]], { sw: 1, stroke: C.muted });
      }
    });
  }],
]);
