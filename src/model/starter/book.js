import { C, arcPts, defineCategory, starPts } from "./kit.js";

// Book page scaffolding: covers, chapter cards, quotes, takeaways, author and reading tags (20 shapes).
export const BOOK_SHAPES = defineCategory("book", [
  ["Book cover", "book, cover, title, author, reading, summary", (k) => {
    k.rect(8, 6, 174, 240, { fill: C.sand, sw: 2 });
    k.rect(0, 0, 174, 240, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 22, 240, { fill: C.blue, sw: 2, sharp: true });
    k.line([[22, 0], [22, 240]], { sw: 2 });
    k.line([[38, 128], [158, 128]], { sw: 1, stroke: C.teal });
    k.text("Book Title", 98, 68, { size: 22, color: C.ink });
    k.text("Subtitle", 98, 102, { size: 13, color: C.muted });
    k.text("Author", 98, 188, { size: 16, color: C.teal });
  }, "vn-1a80228c"],

  ["Chapter card", "chapter, card, notes, outline, summary, bullets", (k) => {
    k.rect(0, 0, 260, 170, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 260, 42, { fill: C.blue, sw: 2 });
    k.text("Chapter 1", 16, 21, { size: 18, align: "left", color: C.ink });
    k.line([[16, 66], [244, 66]], { sw: 1, stroke: C.muted, strokeStyle: "dashed" });
    k.circle(24, 92, 4, { fill: C.teal, sw: 1 });
    k.text("Key idea", 38, 92, { size: 15, align: "left", color: C.ink });
    k.circle(24, 122, 4, { fill: C.teal, sw: 1 });
    k.text("Supporting detail", 38, 122, { size: 14, align: "left", color: C.subtle });
    k.circle(24, 150, 4, { fill: C.teal, sw: 1 });
    k.text("Example", 38, 150, { size: 14, align: "left", color: C.muted });
  }, "vn-db8cc6a8"],

  ["Key-idea ribbon", "ribbon, banner, headline, key, theme, title", (k) => {
    k.poly([[0, 18], [46, 18], [46, 64], [0, 64], [18, 41]], { fill: C.sand, sw: 2 });
    k.poly([[274, 18], [320, 18], [302, 41], [320, 64], [274, 64]], { fill: C.sand, sw: 2 });
    k.poly([[30, 52], [46, 52], [46, 64]], { fill: C.muted, sw: 1 });
    k.poly([[274, 52], [290, 52], [274, 64]], { fill: C.muted, sw: 1 });
    k.rect(30, 4, 260, 48, { fill: C.yellow, sw: 2, sharp: true });
    k.text("Key idea", 160, 28, { size: 20, color: C.ink });
  }, "vn-9a88e4bc"],

  ["Big-idea box", "thesis, insight, core, takeaway, highlight, box", (k) => {
    k.rect(6, 6, 270, 148, { fill: C.yellow, sw: 2, fillStyle: "hachure" });
    k.rect(0, 0, 270, 148, { fill: C.paper, sw: 2 });
    k.poly(starPts(26, 26, 12, 5, 5), { fill: C.yellow, sw: 1 });
    k.text("Big idea", 48, 26, { size: 20, align: "left", color: C.teal });
    k.line([[16, 48], [254, 48]], { sw: 1, stroke: C.teal });
    k.text("Write the core thesis\nin one clear sentence.", 135, 96, { size: 15, color: C.ink });
  }, "vn-8987a706"],

  ["Quote card", "quote, citation, excerpt, author, passage, book", (k) => {
    k.rect(0, 0, 280, 144, { fill: C.sand, sw: 2 });
    k.rect(12, 16, 5, 112, { fill: C.teal, stroke: C.teal, sw: 1, sharp: true });
    k.text("“", 38, 34, { size: 46, color: C.teal });
    k.text("Quote goes here", 148, 64, { size: 18, color: C.ink });
    k.text("”", 252, 88, { size: 46, color: C.teal });
    k.line([[132, 110], [256, 110]], { sw: 1, stroke: C.muted });
    k.text("— Author, p. 12", 194, 125, { size: 13, color: C.subtle });
  }, "vn-303ba623"],

  ["Author figure", "author, writer, portrait, avatar, bio, creator", (k) => {
    k.circle(64, 52, 46, { fill: C.sand, sw: 2 });
    k.circle(64, 38, 17, { fill: C.paper, sw: 2 });
    k.rect(52, 33, 10, 8, { fill: C.none, sw: 1 });
    k.rect(66, 33, 10, 8, { fill: C.none, sw: 1 });
    k.line([[62, 37], [66, 37]], { sw: 1 });
    k.line(arcPts(64, 41, 6, 4, 0.2, Math.PI - 0.2, 5), { curved: true, sw: 1 });
    k.poly([[34, 88], [44, 64], [84, 64], [94, 88]], { fill: C.blue, sw: 2, curved: true });
    k.rect(10, 102, 108, 34, { fill: C.paper, sw: 2 });
    k.text("Author", 64, 119, { size: 16, color: C.ink });
  }, "vn-14fd167a"],

  ["3 takeaways", "takeaways, lessons, summary, list, points, top", (k) => {
    k.rect(0, 0, 270, 186, { fill: C.paper, sw: 2 });
    k.text("Top 3 Takeaways", 135, 22, { size: 18, color: C.teal });
    k.line([[16, 40], [254, 40]], { sw: 1, stroke: C.teal });
    const fills = [C.yellow, C.blue, C.green];
    for (let i = 0; i < 3; i++) {
      const y = 66 + i * 44;
      k.circle(32, y, 14, { fill: fills[i], sw: 2 });
      k.text(String(i + 1), 32, y, { size: 15, color: C.ink });
      k.text(`Takeaway ${i + 1}`, 58, y, { size: 15, align: "left", color: C.ink });
      if (i < 2) k.line([[56, y + 22], [250, y + 22]], { sw: 1, stroke: C.muted, strokeStyle: "dotted" });
    }
  }, "vn-78f8b67c"],

  ["Summary strip", "summary, premise, model, verdict, overview, band", (k) => {
    k.rect(0, 0, 360, 112, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 360, 34, { fill: C.sand, sw: 2 });
    k.line([[120, 0], [120, 112]], { sw: 1, stroke: C.subtle });
    k.line([[240, 0], [240, 112]], { sw: 1, stroke: C.subtle });
    k.text("Premise", 60, 17, { size: 15, color: C.ink });
    k.text("Core Model", 180, 17, { size: 15, color: C.ink });
    k.text("Verdict", 300, 17, { size: 15, color: C.ink });
    k.text("Why it matters", 60, 72, { size: 13, color: C.subtle });
    k.text("Main idea", 180, 72, { size: 13, color: C.subtle });
    k.text("Key shift", 300, 72, { size: 13, color: C.subtle });
  }, "vn-3df15669"],

  ["Section header", "header, heading, divider, section, title, chapter", (k) => {
    k.diamond(4, 14, 16, 16, { fill: C.teal, sw: 1 });
    k.text("Section Title", 30, 22, { size: 22, align: "left", color: C.teal });
    k.line([[0, 42], [250, 42]], { sw: 2, stroke: C.teal });
    k.line([[0, 47], [170, 47]], { sw: 1, stroke: C.muted });
  }, "vn-5f2cb825"],

  ["Page title band", "title, banner, header, page, thesis, book", (k) => {
    k.rect(0, 0, 360, 84, { fill: C.paper, sw: 2, sharp: true });
    k.rect(6, 6, 348, 72, { fill: C.none, sw: 1, stroke: C.subtle, sharp: true });
    k.text("Book on a Page", 180, 32, { size: 26, color: C.ink });
    k.text("Author · One-line thesis", 180, 62, { size: 14, color: C.muted });
  }, "vn-d63eb2af"],

  ["Action box", "action, habit, apply, next, practice, takeaway", (k) => {
    k.rect(0, 0, 260, 128, { fill: C.green, sw: 2 });
    k.rect(12, 12, 108, 28, { fill: C.paper, sw: 1 });
    k.text("So what?", 66, 26, { size: 15, color: C.teal });
    k.arrow([[18, 66], [42, 66]], { sw: 2, stroke: C.ink });
    k.text("Next action", 52, 66, { size: 15, align: "left", color: C.ink });
    k.arrow([[18, 98], [42, 98]], { sw: 2, stroke: C.ink });
    k.text("Habit to try", 52, 98, { size: 15, align: "left", color: C.ink });
  }, "vn-dc049a16"],

  ["Instead of / Do this", "replace, contrast, shift, habit, before, better", (k) => {
    k.rect(0, 0, 240, 46, { fill: C.coral, sw: 2 });
    k.text("Old approach", 120, 23, { size: 16, color: C.ink });
    k.line([[16, 36], [224, 10]], { sw: 2, stroke: C.redInk });
    k.arrow([[120, 50], [120, 88]], { sw: 2, stroke: C.teal });
    k.text("do this", 162, 69, { size: 13, color: C.teal });
    k.rect(0, 94, 240, 50, { fill: C.green, sw: 2 });
    k.line([[18, 120], [26, 128], [40, 110]], { sw: 2, stroke: C.teal });
    k.text("Better way", 132, 119, { size: 16, color: C.ink });
  }, "vn-a2d635a4"],

  // --- New book page shapes (8) ---

  ["Chapter strip", "chapters, outline, sequence, progress, parts, roadmap", (k) => {
    const fills = [C.blue, C.green, C.yellow, C.sand];
    for (let i = 0; i < 4; i++) {
      const x = i * 92;
      k.rect(x, 0, 74, 56, { fill: fills[i], sw: 2 });
      k.text(`Ch ${i + 1}`, x + 37, 20, { size: 15, color: C.ink });
      k.text("Theme", x + 37, 41, { size: 11, color: C.subtle });
      if (i < 3) k.arrow([[x + 76, 28], [x + 90, 28]], { sw: 2, stroke: C.ink });
    }
  }],

  ["About the author", "author, bio, profile, writer, background, portrait", (k) => {
    k.rect(0, 0, 290, 116, { fill: C.paper, sw: 2 });
    k.circle(52, 58, 34, { fill: C.sand, sw: 2 });
    k.circle(52, 46, 12, { fill: C.paper, sw: 2 });
    k.poly([[30, 82], [38, 64], [66, 64], [74, 82]], { fill: C.blue, sw: 2, curved: true });
    k.text("About the author", 100, 26, { size: 16, align: "left", color: C.teal });
    k.line([[100, 42], [272, 42]], { sw: 1, stroke: C.teal });
    k.text("Role & background", 100, 64, { size: 14, align: "left", color: C.ink });
    k.text("Notable work / lens", 100, 90, { size: 13, align: "left", color: C.muted });
  }],

  ["Rating stars", "rating, review, score, stars, verdict, recommend", (k) => {
    k.rect(0, 0, 250, 76, { fill: C.paper, sw: 2 });
    k.text("Rating", 125, 18, { size: 14, color: C.muted });
    for (let i = 0; i < 5; i++) {
      const cx = 34 + i * 45;
      k.poly(starPts(cx, 48, 17, 7.5, 5), {
        fill: i < 4 ? C.yellow : C.none,
        stroke: i < 4 ? C.amberInk : C.muted,
        sw: 2,
      });
    }
  }],

  ["Who should read it", "audience, reader, target, recommend, fit, book", (k) => {
    k.rect(0, 0, 270, 146, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 270, 38, { fill: C.green, sw: 2 });
    k.circle(22, 19, 8, { fill: C.paper, sw: 1 });
    k.text("Who should read it", 40, 19, { size: 16, align: "left", color: C.ink });
    k.line([[18, 64], [24, 70], [34, 58]], { sw: 2, stroke: C.teal });
    k.text("Best for readers who...", 44, 64, { size: 14, align: "left", color: C.ink });
    k.line([[18, 96], [24, 102], [34, 90]], { sw: 2, stroke: C.teal });
    k.text("Useful when...", 44, 96, { size: 14, align: "left", color: C.subtle });
    k.line([[18, 126], [30, 134]], { sw: 2, stroke: C.redInk });
    k.line([[30, 126], [18, 134]], { sw: 2, stroke: C.redInk });
    k.text("Skip if...", 44, 130, { size: 13, align: "left", color: C.muted });
  }],

  ["Glossary card", "glossary, term, definition, vocabulary, concept, reference", (k) => {
    k.rect(0, 0, 250, 120, { fill: C.paper, sw: 2 });
    k.rect(0, 0, 12, 120, { fill: C.blue, sw: 2, sharp: true });
    k.text("Term", 28, 26, { size: 19, align: "left", color: C.blueInk });
    k.line([[28, 46], [234, 46]], { sw: 1, stroke: C.muted });
    k.text("Short plain-language\ndefinition & example.", 28, 82, { size: 14, align: "left", color: C.ink });
  }],

  ["Quote banner", "quote, pullquote, excerpt, banner, highlight, citation", (k) => {
    k.line([[0, 0], [360, 0]], { sw: 2, stroke: C.teal });
    k.line([[0, 96], [360, 96]], { sw: 2, stroke: C.teal });
    k.rect(0, 4, 360, 88, { fill: C.sand, opacity: 60, stroke: C.none, sw: 1, sharp: true });
    k.text("“", 24, 34, { size: 44, color: C.teal });
    k.text("Memorable line from the book", 180, 38, { size: 18, color: C.ink });
    k.text("”", 336, 54, { size: 44, color: C.teal });
    k.text("— Chapter / Page", 180, 74, { size: 13, color: C.subtle });
  }],

  ["Page-number tag", "page, reference, citation, marker, number, source", (k) => {
    k.poly([[0, 0], [82, 0], [104, 24], [82, 48], [0, 48]], { fill: C.yellow, sw: 2 });
    k.circle(16, 24, 5, { fill: C.paper, sw: 1 });
    k.text("p. 42", 56, 24, { size: 17, color: C.ink });
  }],

  ["Bookmark ribbon", "bookmark, ribbon, save, favorite, marker, highlight", (k) => {
    k.poly([[0, 0], [64, 0], [64, 136], [32, 110], [0, 136]], { fill: C.coral, sw: 2 });
    k.poly([[8, 8], [56, 8], [56, 120], [32, 100], [8, 120]], { fill: C.none, stroke: C.redInk, sw: 1, strokeStyle: "dashed" });
    k.poly(starPts(32, 40, 14, 6, 5), { fill: C.yellow, sw: 1 });
    k.text("Key", 32, 78, { size: 15, color: C.ink });
  }],
]);
