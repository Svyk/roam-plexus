import { C, arcPts, cloudPts, cubicPts, defineCategory, starPts } from "./kit.js";

// Containers: cards, bubbles, notes, banners, frames, callouts (19 shapes).
export const CONTAINER_SHAPES = defineCategory("container", [
  ["Cloud frame", "cloud, bubble, frame, container, fluffy, callout", (k) => {
    k.poly(cloudPts(115, 68, 96, 52, 10), { fill: C.blue, sw: 2, curved: true });
    k.text("Idea", 115, 68, { size: 18, color: C.ink });
  }, "vn-e1f50002"],

  ["Speech bubble", "speech, bubble, dialogue, talk, voice, say", (k) => {
    const r = 16;
    const pts = [
      ...arcPts(220 - r, r, r, r, -Math.PI / 2, 0, 4),
      ...arcPts(220 - r, 110 - r, r, r, 0, Math.PI / 2, 4),
      [82, 110], [42, 142], [54, 110],
      ...arcPts(r, 110 - r, r, r, Math.PI / 2, Math.PI, 4),
      ...arcPts(r, r, r, r, Math.PI, Math.PI * 1.5, 4),
    ];
    k.poly(pts, { fill: C.paper, sw: 2 });
    k.text("Say it clearly", 110, 55, { size: 16, color: C.ink });
  }, "vn-56f20f8b"],

  ["Thought bubble", "thought, bubble, dream, think, cloud, reflect", (k) => {
    k.poly(cloudPts(115, 60, 92, 48, 9), { fill: C.paper, sw: 2, curved: true });
    k.circle(68, 126, 10, { fill: C.paper, sw: 2 });
    k.circle(48, 146, 6, { fill: C.paper, sw: 2 });
    k.circle(34, 160, 3.5, { fill: C.paper, sw: 1 });
    k.text("Thought", 115, 60, { size: 16, color: C.ink });
  }, "vn-bfa98a2c"],

  ["Sticky note", "sticky, postit, note, memo, yellow, reminder", (k) => {
    k.poly([[0, 0], [150, 0], [150, 124], [124, 150], [0, 150]], { fill: C.yellow, sw: 2 });
    k.poly([[124, 150], [124, 124], [150, 124]], { fill: C.sand, sw: 2 });
    k.text("Note", 72, 68, { size: 18, color: C.ink });
  }, "vn-631cc046"],

  ["Rounded card", "card, box, panel, container, note, block", (k) => {
    k.rect(0, 0, 220, 140, { fill: C.paper, sw: 2 });
    k.line([[16, 40], [204, 40]], { sw: 1, stroke: C.muted });
    k.text("Card Title", 110, 22, { size: 17, color: C.teal });
    k.text("Key point", 110, 88, { size: 15, color: C.subtle });
  }, "vn-2416b410"],

  ["Scroll", "scroll, parchment, manuscript, history, banner, note", (k) => {
    k.rect(14, 18, 172, 164, { fill: C.sand, sw: 2, sharp: true });
    k.rect(0, 4, 200, 26, { fill: C.paper, sw: 2 });
    k.ellipse(186, 4, 14, 26, { fill: C.sand, sw: 2 });
    k.rect(0, 170, 200, 26, { fill: C.paper, sw: 2 });
    k.ellipse(0, 170, 14, 26, { fill: C.sand, sw: 2 });
    k.text("Notes", 100, 100, { size: 18, color: C.ink });
  }, "vn-2dbd9140"],

  ["Folder tab frame", "folder, tab, category, archive, file, group", (k) => {
    k.poly([
      [0, 26], [0, 0], [92, 0], [108, 26],
      [250, 26], [250, 170], [0, 170],
    ], { fill: C.sand, sw: 2 });
    k.rect(10, 38, 230, 122, { fill: C.paper, sw: 1 });
    k.text("Topic", 48, 14, { size: 14, color: C.ink });
    k.text("Group related notes", 125, 98, { size: 15, color: C.muted });
  }, "vn-065f00df"],

  ["Bracket group", "bracket, brace, curly, group, cluster, annotate", (k) => {
    const brace = [
      ...cubicPts([38, 0], [18, 0], [18, 24], [18, 56], 8),
      ...cubicPts([18, 56], [18, 72], [8, 80], [0, 80], 6).slice(1),
      ...cubicPts([0, 80], [8, 80], [18, 88], [18, 104], 6).slice(1),
      ...cubicPts([18, 104], [18, 136], [18, 160], [38, 160], 8).slice(1),
    ];
    k.line(brace, { curved: true, sw: 2, stroke: C.ink });
    k.text("Group label", 52, 80, { size: 16, align: "left", color: C.teal });
  }, "vn-7a53cc0c"],

  ["Highlighter swash", "highlight, marker, swash, yellow, emphasis, accent", (k) => {
    k.poly([[8, 6], [228, 0], [220, 40], [0, 44]], {
      fill: C.yellow, fillStyle: "hachure", stroke: C.yellow, sw: 1,
    });
    k.text("Key phrase", 114, 22, { size: 20, color: C.ink });
  }, "vn-8a94f902"],

  // --- New container shapes (10) ---

  ["Tag label", "tag, label, price, badge, category, marker", (k) => {
    k.poly([[26, 0], [176, 0], [176, 66], [26, 66], [0, 33]], { fill: C.sand, sw: 2 });
    k.circle(24, 33, 6, { fill: C.paper, sw: 2 });
    k.text("Label", 104, 33, { size: 18, color: C.ink });
  }],

  ["Ticket", "ticket, stub, pass, coupon, admit, card", (k) => {
    const pts = [
      [0, 0], [220, 0], [220, 32],
      ...arcPts(220, 46, 14, 14, -Math.PI / 2, -Math.PI * 1.5, 6).slice(1),
      [220, 92], [0, 92], [0, 60],
      ...arcPts(0, 46, 14, 14, Math.PI / 2, -Math.PI / 2, 6).slice(1),
    ];
    k.poly(pts, { fill: C.yellow, sw: 2 });
    k.line([[156, 8], [156, 84]], { sw: 1, stroke: C.subtle, strokeStyle: "dashed" });
    k.text("Admit One", 82, 46, { size: 17, color: C.ink });
    k.text("#01", 184, 46, { size: 14, color: C.subtle });
  }],

  ["Shield frame", "shield, crest, emblem, protect, badge, frame", (k) => {
    k.poly([
      [0, 14], [76, 0], [152, 14], [146, 94], [116, 140], [76, 168], [36, 140], [6, 94],
    ], { fill: C.blue, sw: 2 });
    k.poly([
      [14, 24], [76, 12], [138, 24], [132, 90], [108, 128], [76, 152], [44, 128], [20, 90],
    ], { fill: C.paper, sw: 1 });
    k.text("Principle", 76, 78, { size: 16, color: C.blueInk });
  }],

  ["Badge", "badge, seal, rosette, award, stamp, ribbon", (k) => {
    k.poly([[42, 102], [28, 164], [52, 148], [68, 168], [76, 110]], { fill: C.coral, sw: 2 });
    k.poly([[110, 102], [124, 164], [100, 148], [84, 168], [76, 110]], { fill: C.coral, sw: 2 });
    k.poly(starPts(76, 62, 58, 48, 14), { fill: C.yellow, sw: 2 });
    k.circle(76, 62, 38, { fill: C.paper, sw: 1 });
    k.text("Top", 76, 62, { size: 17, color: C.ink });
  }],

  ["Torn paper", "paper, torn, scrap, note, memo, sheet", (k) => {
    k.poly([
      [0, 0], [200, 0], [200, 134],
      [182, 146], [164, 132], [146, 148], [126, 134],
      [106, 146], [86, 132], [66, 148], [44, 134], [22, 146], [0, 134],
    ], { fill: C.paper, sw: 2 });
    k.line([[18, 40], [182, 40]], { sw: 1, stroke: C.muted });
    k.line([[18, 72], [172, 72]], { sw: 1, stroke: C.muted });
    k.line([[18, 104], [148, 104]], { sw: 1, stroke: C.muted });
    k.text("Quick note", 100, 22, { size: 15, color: C.ink });
  }],

  ["Index card", "index, card, zettelkasten, ruled, flashcard, note", (k) => {
    k.rect(0, 0, 240, 144, { fill: C.paper, sw: 2, sharp: true });
    k.line([[0, 34], [240, 34]], { sw: 2, stroke: C.redInk });
    for (const y of [62, 88, 114]) {
      k.line([[10, y], [230, y]], { sw: 1, stroke: C.blue });
    }
    k.text("Card heading", 16, 17, { size: 15, align: "left", color: C.ink });
    k.text("Atomic idea", 16, 50, { size: 13, align: "left", color: C.subtle });
  }],

  ["Clipboard", "clipboard, checklist, board, form, sheet, task", (k) => {
    k.rect(0, 16, 166, 206, { fill: C.sand, sw: 2 });
    k.rect(14, 34, 138, 174, { fill: C.paper, sw: 1 });
    k.rect(48, 4, 70, 26, { fill: C.blue, sw: 2 });
    k.circle(83, 14, 5, { fill: C.paper, sw: 1 });
    for (let i = 0; i < 4; i++) {
      const y = 66 + i * 34;
      k.rect(26, y - 6, 14, 14, { fill: i < 2 ? C.green : C.none, sw: 1, sharp: true });
      k.line([[50, y + 1], [136, y + 1]], { sw: 1, stroke: C.muted });
    }
  }],

  ["Window frame", "window, browser, screen, mockup, dialog, app", (k) => {
    k.rect(0, 0, 260, 176, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 260, 32, { fill: C.sand, sw: 2 });
    k.circle(18, 16, 4.5, { fill: C.coral, sw: 1 });
    k.circle(34, 16, 4.5, { fill: C.yellow, sw: 1 });
    k.circle(50, 16, 4.5, { fill: C.green, sw: 1 });
    k.text("Window", 140, 16, { size: 13, color: C.subtle });
    k.text("Content area", 130, 104, { size: 15, color: C.muted });
  }],

  ["Callout box", "callout, tip, info, aside, highlight, notice", (k) => {
    k.rect(0, 0, 260, 96, { fill: C.blue, opacity: 50, sw: 2, stroke: C.blueInk });
    k.rect(0, 0, 8, 96, { fill: C.blueInk, stroke: C.blueInk, sw: 1, sharp: true });
    k.circle(32, 30, 11, { fill: C.paper, stroke: C.blueInk, sw: 2 });
    k.text("i", 32, 30, { size: 14, color: C.blueInk });
    k.text("Callout title", 54, 30, { size: 16, align: "left", color: C.blueInk });
    k.text("Important note or tip", 54, 64, { size: 14, align: "left", color: C.ink });
  }],

  ["Double frame", "frame, border, double, plaque, principle, highlight", (k) => {
    k.rect(0, 0, 260, 136, { fill: C.paper, sw: 2, sharp: true });
    k.rect(8, 8, 244, 120, { fill: C.none, sw: 1, stroke: C.teal, sharp: true });
    k.circle(16, 16, 3, { fill: C.teal, sw: 1 });
    k.circle(244, 16, 3, { fill: C.teal, sw: 1 });
    k.circle(16, 120, 3, { fill: C.teal, sw: 1 });
    k.circle(244, 120, 3, { fill: C.teal, sw: 1 });
    k.text("Key Principle", 130, 68, { size: 19, color: C.ink });
  }],
]);
