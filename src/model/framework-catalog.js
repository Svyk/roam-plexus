// Catalog of thinking frameworks. Each entry is data for a layout kind in framework-layouts.js.
// Names of the methods are public knowledge; every layout and every prompt below is written for Plexus.
import { USE_WHEN } from "./framework-use.js";

export const GROUPS = Object.freeze([
  { id: "futures", name: "Futures and risk" },
  { id: "ideas", name: "Ideas and brainstorming" },
  { id: "meetings", name: "Meetings and workshops" },
  { id: "problems", name: "Problem solving" },
  { id: "research", name: "Research and design" },
  { id: "roadmaps", name: "Roadmaps and priorities" },
  { id: "story", name: "Story and writing" },
  { id: "strategy", name: "Strategy and business" },
]);

const cell = (title, hint, col, row, extra = {}) => ({ title, hint, col, row, ...extra });
const list = (rows) => rows.map(([title, hint]) => ({ title, hint }));
const fw = (id, group, name, summary, layout) => ({ id, group, name, summary, use: USE_WHEN[id] ?? "", layout });
const quad = (axes, cells) => ({ kind: "grid", cols: 2, cellW: 300, cellH: 170, axes, cells });
const blank = (n) => Array.from({ length: n }, () => ({ title: "", hint: "" }));

