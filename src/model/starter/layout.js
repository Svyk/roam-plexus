import { C, cubicPts, defineCategory } from "./kit.js";

// Page skeletons, bento grids, columns, roadmaps, and note templates (10 shapes).
export const LAYOUT_SHAPES = defineCategory("layout", [
  ["2-column book page", "columns, two, book, skeleton, page, summary", (k) => {
    k.rect(0, 0, 360, 260, { fill: C.paper, sw: 2 });
    k.rect(12, 12, 336, 40, { fill: C.sand, sw: 2 });
    k.text("Book Title", 180, 32, { size: 17, color: C.ink });
    // Left column (2 cards)
    k.rect(12, 64, 162, 88, { fill: C.blue, opacity: 50, sw: 1 });
    k.text("Core Idea", 93, 108, { size: 13, color: C.ink });
    k.rect(12, 162, 162, 86, { fill: C.yellow, opacity: 50, sw: 1 });
    k.text("Key Quotes", 93, 205, { size: 13, color: C.ink });
    // Right column (2 cards)
    k.rect(186, 64, 162, 114, { fill: C.green, opacity: 50, sw: 1 });
    k.text("Visual Model", 267, 121, { size: 13, color: C.ink });
    k.rect(186, 188, 162, 60, { fill: C.coral, opacity: 50, sw: 1 });
    k.text("Actions", 267, 218, { size: 13, color: C.ink });
  }],

  ["3-column book page", "columns, three, book, canvas, skeleton, summary", (k) => {
    k.rect(0, 0, 380, 240, { fill: C.paper, sw: 2 });
    // Left column: cover + premise
    k.rect(12, 14, 86, 112, { fill: C.sand, sw: 2 });
    k.text("Cover", 55, 70, { size: 13, color: C.ink });
    k.rect(12, 136, 86, 90, { fill: C.none, sw: 1, strokeStyle: "dashed" });
    k.text("Premise", 55, 181, { size: 12, color: C.muted });
    // Centerpiece canvas
    k.rect(110, 14, 160, 212, { fill: C.blue, opacity: 40, sw: 2, stroke: C.teal });
    k.line([[190, 14], [190, 226]], { sw: 1, stroke: C.muted, strokeStyle: "dashed" });
    k.line([[110, 120], [270, 120]], { sw: 1, stroke: C.muted, strokeStyle: "dashed" });
    k.text("Core Map", 190, 120, { size: 15, color: C.teal });
    // Right column: habits & takeaways
    k.rect(282, 14, 86, 62, { fill: C.green, opacity: 55, sw: 1 });
    k.text("Step 1", 325, 45, { size: 12, color: C.ink });
    k.rect(282, 88, 86, 62, { fill: C.yellow, opacity: 55, sw: 1 });
    k.text("Step 2", 325, 119, { size: 12, color: C.ink });
    k.rect(282, 162, 86, 64, { fill: C.coral, opacity: 55, sw: 1 });
    k.text("Step 3", 325, 194, { size: 12, color: C.ink });
  }],

  ["4-column book page", "columns, four, bento, book, skeleton, summary", (k) => {
    k.rect(0, 0, 384, 240, { fill: C.paper, sw: 2 });
    const cols = [
      { label: "I", fill: C.blue, splits: [98, 108] },
      { label: "II", fill: C.green, splits: [68, 68, 62] },
      { label: "III", fill: C.yellow, splits: [122, 84] },
      { label: "IV", fill: C.sand, splits: [80, 126] },
    ];
    cols.forEach((col, i) => {
      const x = 12 + i * 92;
      k.rect(x, 12, 16, 216, { fill: col.fill, sw: 1, sharp: true });
      k.text(col.label, x + 8, 120, { size: 11, color: C.ink });
      let y = 12;
      for (const h of col.splits) {
        k.rect(x + 20, y, 64, h, { fill: C.none, sw: 1, stroke: C.subtle });
        y += h + 8;
      }
    });
  }],

  ["Title + 6-card grid", "grid, cards, six, gallery, overview, skeleton", (k) => {
    k.rect(0, 0, 360, 250, { fill: C.paper, sw: 2 });
    k.rect(14, 14, 332, 38, { fill: C.yellow, sw: 2 });
    k.text("Topic Overview", 180, 33, { size: 17, color: C.ink });
    const fills = [C.blue, C.green, C.sand, C.coral, C.blue, C.green];
    for (let i = 0; i < 6; i++) {
      const c = i % 3;
      const r = Math.floor(i / 3);
      const x = 14 + c * 114;
      const y = 66 + r * 88;
      k.rect(x, y, 104, 78, { fill: fills[i], opacity: 55, sw: 1 });
      k.text(`Card ${i + 1}`, x + 52, y + 39, { size: 13, color: C.ink });
    }
  }],

  ["Hub and spokes", "hub, spokes, radial, center, map, layout", (k) => {
    const cx = 180;
    const cy = 130;
    const angles = [-Math.PI * 0.75, -Math.PI * 0.5, -Math.PI * 0.25, Math.PI * 0.25, Math.PI * 0.5, Math.PI * 0.75];
    const fills = [C.blue, C.green, C.yellow, C.coral, C.sand, C.blue];
    angles.forEach((a, i) => {
      const nx = cx + Math.cos(a) * 134;
      const ny = cy + Math.sin(a) * 96;
      k.line([[cx + Math.cos(a) * 44, cy + Math.sin(a) * 32], [nx, ny]], { sw: 2, stroke: C.subtle });
      k.rect(nx - 38, ny - 22, 76, 44, { fill: fills[i], sw: 2 });
      k.text(`Node ${i + 1}`, nx, ny, { size: 12, color: C.ink });
    });
    k.ellipse(cx - 52, cy - 34, 104, 68, { fill: C.paper, sw: 2, stroke: C.teal });
    k.text("Hub", cx, cy, { size: 17, color: C.teal });
  }],

  ["Z-path page", "z-path, serpentine, flow, sequence, story, layout", (k) => {
    const fills = [C.blue, C.green, C.yellow, C.sand, C.coral, C.green];
    // Row 1: left to right
    for (let i = 0; i < 3; i++) {
      const x = i * 124;
      k.rect(x, 0, 96, 72, { fill: fills[i], opacity: 75, sw: 2 });
      k.text(`1.${i + 1}`, x + 48, 36, { size: 16, color: C.ink });
      if (i < 2) k.arrow([[x + 98, 36], [x + 122, 36]], { sw: 2, stroke: C.ink });
    }
    // Diagonal Z return arrow
    k.arrow([[296, 76], [296, 102], [48, 102], [48, 128]], { sw: 2, stroke: C.teal });
    // Row 2: left to right
    for (let i = 0; i < 3; i++) {
      const x = i * 124;
      k.rect(x, 132, 96, 72, { fill: fills[i + 3], opacity: 75, sw: 2 });
      k.text(`2.${i + 1}`, x + 48, 168, { size: 16, color: C.ink });
      if (i < 2) k.arrow([[x + 98, 168], [x + 122, 168]], { sw: 2, stroke: C.ink });
    }
  }],

  ["Journey road", "journey, road, path, milestones, story, roadmap", (k) => {
    const roadTop = [
      ...cubicPts([10, 190], [90, 190], [110, 60], [190, 60], 10),
      ...cubicPts([190, 60], [260, 60], [280, 150], [360, 140], 10).slice(1),
    ];
    const roadBot = roadTop.map(([x, y]) => [x, y + 26]);
    k.line(roadTop, { curved: true, sw: 2, stroke: C.ink });
    k.line(roadBot, { curved: true, sw: 2, stroke: C.ink });
    k.line(roadTop.map(([x, y]) => [x, y + 13]), { curved: true, sw: 1, stroke: C.muted, strokeStyle: "dashed" });
    const stops = [
      { x: 42, y: 170, label: "Start", fill: C.blue },
      { x: 146, y: 80, label: "Climb", fill: C.yellow },
      { x: 244, y: 66, label: "Shift", fill: C.coral },
      { x: 334, y: 120, label: "Goal", fill: C.green },
    ];
    for (const s of stops) {
      k.circle(s.x, s.y, 14, { fill: s.fill, sw: 2 });
      k.text(s.label, s.x, s.y - 26, { size: 13, color: C.ink });
    }
  }],

  ["Slide frame", "slide, presentation, deck, frame, talk, layout", (k) => {
    k.rect(0, 0, 360, 210, { fill: C.paper, sw: 2, sharp: true });
    k.rect(0, 0, 360, 42, { fill: C.blue, sw: 2, sharp: true });
    k.text("Slide Headline", 18, 21, { size: 17, align: "left", color: C.ink });
    k.rect(18, 58, 162, 130, { fill: C.sand, opacity: 60, sw: 1, strokeStyle: "dashed" });
    k.text("Visual", 99, 123, { size: 15, color: C.subtle });
    for (let i = 0; i < 3; i++) {
      const y = 78 + i * 38;
      k.circle(204, y, 4, { fill: C.teal, sw: 1 });
      k.text(`Point ${i + 1}`, 218, y, { size: 14, align: "left", color: C.ink });
    }
  }],

  ["Cornell notes page", "cornell, notes, study, cue, summary, template", (k) => {
    k.rect(0, 0, 300, 340, { fill: C.paper, sw: 2, sharp: true });
    k.rect(0, 0, 300, 48, { fill: C.sand, sw: 2, sharp: true });
    k.text("Topic · Date", 150, 24, { size: 16, color: C.ink });
    k.line([[92, 48], [92, 266]], { sw: 2, stroke: C.teal });
    k.line([[0, 266], [300, 266]], { sw: 2, stroke: C.teal });
    k.text("Cues", 46, 72, { size: 14, color: C.teal });
    k.text("Notes", 196, 72, { size: 14, color: C.teal });
    for (let i = 0; i < 4; i++) {
      const y = 108 + i * 36;
      k.line([[14, y], [78, y]], { sw: 1, stroke: C.muted, strokeStyle: "dotted" });
      k.line([[108, y], [282, y]], { sw: 1, stroke: C.muted });
    }
    k.text("Summary", 150, 302, { size: 15, color: C.subtle });
  }],

  ["Timeline page", "timeline, chronology, history, milestones, page, layout", (k) => {
    k.rect(0, 0, 380, 240, { fill: C.paper, sw: 2 });
    k.text("Timeline", 190, 24, { size: 18, color: C.teal });
    k.arrow([[18, 134], [362, 134]], { sw: 2, stroke: C.ink });
    const events = [
      { x: 64, top: true, fill: C.blue, label: "Phase 1" },
      { x: 148, top: false, fill: C.yellow, label: "Phase 2" },
      { x: 232, top: true, fill: C.green, label: "Phase 3" },
      { x: 316, top: false, fill: C.coral, label: "Phase 4" },
    ];
    for (const e of events) {
      k.circle(e.x, 134, 6, { fill: e.fill, sw: 2 });
      const boxY = e.top ? 52 : 164;
      k.line([[e.x, e.top ? 104 : 140], [e.x, e.top ? 128 : 164]], { sw: 1, stroke: C.subtle });
      k.rect(e.x - 42, boxY, 84, 52, { fill: e.fill, opacity: 75, sw: 1 });
      k.text(e.label, e.x, boxY + 26, { size: 13, color: C.ink });
    }
  }],
]);
