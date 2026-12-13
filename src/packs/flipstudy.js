// Study the cards, and turn the backs into a live draft. "Study cards" steps through the fronts that have a back
// (src/view/flip-study.js). "Backs to outline" writes the Notes back and each card's back, as embeds, to the end of a
// page, so editing the article edits the card. Nothing here writes to the drawing.
import { motionOk } from "../host/theme.js";
import { sharedWriteLimiter } from "../host/write-limiter.js";
import { cleanTitle, notesBlockOf } from "../model/card-tools.js";
import { OPTIONS as DRAWING_OPTIONS } from "../model/drawing-options.js";
import { NO_CARDS, arrowOutlineChunks, arrowOutlinePlan, hasOutgoingFlow, outlineChunks, outlineEntries, studyDeck } from "../model/flip-study.js";
import { hasBackContent } from "../model/flip-card.js";
import { attrMatches, createAttrReader, filterByAttr } from "../model/back-attrs.js";
import { flipBackOf } from "../model/flip-draw.js";
import { createFlipStudy } from "../view/flip-study.js";

export const id = "flipstudy";
export const group = "Cards";

let lastPage = "";
let lastAttr = "";
let lastAttrValue = "";

async function openPage(env, pageUid) {
  const main = env.api?.ui?.mainWindow;
  if (typeof main?.openPage === "function") return main.openPage({ page: { uid: pageUid } });
  return env.host?.openBlock?.(pageUid);
}

// One study run per env: a WeakMap, because the env is frozen.
const studies = new WeakMap();
const studyOf = (env) => {
  let study = studies.get(env);
  if (!study) {
    study = createFlipStudy({
      doc: env.doc,
      editor: () => env.editor(),
      flip: () => env.flip?.() ?? null,
      toast: (message, opts) => env.toast(message, opts),
      motion: () => motionOk(env.doc, env.settings?.()?.animation),
      listen: (target, type, handler, options) => env.listen(target, type, handler, options),
      select: (ed, ids) => env.select(ed, ids),
    });
    studies.set(env, study);
  }
  return study;
};

const DRAWING_OWN_ATTRS = new Set(["name", ...Object.values(DRAWING_OPTIONS).map((o) => o.name.toLowerCase())]);

// What a card's back says about itself. A nested drawing keeps its attributes in its Notes block (Status:: Draft sits
// under Notes, two levels below the drawing), so those come first, then any on the drawing block other than Name:: and
// Plexus's own per-drawing options under roam/meta::. Same reading as the flip header (src/view/flip-layer.js).
export function cardAttrs(read, card, readBlock) {
  const back = card?.back;
  if (!back) return [];
  if (back.kind === "refs") return read({ title: back.title });
  if (back.kind !== "drawing") return read({ uid: back.uid });
  let kids = [];
  try { kids = readBlock?.(back.uid)?.children ?? []; } catch { kids = []; }
  const notes = notesBlockOf(kids);
  const fromNotes = notes?.uid ? read({ uid: notes.uid }) ?? [] : [];
  const key = (a) => String(a?.name ?? "").trim().toLowerCase();
  const seen = new Set(fromNotes.map(key));
  const fromDraw = (read({ uid: back.uid }) ?? []).filter((a) => !DRAWING_OWN_ATTRS.has(key(a)) && !seen.has(key(a)));
  return [...fromNotes, ...fromDraw];
}

export function setup(env) {
  if (typeof env.onEditorClose !== "function") return () => {};
  const offClose = env.onEditorClose(() => { studies.get(env)?.stop(); });
  return () => {
    try { offClose?.(); } catch { /* gone */ }
    studies.get(env)?.stop();
    studies.delete(env);
  };
}

