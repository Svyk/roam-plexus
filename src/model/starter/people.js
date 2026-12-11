import { C, arcPts, cloudPts, defineCategory, gearPts } from "./kit.js";

// People, poses, expressions, groups, hands, and mindset figures (15 shapes).
export const PEOPLE_SHAPES = defineCategory("people", [
  ["Standing figure", "person, standing, figure, human, stick, avatar", (k) => {
    k.person(40, 0, 1.15, { fill: C.blue });
  }, "vn-9606d231"],

  ["Thinking figure", "thinking, ponder, wonder, question, person, reflect", (k) => {
    k.person(42, 54, 1.05, { fill: C.sand, pose: "thinking" });
    k.circle(92, 56, 4, { fill: C.paper, sw: 1 });
    k.circle(104, 44, 6.5, { fill: C.paper, sw: 2 });
    k.poly(cloudPts(134, 24, 30, 20, 7), { fill: C.yellow, sw: 2, curved: true });
    k.text("?", 134, 24, { size: 18, color: C.ink });
  }, "vn-2e4dd3d1"],

  ["Two talking", "conversation, dialogue, meeting, chat, pair, people", (k) => {
    k.person(36, 46, 0.95, { fill: C.blue });
    k.person(144, 46, 0.95, { fill: C.green });
    k.poly([[42, 0], [104, 0], [104, 30], [72, 30], [58, 42], [62, 30], [42, 30]], { fill: C.paper, sw: 2 });
    k.line([[54, 12], [90, 12]], { sw: 1, stroke: C.muted });
    k.line([[54, 20], [82, 20]], { sw: 1, stroke: C.muted });
    k.poly([[112, 12], [174, 12], [174, 42], [156, 42], [160, 52], [144, 42], [112, 42]], { fill: C.yellow, sw: 2 });
    k.line([[124, 24], [160, 24]], { sw: 1, stroke: C.subtle });
    k.line([[124, 32], [152, 32]], { sw: 1, stroke: C.subtle });
  }, "vn-bf9e91b1"],

  ["Small group", "group, team, crowd, trio, community, people", (k) => {
    k.person(34, 16, 0.85, { fill: C.sand });
    k.person(136, 16, 0.85, { fill: C.green });
    k.person(85, 0, 1.0, { fill: C.blue });
  }, "vn-d1ff4375"],

  ["Four emotion faces", "emotions, faces, mood, attitude, feelings, expressions", (k) => {
    k.face(36, 36, 28, "happy", C.green);
    k.face(114, 36, 28, "neutral", C.sand);
    k.face(36, 114, 28, "sad", C.blue);
    k.face(114, 114, 28, "surprised", C.yellow);
  }, "vn-6e7134f0"],

  // --- New people shapes (10) ---

  ["Pointing figure", "pointing, person, gesture, direction, explain, show", (k) => {
    k.person(44, 0, 1.1, { fill: C.green, pose: "point" });
    k.arrow([[92, 37], [116, 37]], { sw: 2, stroke: C.teal });
  }],

  ["Walking figure", "walking, stride, move, journey, step, person", (k) => {
    k.circle(54, 16, 14, { fill: C.paper, sw: 2 });
    k.circle(58, 14, 1.8, { fill: C.ink, sw: 1 });
    k.line(arcPts(56, 18, 5, 3, 0.1, Math.PI * 0.7, 4), { curved: true, sw: 1 });
    // Slight forward lean torso
    k.poly([[42, 34], [64, 34], [60, 74], [38, 74]], { fill: C.blue, sw: 2 });
    // Swinging arms
    k.line([[46, 42], [24, 62]], { sw: 2 });
    k.line([[60, 42], [82, 56]], { sw: 2 });
    // Mid-stride legs
    k.line([[44, 74], [28, 106]], { sw: 2 });
    k.line([[56, 74], [76, 106]], { sw: 2 });
    k.line([[16, 110], [92, 110]], { sw: 1, stroke: C.muted, strokeStyle: "dashed" });
  }],

  ["Running figure", "running, sprint, fast, action, hurry, energy", (k) => {
    // Motion lines behind
    k.line([[0, 32], [22, 32]], { sw: 1, stroke: C.muted });
    k.line([[4, 48], [26, 48]], { sw: 1, stroke: C.muted });
    k.circle(72, 16, 13, { fill: C.paper, sw: 2 });
    k.poly([[54, 34], [76, 38], [66, 72], [44, 68]], { fill: C.coral, sw: 2 });
    // Pumping arms
    k.line([[54, 42], [32, 48], [38, 62]], { sw: 2 });
    k.line([[72, 46], [96, 38], [102, 26]], { sw: 2 });
    // Sprinting legs
    k.line([[48, 70], [28, 86], [16, 76]], { sw: 2 });
    k.line([[62, 72], [84, 88], [98, 106]], { sw: 2 });
  }],

  ["Sitting at desk", "desk, working, laptop, office, study, sitting", (k) => {
    // Chair + seated person
    k.line([[16, 54], [16, 118]], { sw: 2, stroke: C.subtle });
    k.line([[16, 86], [48, 86]], { sw: 2, stroke: C.subtle });
    k.line([[44, 86], [44, 118]], { sw: 2, stroke: C.subtle });
    k.circle(46, 20, 13, { fill: C.paper, sw: 2 });
    k.rect(32, 36, 26, 44, { fill: C.blue, sw: 2 });
    // Arms reaching keyboard
    k.line([[56, 48], [86, 68]], { sw: 2 });
    // Bent legs
    k.line([[52, 80], [74, 86], [74, 118]], { sw: 2 });
    // Desk + laptop
    k.line([[68, 74], [164, 74]], { sw: 2, stroke: C.ink });
    k.line([[154, 74], [154, 118]], { sw: 2, stroke: C.ink });
    k.line([[92, 72], [126, 72], [136, 42]], { sw: 2, stroke: C.teal });
  }],

  ["Presenting at board", "presenting, teacher, speaker, whiteboard, talk, pitch", (k) => {
    k.person(34, 24, 0.9, { fill: C.blue, pose: "point" });
    // Easel / whiteboard
    k.rect(84, 0, 120, 82, { fill: C.paper, sw: 2 });
    k.line([[110, 82], [96, 118]], { sw: 2, stroke: C.subtle });
    k.line([[178, 82], [192, 118]], { sw: 2, stroke: C.subtle });
    // Mini chart on board
    k.line([[102, 58], [126, 40], [150, 48], [182, 20]], { sw: 2, stroke: C.teal });
    k.line([[98, 66], [186, 66]], { sw: 1, stroke: C.muted });
  }],

  ["Celebrating figure", "celebrate, victory, win, happy, cheer, success", (k) => {
    k.person(54, 22, 1.05, { fill: C.yellow, pose: "celebrate" });
    // Confetti sparks
    k.line([[18, 12], [28, 22]], { sw: 2, stroke: C.teal });
    k.line([[54, 0], [54, 14]], { sw: 2, stroke: C.amberInk });
    k.line([[90, 12], [80, 22]], { sw: 2, stroke: C.redInk });
  }],

  ["Confused figure", "confused, shrug, puzzled, unsure, doubt, question", (k) => {
    k.person(54, 34, 1.0, { fill: C.sand, pose: "shrug", mood: "confused" });
    k.text("?", 30, 16, { size: 18, color: C.redInk });
    k.text("?", 56, 8, { size: 22, color: C.amberInk });
    k.text("?", 82, 18, { size: 18, color: C.blueInk });
  }],

  ["Team of 4", "team, squad, collaboration, coworkers, four, group", (k) => {
    const fills = [C.blue, C.green, C.yellow, C.coral];
    fills.forEach((fill, i) => {
      k.person(28 + i * 54, i % 2 === 0 ? 10 : 0, 0.78, { fill });
    });
  }],

  ["Thumbs up hand", "thumbs, approve, like, agree, good, hand", (k) => {
    // Cuff
    k.rect(0, 46, 26, 54, { fill: C.blue, sw: 2 });
    // Fist + raised thumb
    const hand = [
      [26, 48], [44, 44], [52, 14], [62, 6], [70, 14], [66, 42],
      [96, 42], [102, 50], [96, 58], [100, 66], [94, 74], [96, 82], [90, 92],
      [84, 98], [26, 98],
    ];
    k.poly(hand, { fill: C.sand, sw: 2, curved: true });
    k.line([[72, 58], [94, 58]], { sw: 1, stroke: C.subtle });
    k.line([[72, 72], [92, 72]], { sw: 1, stroke: C.subtle });
    k.line([[72, 86], [88, 86]], { sw: 1, stroke: C.subtle });
  }],

  ["Head with gears", "mindset, thinking, cognition, brain, gears, head", (k) => {
    // Side-profile head silhouette
    const head = [
      ...arcPts(58, 52, 46, 46, Math.PI * 0.65, Math.PI * 2.08, 14),
      [112, 68], [102, 74], [106, 82], [98, 92], [84, 94], [80, 114], [38, 114], [40, 94],
    ];
    k.poly(head, { fill: C.paper, sw: 2, curved: true });
    // Two interlocking gears inside head
    k.poly(gearPts(48, 48, 22, 15, 7), { fill: C.yellow, sw: 1 });
    k.circle(48, 48, 7, { fill: C.paper, sw: 1 });
    k.poly(gearPts(76, 62, 15, 10, 6), { fill: C.blue, sw: 1 });
    k.circle(76, 62, 5, { fill: C.paper, sw: 1 });
  }],
]);