export const FRAMEWORKS = Object.freeze([
  // ------------------------------------------------------------ futures and risk
  fw("futures-wheel", "futures", "Futures wheel", "Put a change in the centre and follow what it sets off.", {
    kind: "radial", centre: { title: "The change", hint: "State the event or trend in one line" },
    items: list([
      ["Effect 1", "What changes straight away"], ["Effect 2", "Who is affected first"], ["Effect 3", "What gets easier"],
      ["Effect 4", "What gets harder"], ["Effect 5", "What stops happening"], ["Effect 6", "What starts happening"],
    ]),
  }),
  fw("sun-ray", "futures", "Sun ray diagram", "Look at one idea from every side by writing a ray for each question.", {
    kind: "radial", heads: false, centre: { title: "The idea", hint: "Name what you are testing" }, boxW: 190,
    items: list([
      ["Who gains", "People who benefit"], ["Who loses", "People who give something up"], ["What it needs", "Skills, money, time"],
      ["What it replaces", "What we stop doing"], ["What could go wrong", "The likely failure"], ["What it leads to", "The next thing it opens"],
      ["What it costs", "In money and effort"], ["What it changes", "Habits, rules, tools"],
    ]),
  }),
  fw("prune-future", "futures", "Prune the future", "Grow branches of possible futures, then cut the ones you will not plan for.", {
    kind: "tree", direction: "right", boxW: 210, gapDepth: 70,
    root: {
      title: "Today", hint: "Where we are now",
      children: ["A", "B", "C"].map((l) => ({
        title: `Future ${l}`, hint: "One way things could go",
        children: [{ title: "What leads there", hint: "Signs or events on the way" }, { title: "Keep or prune", hint: "Plan for it, or let it go" }],
      })),
    },
  }),
  fw("pre-mortem", "futures", "Pre-mortem", "Assume the project failed and work out why before it starts.", {
    kind: "columns", colW: 250, bodyH: 340,
    columns: [
      { title: "What went wrong", hint: "Picture the failure in detail" },
      { title: "Why it happened", hint: "The causes behind each failure" },
      { title: "Early signs", hint: "What we would notice first" },
      { title: "What we do now", hint: "A step to prevent or soften it" },
    ],
  }),
  fw("risk-matrix", "futures", "Risk matrix", "Place each risk by how likely it is and how much it would hurt.", {
    kind: "grid", cols: 3, cellW: 190, cellH: 110, rowHeaderW: 130,
    colHeaders: ["Impact: low", "Impact: medium", "Impact: high"],
    rowHeaders: ["Likelihood: high", "Likelihood: medium", "Likelihood: low"],
    cells: [
      cell("Plan", "Risks go here", 0, 0, { tone: 1 }), cell("Act soon", "Risks go here", 1, 0, { tone: 5 }), cell("Act now", "Risks go here", 2, 0, { tone: 3 }),
      cell("Watch", "Risks go here", 0, 1, { tone: 2 }), cell("Plan", "Risks go here", 1, 1, { tone: 1 }), cell("Act soon", "Risks go here", 2, 1, { tone: 5 }),
      cell("Accept", "Risks go here", 0, 2, { tone: 2 }), cell("Watch", "Risks go here", 1, 2, { tone: 2 }), cell("Plan", "Risks go here", 2, 2, { tone: 1 }),
    ],
  }),
  fw("scenario-matrix", "futures", "Scenario matrix", "Cross two big uncertainties to get four different futures.", quad(
    { x: "Uncertainty A (one end to the other)", y: "Uncertainty B" },
    [
      cell("Scenario 2", "A name and one sentence about this future", 0, 0, { tone: 0 }), cell("Scenario 1", "A name and one sentence about this future", 1, 0, { tone: 1 }),
      cell("Scenario 4", "A name and one sentence about this future", 0, 1, { tone: 2 }), cell("Scenario 3", "A name and one sentence about this future", 1, 1, { tone: 3 }),
    ],
  )),

  // ------------------------------------------------------------ ideas and brainstorming
  fw("dump-lump-jump", "ideas", "Dump, lump, jump", "Pour out ideas, group them, then leap from each group.", {
    kind: "columns", colW: 300, bodyH: 400,
    columns: [
      { title: "Dump", hint: "Write every idea, no filtering" },
      { title: "Lump", hint: "Group the ideas that belong together" },
      { title: "Jump", hint: "Use each group to reach a new idea" },
    ],
  }),
  fw("crazy-eights", "ideas", "Crazy eights", "Eight quick sketches of one problem, a minute each.", {
    kind: "grid", cols: 4, cellW: 220, cellH: 190,
    cells: Array.from({ length: 8 }, (_, i) => ({ title: `Idea ${i + 1}`, hint: "Sketch it in one minute" })),
  }),
  fw("anti-problem", "ideas", "Anti-problem", "Ask how to make things worse, then turn each answer around.", {
    kind: "steps", direction: "row", boxW: 220, gap: 50,
    items: [
      { title: "The problem", hint: "What do we want to fix?" },
      { title: "The anti-problem", hint: "How could we make it worse on purpose?" },
      { title: "Ways to cause it", hint: "List the actions that would do it" },
      { title: "Turn them around", hint: "Flip each action into a real idea" },
    ],
  }),
  fw("design-the-box", "ideas", "Design the box", "Sketch the front of the product box to find what matters.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 130,
    cells: [
      cell("Product name", "What is it called?", 0, 0, { colSpan: 2, tone: 1 }), cell("Slogan", "One line that sells it", 2, 0, { tone: 5 }),
      cell("Picture", "Draw what the buyer sees", 0, 1, { rowSpan: 2, tone: 0 }), cell("Key benefits", "Three things the buyer gets", 1, 1, { colSpan: 2, tone: 2 }),
      cell("Who it is for", "The person who picks it up", 1, 2, { tone: 4 }), cell("Proof", "Why they should believe it", 2, 2, { tone: 3 }),
    ],
  }),
  fw("how-might-we", "ideas", "How might we", "Turn a problem into open questions that invite ideas.", {
    kind: "grid", cols: 3, cellW: 260, cellH: 150,
    cells: [
      cell("What we saw", "The problem or need, in plain words", 0, 0, { colSpan: 3, tone: 1 }),
      cell("How might we…", "A question that starts with an action", 0, 1, { tone: 0 }),
      cell("How might we…", "A narrower version of it", 1, 1, { tone: 0 }),
      cell("How might we…", "A bolder version of it", 2, 1, { tone: 0 }),
    ],
  }),
  fw("scamper", "ideas", "SCAMPER", "Seven prompts that change an existing idea.", {
    kind: "grid", cols: 4, cellW: 220, cellH: 150,
    cells: [
      cell("Substitute", "What could we swap out?", 0, 0, { tone: 0 }), cell("Combine", "What could we merge?", 1, 0, { tone: 1 }),
      cell("Adapt", "What could we borrow?", 2, 0, { tone: 2 }), cell("Modify", "What could be bigger or smaller?", 3, 0, { tone: 3 }),
      cell("Put to other use", "Who else could use it?", 0, 1, { tone: 4 }), cell("Eliminate", "What can we remove?", 1, 1, { tone: 5 }),
      cell("Reverse", "What if we flip the order?", 2, 1, { tone: 6 }), cell("Best ideas", "Circle the ones to keep", 3, 1, { tone: 7 }),
    ],
  }),
  fw("six-hats", "ideas", "Six thinking hats", "Look at a question six ways, one hat at a time.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 140,
    cells: [
      cell("White hat", "Facts and figures we have", 0, 0, { tone: 7 }), cell("Red hat", "Feelings and gut reactions", 1, 0, { tone: 3 }),
      cell("Black hat", "Risks and what could fail", 2, 0, { tone: 4 }), cell("Yellow hat", "Benefits and value", 0, 1, { tone: 1 }),
      cell("Green hat", "New ideas and options", 1, 1, { tone: 2 }), cell("Blue hat", "Process and next steps", 2, 1, { tone: 0 }),
    ],
  }),
  fw("mind-map", "ideas", "Mind map", "A topic in the middle with the main themes around it.", {
    kind: "radial", heads: false, centre: { title: "Topic", hint: "The subject you are exploring" },
    items: list(Array.from({ length: 6 }, (_, i) => [`Theme ${i + 1}`, "A main branch of the topic"])),
  }),
  fw("squid", "ideas", "SQUID", "Turn a topic into questions, answers and sharper follow-up questions.", {
    kind: "grid", cols: 4, cellW: 230, cellH: 90,
    colHeaders: ["Question", "Answer", "How sure are we", "Follow-up question"],
    cells: blank(12).map((c, i) => ({ ...c, hint: i < 4 ? ["Ask it in one line", "Our best answer so far", "Strong, shaky or a guess", "What this makes us ask next"][i] : "" })),
  }),
  fw("product-pinocchio", "ideas", "Product Pinocchio", "Turn a rough wooden prototype into something real.", {
    kind: "grid", cols: 3, cellW: 260, cellH: 140,
    cells: [
      cell("The puppet", "What the rough idea is today", 0, 0, { tone: 5 }), cell("The strings", "What keeps it from moving on its own", 1, 0, { tone: 3 }),
      cell("The real thing", "What it looks like once it works", 2, 0, { tone: 2 }), cell("Who it is for", "The person who would use it", 0, 1, { tone: 0 }),
      cell("What must be true", "Conditions for it to come alive", 1, 1, { tone: 1 }), cell("First step", "The smallest move that makes it more real", 2, 1, { tone: 4 }),
    ],
  }),

  // ------------------------------------------------------------ meetings and workshops
  fw("working-agreement", "meetings", "Team working agreement", "Write down how the team will work together.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 150,
    cells: [
      cell("How we talk", "Channels, tone, response times", 0, 0, { tone: 0 }), cell("How we decide", "Who decides what, and how", 1, 0, { tone: 1 }),
      cell("How we disagree", "What we do when we do not agree", 2, 0, { tone: 2 }), cell("Meetings", "Start, finish, and what is expected", 0, 1, { tone: 3 }),
      cell("When we are around", "Hours, time zones, time off", 1, 1, { tone: 4 }), cell("What we expect", "Of each other and of ourselves", 2, 1, { tone: 5 }),
    ],
  }),
  fw("history-map", "meetings", "History map", "Lay out how the work got here, from the start to today.", {
    kind: "steps", direction: "row", boxW: 200, gap: 50, boxH: 160,
    items: [
      { title: "The start", hint: "How did it begin?" }, { title: "Early days", hint: "What did we try first?" },
      { title: "Turning point", hint: "What changed the direction?" }, { title: "Recently", hint: "What has happened lately?" },
      { title: "Today", hint: "Where do we stand?" },
    ],
  }),
  fw("sailboat", "meetings", "Sailboat retrospective", "The team is a boat; name what pushes it and what holds it back.", {
    kind: "nodes",
    nodes: [
      { id: "wind", title: "Wind", hint: "What pushes us forward", x: 0, y: 0, w: 240, h: 140, tone: 0 },
      { id: "boat", title: "Our boat", hint: "The team and the work we do", x: 330, y: 150, w: 240, h: 140, tone: 1 },
      { id: "island", title: "Island", hint: "The goal we are sailing to", x: 660, y: 0, w: 240, h: 140, tone: 2 },
      { id: "anchor", title: "Anchors", hint: "What slows us down", x: 120, y: 340, w: 240, h: 140, tone: 5 },
      { id: "rocks", title: "Rocks", hint: "Risks ahead of us", x: 540, y: 340, w: 240, h: 140, tone: 3 },
    ],
    links: [{ from: "wind", to: "boat" }, { from: "boat", to: "island" }],
  }),
  fw("start-stop-continue", "meetings", "Start, stop, continue", "Sort what to begin, drop and keep doing.", {
    kind: "columns", colW: 300, bodyH: 380,
    columns: [
      { title: "Start", hint: "What we should begin doing", tone: 2 },
      { title: "Stop", hint: "What we should drop", tone: 3 },
      { title: "Continue", hint: "What is working and stays", tone: 0 },
    ],
  }),
  fw("four-ls", "meetings", "Four Ls", "A retrospective in four lists.", quad(
    null,
    [
      cell("Liked", "What we enjoyed", 0, 0, { tone: 2 }), cell("Learned", "What we found out", 1, 0, { tone: 0 }),
      cell("Lacked", "What was missing", 0, 1, { tone: 3 }), cell("Longed for", "What we wish we had", 1, 1, { tone: 1 }),
    ],
  )),
  fw("mad-sad-glad", "meetings", "Mad, sad, glad", "Collect how the team felt about the period.", {
    kind: "columns", colW: 300, bodyH: 380,
    columns: [
      { title: "Mad", hint: "What frustrated us", tone: 3 },
      { title: "Sad", hint: "What let us down", tone: 0 },
      { title: "Glad", hint: "What made us happy", tone: 2 },
    ],
  }),
  fw("campfire", "meetings", "Campfire", "Gather around a theme and swap stories.", {
    kind: "steps", direction: "row", boxW: 220, gap: 50, boxH: 170,
    items: [
      { title: "Light the fire", hint: "Name the theme for tonight" }, { title: "Tell stories", hint: "One short story each, no comments yet" },
      { title: "What stuck", hint: "Pick out the lines people remember" }, { title: "Carry it forward", hint: "What we will do with what we heard" },
    ],
  }),
  fw("cover-story", "meetings", "Cover story", "Imagine the magazine cover that tells the story of your success.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 150,
    cells: [
      cell("Headline", "The sentence that makes people read on", 0, 0, { colSpan: 2, tone: 1 }),
      cell("Main picture", "Draw the scene on the cover", 0, 1, { rowSpan: 2, tone: 0, }),
      cell("A quote", "What someone involved would say", 1, 1, { tone: 4 }),
      cell("The facts", "Three numbers or events behind it", 1, 2, { tone: 2 }),
    ],
  }),

  // ------------------------------------------------------------ problem solving
  fw("argument-map", "problems", "Argument map", "Show a claim, the reasons for it and what stands against it.", {
    kind: "tree", direction: "right", boxW: 220, gapDepth: 70,
    root: {
      title: "Claim", hint: "What are we trying to show?",
      children: [
        { title: "Reason for", hint: "A point in its favour", children: [{ title: "Evidence", hint: "What backs the reason" }] },
        { title: "Reason for", hint: "Another point in its favour", children: [{ title: "Evidence", hint: "What backs the reason" }] },
        { title: "Objection", hint: "A point against it", children: [{ title: "Reply", hint: "How we answer the objection" }] },
      ],
    },
  }),
  fw("evaporating-clouds", "problems", "Evaporating clouds", "Break a conflict by finding the needs behind each side.", {
    kind: "nodes",
    nodes: [
      { id: "goal", title: "Shared goal", hint: "What both sides want to reach", x: 0, y: 190, w: 240, h: 130, tone: 2 },
      { id: "needA", title: "Need A", hint: "What side A must have to reach the goal", x: 330, y: 0, w: 260, h: 140, tone: 0 },
      { id: "needB", title: "Need B", hint: "What side B must have to reach the goal", x: 330, y: 370, w: 260, h: 140, tone: 0 },
      { id: "wantA", title: "Want A", hint: "The action side A asks for", x: 680, y: 0, w: 240, h: 140, tone: 1 },
      { id: "wantB", title: "Want B", hint: "The action side B asks for", x: 680, y: 370, w: 240, h: 140, tone: 1 },
    ],
    links: [
      { from: "needA", to: "goal" }, { from: "needB", to: "goal" }, { from: "wantA", to: "needA" }, { from: "wantB", to: "needB" },
      { from: "wantA", to: "wantB", both: true, dash: true, color: "#e03131", label: "conflict" },
    ],
  }),
  fw("five-whys", "problems", "Five whys", "Ask why again and again until you reach a cause you can act on.", {
    kind: "tree", direction: "down", boxW: 420, boxH: 70, gapDepth: 34,
    root: (() => {
      const whys = ["First why", "Second why", "Third why", "Fourth why", "Fifth why"];
      let node = { title: "Root cause", hint: "The cause we can fix" };
      for (let i = whys.length - 1; i >= 0; i -= 1) node = { title: whys[i], hint: i === 0 ? "Why did the problem happen?" : "Why did that happen?", children: [node] };
      return { title: "The problem", hint: "What went wrong, in one sentence", children: [node] };
    })(),
  }),
  fw("fishbone", "problems", "Fishbone", "Sort the possible causes of a problem into branches.", {
    kind: "fishbone", head: { title: "The problem", hint: "The effect you want to explain" },
    categories: [
      { title: "People", hint: "Skills, training, workload" }, { title: "Process", hint: "Steps, rules, hand-offs" },
      { title: "Equipment", hint: "Machines, tools, software" }, { title: "Materials", hint: "Inputs and supplies" },
      { title: "Environment", hint: "Place, conditions, timing" }, { title: "Measurement", hint: "Data, checks, records" },
    ],
  }),
  fw("sipoc", "problems", "SIPOC", "Outline a process from its suppliers to its customers.", {
    kind: "columns", colW: 220, gap: 12, bodyH: 340,
    columns: [
      { title: "Suppliers", hint: "Who provides the inputs" }, { title: "Inputs", hint: "What the process receives" },
      { title: "Process", hint: "The main steps, four to seven" }, { title: "Outputs", hint: "What the process produces" },
      { title: "Customers", hint: "Who receives the outputs" },
    ],
  }),
  fw("dmaic", "problems", "DMAIC", "Five phases for improving an existing process.", {
    kind: "steps", direction: "row", boxW: 200, gap: 46, boxH: 150,
    items: [
      { title: "Define", hint: "The problem, the goal, the scope" }, { title: "Measure", hint: "How the process performs today" },
      { title: "Analyze", hint: "What causes the gap" }, { title: "Improve", hint: "Changes that remove the causes" },
      { title: "Control", hint: "How we keep the gain" },
    ],
  }),
  fw("pdca", "problems", "Plan, do, check, act", "A loop of small improvements.", {
    kind: "cycle", boxW: 230,
    items: [
      { title: "Plan", hint: "What will we change, and what do we expect?" }, { title: "Do", hint: "Try it on a small scale" },
      { title: "Check", hint: "What actually happened?" }, { title: "Act", hint: "Adopt it, adjust it, or drop it" },
    ],
  }),
  fw("is-is-not", "problems", "Is and is not", "Describe a problem by what it is and what it is not.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 100, rowHeaderW: 130,
    colHeaders: ["Is", "Is not"], rowHeaders: ["What", "Where", "When", "How much"],
    cells: [
      cell("", "What is affected?", 0, 0), cell("", "What could be affected but is not?", 1, 0),
      cell("", "Where is it seen?", 0, 1), cell("", "Where is it not seen?", 1, 1),
      cell("", "When did it start or happen?", 0, 2), cell("", "When did it not happen?", 1, 2),
      cell("", "How big, how often?", 0, 3), cell("", "What size or count is missing?", 1, 3),
    ],
  }),
  fw("issue-tree", "problems", "Issue tree", "Split a problem into parts that do not overlap.", {
    kind: "tree", direction: "right", boxW: 210, gapDepth: 70,
    root: {
      title: "The problem", hint: "State it as a question",
      children: ["Part 1", "Part 2", "Part 3"].map((t) => ({
        title: t, hint: "A piece of the problem",
        children: [{ title: "Cause", hint: "Something to check" }, { title: "Cause", hint: "Something else to check" }],
      })),
    },
  }),

  // ------------------------------------------------------------ research and design
  fw("research-question-map", "research", "Research question map", "Break a main question into what you need to find out.", {
    kind: "radial", heads: false, centre: { title: "Main question", hint: "The thing you want answered" },
    items: list([
      ["What is known", "Facts already in hand"], ["What is unknown", "Gaps to fill"], ["Who to ask", "People with answers"],
      ["Where to look", "Sources and places"], ["How to measure", "Methods and data"], ["Why it matters", "What the answer changes"],
    ]),
  }),
  fw("stakeholder-map", "research", "Stakeholder map", "Place people by how much power and interest they have.", quad(
    { x: "Interest (low to high)", y: "Power (low to high)" },
    [
      cell("Keep satisfied", "Powerful, not much interested: list who", 0, 0, { tone: 1 }), cell("Manage closely", "Powerful and interested: list who", 1, 0, { tone: 3 }),
      cell("Monitor", "Little power, little interest: list who", 0, 1, { tone: 7 }), cell("Keep informed", "Interested, little power: list who", 1, 1, { tone: 0 }),
    ],
  )),
  fw("source-synthesis", "research", "Book or article synthesis", "Sum up a source on one page.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 140,
    cells: [
      cell("The question", "What is the author asking?", 0, 0, { tone: 0 }), cell("The claim", "The main answer, in a sentence", 1, 0, { tone: 1 }),
      cell("The evidence", "What the author uses to support it", 2, 0, { tone: 2 }), cell("The method", "How the author went about it", 0, 1, { tone: 4 }),
      cell("The limits", "Where it falls short", 1, 1, { tone: 3 }), cell("My take", "What I will use or question", 2, 1, { tone: 5 }),
    ],
  }),
  fw("affinity-map", "research", "Affinity map", "Sort loose observations into themes.", {
    kind: "columns", colW: 240, bodyH: 400,
    columns: [
      { title: "Unsorted notes", hint: "One observation per note", tone: 7 },
      { title: "Theme 1", hint: "Name the theme once notes gather", tone: 0 },
      { title: "Theme 2", hint: "Name the theme once notes gather", tone: 1 },
      { title: "Theme 3", hint: "Name the theme once notes gather", tone: 2 },
    ],
  }),
  fw("assumption-test", "research", "Assumption test", "List what you are taking for granted and how to check it.", {
    kind: "grid", cols: 4, cellW: 220, cellH: 90,
    colHeaders: ["We assume", "Why it matters", "How we test it", "What we found"],
    cells: blank(12).map((c, i) => ({ ...c, hint: i < 4 ? ["Write one belief", "What breaks if it is wrong", "A cheap, quick check", "Kept, changed or dropped"][i] : "" })),
  }),
  fw("service-blueprint", "research", "Service blueprint", "Follow a service from what the customer sees to what supports it.", {
    kind: "grid", cols: 5, cellW: 200, cellH: 100, rowHeaderW: 140,
    colHeaders: ["Stage 1", "Stage 2", "Stage 3", "Stage 4", "Stage 5"],
    rowHeaders: ["Customer actions", "Front stage", "Back stage", "Support systems"],
    cells: blank(20).map((c, i) => ({ ...c, hint: i < 5 ? ["What the customer does", "", "", "", ""][i] : i % 5 === 0 ? ["", "What staff do in view", "What staff do out of view", "Tools and partners"][Math.floor(i / 5)] : "" })),
  }),
  fw("empathy-map", "research", "Empathy map", "See the world as one person sees it.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 130,
    cells: [
      cell("Who", "Name the person and their situation", 0, 0, { colSpan: 2, tone: 1 }),
      cell("Says", "Words they use out loud", 0, 1, { tone: 0 }), cell("Thinks", "What goes on in their head", 1, 1, { tone: 4 }),
      cell("Does", "What you can see them do", 0, 2, { tone: 2 }), cell("Feels", "Worries and hopes", 1, 2, { tone: 3 }),
      cell("Pains", "What gets in their way", 0, 3, { tone: 5 }), cell("Gains", "What they are after", 1, 3, { tone: 6 }),
    ],
  }),
  fw("journey-map", "research", "Customer journey map", "Follow someone through the stages of an experience.", {
    kind: "grid", cols: 5, cellW: 190, cellH: 100, rowHeaderW: 130,
    colHeaders: ["Stage 1", "Stage 2", "Stage 3", "Stage 4", "Stage 5"],
    rowHeaders: ["Doing", "Thinking", "Feeling", "Pain points", "Ideas"],
    cells: blank(25).map((c, i) => ({ ...c, hint: i % 5 === 0 ? ["What they do", "What they ask themselves", "How they feel", "What frustrates them", "What we could try"][i / 5] : "" })),
  }),
  fw("persona", "research", "Persona", "Describe a typical user on one page.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 130,
    cells: [
      cell("Name and role", "Who they are, in a line", 0, 0, { tone: 1 }), cell("Context", "Where and when they use it", 1, 0, { tone: 0 }),
      cell("Goals", "What they are trying to get done", 0, 1, { tone: 2 }), cell("Frustrations", "What gets in their way", 1, 1, { tone: 3 }),
      cell("What they need", "From us, in order of importance", 0, 2, { tone: 4 }), cell("In their words", "A quote that sounds like them", 1, 2, { tone: 5 }),
    ],
  }),

  fw("dikw-pyramid", "research", "Data to wisdom pyramid", "Climb from raw data to a decision you can defend.", {
    kind: "pyramid", width: 520, levelH: 100,
    levels: [
      { title: "Wisdom", hint: "What we decide, and why it is the right call" },
      { title: "Knowledge", hint: "What the patterns mean for our question" },
      { title: "Information", hint: "The data sorted, labelled and put in context" },
      { title: "Data", hint: "The raw facts and measurements we have" },
    ],
  }),

  // ------------------------------------------------------------ roadmaps and priorities
  fw("covey-matrix", "roadmaps", "Urgent and important matrix", "Sort tasks by urgency and importance.", quad(
    { x: "Urgency (low to high)", y: "Importance (low to high)" },
    [
      cell("Schedule", "Important, not urgent: set a time", 0, 0, { tone: 0 }), cell("Do now", "Important and urgent", 1, 0, { tone: 3 }),
      cell("Drop", "Neither important nor urgent", 0, 1, { tone: 7 }), cell("Hand off", "Urgent, not important: who can take it?", 1, 1, { tone: 1 }),
    ],
  )),
  fw("moscow", "roadmaps", "MoSCoW", "Rank requirements into four groups.", {
    kind: "columns", colW: 240, bodyH: 380,
    columns: [
      { title: "Must have", hint: "Without these we fail", tone: 3 }, { title: "Should have", hint: "Important, but there is a workaround", tone: 1 },
      { title: "Could have", hint: "Nice if time allows", tone: 2 }, { title: "Will not have", hint: "Agreed to leave out for now", tone: 7 },
    ],
  }),
  fw("rice", "roadmaps", "RICE scoring", "Score each idea on reach, impact, confidence and effort.", {
    kind: "grid", cols: 6, cellW: 150, colWidths: [230, 130, 130, 140, 130, 150], cellH: 70,
    colHeaders: ["Idea", "Reach", "Impact", "Confidence", "Effort", "Score"],
    cells: blank(30).map((c, i) => ({ ...c, hint: i === 0 ? "Name the idea" : i === 1 ? "People per period" : i === 2 ? "Small to large" : i === 3 ? "Percent" : i === 4 ? "Person-months" : i === 5 ? "Reach x impact x confidence / effort" : "" })),
  }),
  fw("hundred-dollar", "roadmaps", "$100 test", "Spend an imaginary $100 across the options to see what matters.", {
    kind: "grid", cols: 2, cellW: 320, colWidths: [420, 220], cellH: 60,
    colHeaders: ["Option", "Dollars (100 in total)"],
    cells: blank(16).map((c, i) => ({ ...c, hint: i === 0 ? "Name an option" : i === 1 ? "How much would you put on it?" : "" })),
  }),
  fw("story-map", "roadmaps", "User story map", "Lay out what users do, then slice it into releases.", {
    kind: "grid", cols: 4, cellW: 210, cellH: 100, rowHeaderW: 130,
    colHeaders: ["Activity 1", "Activity 2", "Activity 3", "Activity 4"],
    rowHeaders: ["Steps", "First release", "Second release", "Later"],
    cells: blank(16).map((c, i) => ({ ...c, hint: i % 4 === 0 ? ["The steps inside each activity", "The smallest useful slice", "What comes next", "What can wait"][i / 4] : "" })),
  }),
  fw("now-next-later", "roadmaps", "Now, next, later", "A roadmap without dates.", {
    kind: "columns", colW: 300, bodyH: 400,
    columns: [
      { title: "Now", hint: "In progress and committed", tone: 2 },
      { title: "Next", hint: "Likely soon, still being shaped", tone: 1 },
      { title: "Later", hint: "Ideas we may pick up", tone: 0 },
    ],
  }),
  fw("project-breakdown", "roadmaps", "Project breakdown", "Split a project into workstreams and tasks.", {
    kind: "tree", direction: "right", boxW: 210, gapDepth: 70,
    root: {
      title: "The project", hint: "The result in one line",
      children: ["Workstream 1", "Workstream 2", "Workstream 3"].map((t) => ({
        title: t, hint: "A part of the result",
        children: [{ title: "Task", hint: "One piece of work, with an owner" }, { title: "Task", hint: "Another piece of work" }],
      })),
    },
  }),
  fw("impact-effort", "roadmaps", "Impact and effort matrix", "Find the quick wins among your options.", quad(
    { x: "Effort (low to high)", y: "Impact (low to high)" },
    [
      cell("Quick wins", "Big gain, little work", 0, 0, { tone: 2 }), cell("Big bets", "Big gain, big work", 1, 0, { tone: 1 }),
      cell("Fill-ins", "Small gain, little work", 0, 1, { tone: 0 }), cell("Time sinks", "Small gain, big work", 1, 1, { tone: 3 }),
    ],
  )),
  fw("okr", "roadmaps", "Objectives and key results", "One ambitious goal and the numbers that show progress.", {
    kind: "tree", direction: "right", boxW: 230, gapDepth: 70,
    root: {
      title: "Objective", hint: "What do we want to achieve?",
      children: [1, 2, 3].map((n) => ({ title: `Key result ${n}`, hint: "A number that shows we got there" })),
    },
  }),
  fw("planning-radar", "roadmaps", "Planning radar", "Place work on rings by how soon it needs attention.", {
    kind: "radial", heads: false, boxW: 200, centre: { title: "Our focus", hint: "The one thing everything circles" },
    items: list([
      ["This week", "Work that cannot wait"], ["This month", "Work being lined up"], ["This quarter", "Work we have agreed to"],
      ["This year", "Bets we intend to place"], ["Watching", "Signals that could change the plan"], ["Parked", "Good ideas with no date"],
    ]),
  }),
  fw("goal-momentum", "roadmaps", "Goal momentum matrix", "See which goals are moving and which are stuck.", quad(
    { x: "Momentum (low to high)", y: "Importance (low to high)" },
    [
      cell("Revive", "Important but stalled: what is blocking it?", 0, 0, { tone: 3 }), cell("Protect", "Important and moving: keep it safe", 1, 0, { tone: 2 }),
      cell("Let go", "Stalled and minor: stop or park it", 0, 1, { tone: 7 }), cell("Ride along", "Moving but minor: do not over-invest", 1, 1, { tone: 0 }),
    ],
  )),
  fw("outcome-story-map", "roadmaps", "Outcome story map", "Organise a plan around the changes you want to see.", {
    kind: "grid", cols: 4, cellW: 220, cellH: 110, rowHeaderW: 140,
    colHeaders: ["Outcome 1", "Outcome 2", "Outcome 3", "Outcome 4"],
    rowHeaders: ["Who changes", "What changes", "Work that gets us there"],
    cells: blank(12).map((c, i) => ({ ...c, hint: i % 4 === 0 ? ["The people who will notice", "What they do differently", "The pieces of work behind it"][i / 4] : "" })),
  }),

  // ------------------------------------------------------------ story and writing
  fw("simple-story", "story", "Simple story", "Four beats that carry a short story.", {
    kind: "steps", direction: "row", boxW: 220, gap: 50, boxH: 150,
    items: [
      { title: "Setup", hint: "Who, where, and what normal looks like" }, { title: "Trouble", hint: "What upsets the normal" },
      { title: "Turn", hint: "The choice or event that changes things" }, { title: "Resolution", hint: "Where things end up" },
    ],
  }),
  fw("story-arc", "story", "Story arc", "Track the rise and fall of tension across a story.", {
    kind: "axes", w: 760, h: 420, xLabel: "Time in the story", yLabel: "Tension", yEnds: ["Calm", "High"],
    curve: { points: [[0, 0.12], [0.2, 0.32], [0.5, 0.92], [0.75, 0.42], [1, 0.12]] },
    marks: [
      { at: [0, 0.12], label: "Opening", below: true }, { at: [0.2, 0.32], label: "Rising action", below: true }, { at: [0.5, 0.92], label: "Climax" },
      { at: [0.75, 0.42], label: "Falling action", below: true }, { at: [1, 0.12], label: "Ending", below: true },
    ],
  }),
  fw("three-act", "story", "Three acts", "Setup, confrontation, resolution.", {
    kind: "columns", colW: 300, bodyH: 400,
    columns: [
      { title: "Act one", hint: "Set up the world and the problem", tone: 0 },
      { title: "Act two", hint: "Raise the stakes and the obstacles", tone: 1 },
      { title: "Act three", hint: "Face the problem and settle it", tone: 2 },
    ],
  }),
  fw("character-arc", "story", "Character arc", "Plan how a character changes.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 140,
    cells: [
      cell("At the start", "Who they are when we meet them", 0, 0, { tone: 0 }), cell("What they want", "The goal they chase", 1, 0, { tone: 1 }),
      cell("What they need", "What they must learn or face", 2, 0, { tone: 2 }), cell("What holds them back", "A fear, belief or habit", 0, 1, { tone: 3 }),
      cell("The turning point", "The moment that pushes change", 1, 1, { tone: 4 }), cell("At the end", "Who they have become", 2, 1, { tone: 5 }),
    ],
  }),
  fw("scene-planner", "story", "Scene planner", "Plan one scene before writing it.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 130,
    cells: [
      cell("Whose eyes", "Point of view for this scene", 0, 0, { tone: 0 }), cell("Where and when", "Setting and time of day", 1, 0, { tone: 1 }),
      cell("What they want", "The goal for the scene", 2, 0, { tone: 2 }), cell("What stands in the way", "The conflict", 0, 1, { tone: 3 }),
      cell("How it ends", "Win, lose or something in between", 1, 1, { tone: 4 }), cell("What changes", "What is different afterwards", 2, 1, { tone: 5 }),
    ],
  }),
  fw("hero-journey", "story", "Hero's journey", "A hero leaves home, is tested, and returns changed.", {
    kind: "cycle", boxW: 200,
    items: [
      { title: "Ordinary world", hint: "Life before the story" }, { title: "The call", hint: "Something pulls them out" },
      { title: "Crossing over", hint: "They commit and go" }, { title: "Trials", hint: "Allies, enemies, tests" },
      { title: "The ordeal", hint: "The greatest danger" }, { title: "The reward", hint: "What they win" },
      { title: "The road back", hint: "Heading home, with a cost" }, { title: "Return", hint: "Home again, changed" },
    ],
  }),

  // ------------------------------------------------------------ strategy and business
  fw("swot", "strategy", "SWOT", "Strengths, weaknesses, opportunities and threats.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 160, rowHeaderW: 110,
    colHeaders: ["Helpful", "Harmful"], rowHeaders: ["Inside", "Outside"],
    cells: [
      cell("Strengths", "What we do well", 0, 0, { tone: 2 }), cell("Weaknesses", "Where we fall short", 1, 0, { tone: 3 }),
      cell("Opportunities", "Outside chances to use", 0, 1, { tone: 0 }), cell("Threats", "Outside risks to guard against", 1, 1, { tone: 1 }),
    ],
  }),
  fw("pestle", "strategy", "PESTLE", "Scan the outside forces on a business.", {
    kind: "grid", cols: 3, cellW: 250, cellH: 130,
    cells: [
      cell("Political", "Policy, regulation, stability", 0, 0, { tone: 0 }), cell("Economic", "Growth, prices, costs", 1, 0, { tone: 1 }),
      cell("Social", "Habits, values, demographics", 2, 0, { tone: 2 }), cell("Technological", "New tools and methods", 0, 1, { tone: 4 }),
      cell("Legal", "Laws and standards", 1, 1, { tone: 5 }), cell("Environmental", "Climate and resources", 2, 1, { tone: 6 }),
    ],
  }),
  fw("business-model-canvas", "strategy", "Business model canvas", "Nine blocks that describe how a business works.", {
    kind: "grid", cols: 5, cellW: 220, cellH: 120,
    cells: [
      cell("Key partners", "Who helps us", 0, 0, { rowSpan: 2, tone: 4 }), cell("Key activities", "What we must do", 1, 0, { tone: 0 }),
      cell("Key resources", "What we must have", 1, 1, { tone: 0 }), cell("Value proposition", "What we offer and why it matters", 2, 0, { rowSpan: 2, tone: 1 }),
      cell("Customer relationships", "How we keep them", 3, 0, { tone: 2 }), cell("Channels", "How we reach them", 3, 1, { tone: 2 }),
      cell("Customer segments", "Who we serve", 4, 0, { rowSpan: 2, tone: 3 }),
      cell("Cost structure", "Our biggest costs", 0, 2, { colSpan: 3, tone: 5 }), cell("Revenue streams", "How money comes in", 3, 2, { colSpan: 2, tone: 6 }),
    ],
  }),
  fw("lean-canvas", "strategy", "Lean canvas", "A one-page plan for a new product.", {
    kind: "grid", cols: 5, cellW: 220, cellH: 120,
    cells: [
      cell("Problem", "The top three problems", 0, 0, { rowSpan: 2, tone: 3 }), cell("Solution", "A feature for each problem", 1, 0, { tone: 0 }),
      cell("Key metrics", "The numbers that tell us it works", 1, 1, { tone: 0 }), cell("Unique value", "One clear promise", 2, 0, { rowSpan: 2, tone: 1 }),
      cell("Unfair advantage", "What others cannot copy", 3, 0, { tone: 4 }), cell("Channels", "How we reach customers", 3, 1, { tone: 4 }),
      cell("Customers", "Who has the problem", 4, 0, { rowSpan: 2, tone: 2 }),
      cell("Costs", "What it takes to run", 0, 2, { colSpan: 3, tone: 5 }), cell("Revenue", "How we earn", 3, 2, { colSpan: 2, tone: 6 }),
    ],
  }),
  fw("opportunity-canvas", "strategy", "Business opportunity canvas", "Check an opportunity from need to next step.", {
    kind: "grid", cols: 4, cellW: 230, cellH: 130,
    cells: [
      cell("The need", "What problem is worth solving", 0, 0, { tone: 3 }), cell("Who has it", "The people who feel it most", 1, 0, { tone: 2 }),
      cell("How big", "Rough size of the market or gain", 2, 0, { tone: 1 }), cell("Our idea", "How we would meet the need", 3, 0, { tone: 0 }),
      cell("Alternatives", "What people do today instead", 0, 1, { tone: 4 }), cell("Why now", "What has changed to make this possible", 1, 1, { tone: 6 }),
      cell("Risks", "What could make it fail", 2, 1, { tone: 5 }), cell("Next step", "The cheapest way to learn more", 3, 1, { tone: 7 }),
    ],
  }),
  fw("wardley-map", "strategy", "Wardley map", "Place parts of a service by how visible they are and how mature.", {
    kind: "axes", w: 800, h: 460, xStops: ["Genesis", "Custom built", "Product", "Commodity"], xLabel: "Evolution",
    yLabel: "Value chain", yEnds: ["Hidden from the user", "Visible to the user"],
    marks: [{ at: [0.62, 0.9], label: "User need" }, { at: [0.3, 0.5], label: "A component", below: true }],
  }),
  fw("strategy-cascade", "strategy", "Strategy choice cascade", "Five linked questions that turn a goal into a plan.", {
    kind: "steps", direction: "column", boxW: 560, gap: 30, boxH: 90,
    items: [
      { title: "Winning aspiration", hint: "What does winning look like for us?" },
      { title: "Where to play", hint: "Which customers, markets and offers?" },
      { title: "How to win", hint: "What makes us the better choice there?" },
      { title: "Capabilities", hint: "What must we be good at?" },
      { title: "Management systems", hint: "What measures and routines keep it on track?" },
    ],
  }),
  fw("growth-share", "strategy", "Growth-share matrix", "Sort products by market growth and market share.", quad(
    { x: "Market share (low to high)", y: "Market growth (low to high)" },
    [
      cell("Question marks", "Fast growth, small share: invest or drop?", 0, 0, { tone: 1 }), cell("Stars", "Fast growth, large share: keep investing", 1, 0, { tone: 2 }),
      cell("Dogs", "Slow growth, small share: consider exit", 0, 1, { tone: 7 }), cell("Cash cows", "Slow growth, large share: collect", 1, 1, { tone: 0 }),
    ],
  )),
  fw("ansoff", "strategy", "Ansoff matrix", "Four ways to grow, by product and by market.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 150, rowHeaderW: 130,
    colHeaders: ["Existing products", "New products"], rowHeaders: ["Existing markets", "New markets"],
    cells: [
      cell("Market penetration", "Sell more of the same to the same people", 0, 0, { tone: 2 }), cell("Product development", "Offer something new to current customers", 1, 0, { tone: 0 }),
      cell("Market development", "Take the same offer to new customers", 0, 1, { tone: 1 }), cell("Diversification", "A new offer for a new market", 1, 1, { tone: 3 }),
    ],
  }),
  fw("break-even", "strategy", "Break-even analysis", "Find the volume where revenue meets total cost.", {
    kind: "axes", w: 720, h: 440, xLabel: "Units sold", yLabel: "Money", yEnds: ["Zero", "High"],
    lines: [
      { from: [0, 0], to: [1, 0.9], label: "Revenue", color: "#2f9e44" },
      { from: [0, 0.3], to: [1, 0.65], label: "Total cost", color: "#e03131" },
      { from: [0, 0.3], to: [1, 0.3], label: "Fixed cost", color: "#868e96", dash: true },
    ],
    marks: [{ at: [0.545, 0.49], label: "Break-even point", below: true }],
  }),
  fw("five-forces", "strategy", "Five forces", "Judge how much pressure an industry puts on a business.", {
    kind: "radial", boxW: 230, radius: 300, centreW: 250, centre: { title: "Rivalry", hint: "How hard existing competitors fight" },
    items: [
      { title: "New entrants", hint: "How easy is it to enter?" }, { title: "Buyer power", hint: "How much can customers push?" },
      { title: "Substitutes", hint: "What else meets the same need?" }, { title: "Supplier power", hint: "How much can suppliers push?" },
    ],
  }),
  fw("value-proposition", "strategy", "Value proposition canvas", "Match what customers need to what you offer.", {
    kind: "grid", cols: 2, cellW: 300, cellH: 130, colHeaders: ["Customer", "Our offer"],
    cells: [
      cell("Jobs", "What they are trying to get done", 0, 0, { tone: 0 }), cell("Products and services", "What we provide", 1, 0, { tone: 1 }),
      cell("Pains", "What annoys or blocks them", 0, 1, { tone: 3 }), cell("Pain relievers", "How we remove the pains", 1, 1, { tone: 5 }),
      cell("Gains", "What delights them", 0, 2, { tone: 2 }), cell("Gain creators", "How we create the gains", 1, 2, { tone: 6 }),
    ],
  }),
  fw("hedgehog", "strategy", "Hedgehog concept", "Find the one thing at the meeting point of three questions.", {
    kind: "venn", overlap: "Our focus",
    circles: [
      { title: "What we care about", hint: "What drives us" }, { title: "What we do best", hint: "Where we could lead" },
      { title: "What pays", hint: "What keeps us going" },
    ],
  }),
]);