function commandsFor(env) {
  const handle = () => studyOf(env);
  const readBlock = (uid) => env.host?.pullBlock?.(uid) ?? null;
  const reader = () => createAttrReader({ pull: (pattern, lookup) => env.api.data.pull(pattern, lookup), q: (query) => env.api.data.q(query) });
  // "Drawing back shows": what a nested drawing card's back is, the same as Flip uses.
  const mode = () => { try { return flipBackOf(env.settings?.()?.flipBack); } catch { return "notes"; } };
  // Cards whose back has the attribute (with the value, when one is given). No attribute: every card.
  const filtered = (cards, name, value) => {
    if (!String(name ?? "").trim()) return cards;
    const read = reader();
    return filterByAttr(cards, { name, value }, (card) => cardAttrs(read.read, card, readBlock));
  };
  const attrFields = (name = "", value = "") => [
    { key: "attr", label: "Only cards where", type: "text", value: name, hint: "An attribute name, for example Status. Empty: all cards" },
    { key: "attrValue", label: "is", type: "text", value, hint: "Empty: any value" },
  ];

  const runStudy = async ({ ask = false } = {}) => {
    const study = handle();
    if (study.active()) return study.stop();
    const ed = env.need();
    if (!ed) return;
    let deck = studyDeck(env.all(ed.app), readBlock, { mode: mode() });
    if (!deck.length) return env.toast(NO_CARDS);
    if (ask) {
      const values = await env.form({ title: "Study cards where", submitLabel: "Study", fields: attrFields(lastAttr, lastAttrValue) });
      if (!values) return;
      lastAttr = String(values.attr ?? "").trim();
      lastAttrValue = String(values.attrValue ?? "").trim();
      deck = filtered(deck, lastAttr, lastAttrValue);
      if (!deck.length) return env.toast("No cards match");
    }
    await study.start(deck);
  };

  const runOutline = async () => {
    const ed = env.need();
    if (!ed) return;
    const elements = env.all(ed.app);
    const kids = readBlock(ed.drawingUid)?.children ?? [];
    const notes = notesBlockOf(kids);
    const notesText = notes ? hasBackContent(readBlock(notes.uid), "children") : false;
    const selIds = (() => {
      try {
        const s = env.selectedIds?.(ed.app);
        if (Array.isArray(s)) return s;
        if (s instanceof Set) return [...s];
        const raw = ed.app?.state?.selectedElementIds ?? {};
        const fromState = Object.keys(raw).filter((k) => raw[k]);
        if (fromState.length) return fromState;
        const els = env.selected?.(ed.app);
        return Array.isArray(els) ? els.map((e) => e?.id).filter(Boolean) : [];
      } catch { return []; }
    })();
    const canArrows = hasOutgoingFlow(elements, selIds, readBlock);
    const backMode = mode();
    if (!canArrows && !outlineEntries(elements, readBlock, { onlyText: false, mode: backMode }).length && !notesText) return env.toast(NO_CARDS);
    const values = await env.form({
      title: "Backs to outline",
      submitLabel: "Write",
      fields: [
        { key: "page", label: "Page", type: "page", value: lastPage, hint: "Made if it does not exist" },
        ...(canArrows ? [{
          key: "order",
          label: "Order",
          type: "select",
          value: "arrows",
          options: [
            { value: "arrows", label: "Follow arrows from selection" },
            { value: "reading", label: "Reading order" },
          ],
          hint: "Forks nest into subsections; arrow labels become headings",
        }] : []),
        { key: "onlyText", label: "Only cards with text", type: "checkbox", value: true },
        { key: "includeVisual", label: "Include visual fronts", type: "checkbox", value: false, hint: "Embeds nested drawing fronts beside their notes" },
        ...attrFields(lastAttr, lastAttrValue),
      ],
    });
    if (!values) return;
    const title = cleanTitle(values.page);
    if (!title) return env.toast("Pick a page first", { kind: "error" });
    lastPage = title;
    lastAttr = String(values.attr ?? "").trim();
    lastAttrValue = String(values.attrValue ?? "").trim();
    const useArrows = canArrows && values.order === "arrows";
    const includeVisual = values.includeVisual === true;
    const noteKids = notesText ? (readBlock(notes.uid)?.children ?? []).map((k) => k?.uid).filter(Boolean) : [];
    let chunks;
    let count;
    if (useArrows) {
      const read = lastAttr ? reader() : null;
      const matches = read ? (card) => attrMatches(cardAttrs(read.read, card, readBlock), lastAttr, lastAttrValue) : null;
      const plan = arrowOutlinePlan(elements, selIds, readBlock, { onlyText: values.onlyText !== false, includeVisual, matches, mode: backMode });
      if (!plan.cards && !plan.entries.length) return env.toast(lastAttr ? "No cards match" : NO_CARDS);
      const split = noteKids.some((uid) => plan.backUids.has(uid));
      chunks = arrowOutlineChunks(plan, {
        notesUid: notesText && !split ? notes.uid : null,
        notesUids: split ? noteKids.filter((uid) => !plan.backUids.has(uid)) : null,
      });
      count = plan.cards;
    } else {
      const entries = filtered(outlineEntries(elements, readBlock, { onlyText: values.onlyText !== false, mode: backMode }), lastAttr, lastAttrValue);
      if (!entries.length && lastAttr) return env.toast("No cards match");
      // Notes children that are the back of a written card show under that card, not twice.
      const backs = new Set(entries.map((c) => c.back?.uid).filter(Boolean));
      const split = noteKids.some((uid) => backs.has(uid));
      chunks = outlineChunks({
        notesUid: notesText && !split ? notes.uid : null,
        notesUids: split ? noteKids.filter((uid) => !backs.has(uid)) : null,
        entries,
        readBlock,
        includeVisual,
        mode: backMode,
      });
      count = entries.length;
    }
    if (!chunks.length) return env.toast(NO_CARDS);
    let pageUid;
    try {
      pageUid = await env.host.ensurePage(title);
      const limiter = sharedWriteLimiter(env.api);
      for (const chunk of chunks) {
        await limiter.run(() => env.api.data.block.fromMarkdown({ location: { "parent-uid": pageUid, order: "last" }, "markdown-string": chunk.markdown }));
      }
    } catch (error) {
      console.warn("[plexus] backs to outline failed", error);
      return env.toast("Could not write to the graph", { kind: "error" });
    }
    env.toast(`Wrote ${count} ${count === 1 ? "card" : "cards"} to ${title}`, { action: { label: "Open", run: () => openPage(env, pageUid) } });
  };

  return { runStudy, runOutline };
}

export function commands(env) {
  const run = commandsFor(env);
  return [
    {
      id: "study-cards",
      label: "Study cards",
      keywords: ["review", "flashcards", "quiz", "cards", "backs"],
      when: "any",
      interactive: true,
      hint: "Steps through the cards, back hidden",
      run: () => run.runStudy(),
    },
    {
      id: "study-cards-where",
      label: "Study cards where…",
      keywords: ["review", "flashcards", "quiz", "cards", "backs", "attribute", "status", "filter"],
      when: "any",
      interactive: true,
      hint: "Studies the cards whose back has an attribute",
      run: () => run.runStudy({ ask: true }),
    },
    {
      id: "backs-to-outline",
      label: "Backs to outline…",
      keywords: ["article", "draft", "writing", "outline", "export"],
      when: "any",
      interactive: true,
      hint: "Writes the backs to a page as embeds",
      run: run.runOutline,
    },
  ];
}