export function frameworksByGroup() {
  return GROUPS.map((g) => ({ ...g, items: FRAMEWORKS.filter((f) => f.group === g.id) }));
}
export const findFramework = (id) => FRAMEWORKS.find((f) => f.id === id) ?? null;

// ---- NEW-03: versions ----
// The manifest version of the built-in frameworks. Raise it whenever FRAMEWORKS changes; the fingerprint test catches a
// change made without it.
export const CATALOG_VERSION = "2026.12.1";

const fnv = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
};

// { version, count, ids, fingerprint } of the built-in catalog.
export function catalogManifest() {
  return { version: CATALOG_VERSION, count: FRAMEWORKS.length, ids: FRAMEWORKS.map((f) => f.id), fingerprint: fnv(JSON.stringify(FRAMEWORKS)) };
}

// A shape's look as a short hash: type, size, style, text and points relative to the shape's top-left corner.
// Ids, seeds, versions and timestamps are left out, so a re-import of the same shape matches.
const LOOK_KEYS = ["type", "width", "height", "angle", "strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "text", "fontSize", "fontFamily", "textAlign", "points"];
const round2 = (v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
export function shapeFingerprint(elements) {
  const live = (Array.isArray(elements) ? elements : []).filter((e) => e && !e.isDeleted);
  if (!live.length) return "";
  const minX = Math.min(...live.map((e) => Number(e.x) || 0));
  const minY = Math.min(...live.map((e) => Number(e.y) || 0));
  const rows = live.map((e) => {
    const row = [round2((Number(e.x) || 0) - minX), round2((Number(e.y) || 0) - minY)];
    for (const k of LOOK_KEYS) {
      const v = e[k];
      row.push(k === "points" && Array.isArray(v) ? v.map((p) => (Array.isArray(p) ? p.map(round2) : p)) : round2(v ?? null));
    }
    return JSON.stringify(row);
  }).sort();
  return fnv(rows.join("|"));
}

// What a library file would add or change against the shapes a synced library already has. Names match case-insensitively.
// installed / incoming: [{ name, elements }]. Returns { added, changed, same, missing } (names; same is a count).
export function diffLibraryShapes(installed, incoming) {
  const have = new Map();
  for (const s of Array.isArray(installed) ? installed : []) {
    const key = String(s?.name ?? "").trim().toLowerCase();
    if (key && !have.has(key)) have.set(key, s);
  }
  const added = [];
  const changed = [];
  const seen = new Set();
  let same = 0;
  for (const s of Array.isArray(incoming) ? incoming : []) {
    const name = String(s?.name ?? "").trim();
    const key = name.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const old = have.get(key);
    if (!old) added.push(name);
    else if (shapeFingerprint(old.elements) !== shapeFingerprint(s.elements)) changed.push(name);
    else same += 1;
  }
  const missing = [...have.entries()].filter(([k]) => !seen.has(k)).map(([, s]) => s.name);
  return { added, changed, same, missing };
}
