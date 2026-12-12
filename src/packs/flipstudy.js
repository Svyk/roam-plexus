// Study the cards, and turn the backs into a live draft. "Study cards" steps through the fronts that have a back
// (src/view/flip-study.js). "Backs to outline" writes the Notes back and each card's back, as embeds, to the end of a
// page, so editing the article edits the card. Nothing here writes to the drawing.
import { motionOk } from "../host/theme.js";
import { sharedWriteLimiter } from "../host/write-limiter.js";
import { cleanTitle, notesBlockOf } from "../model/card-tools.js";
import { NO_CARDS, outlineChunks, outlineEntries, studyDeck } from "../model/flip-study.js";
import { hasBackContent } from "../model/flip-card.js";
import { createAttrReader, filterByAttr } from "../model/back-attrs.js";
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
  // Cards whose back has the attribute (with the value, when one is given). No attribute: every card.
  const filtered = (cards, name, value) => {
    if (!String(name ?? "").trim()) return cards;
    const read = reader();
    return filterByAttr(cards, { name, value }, (card) => read.read(card.back?.kind === "refs" ? { title: card.back.title } : { uid: card.back?.uid }));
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
    let deck = studyDeck(env.all(ed.app), readBlock);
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
    if (!outlineEntries(elements, readBlock, { onlyText: false }).length && !notesText) return env.toast(NO_CARDS);
    const values = await env.form({
      title: "Backs to outline",
      submitLabel: "Write",
      fields: [
        { key: "page", label: "Page", type: "page", value: lastPage, hint: "Made if it does not exist" },
        { key: "onlyText", label: "Only cards with text", type: "checkbox", value: true },
        ...attrFields(lastAttr, lastAttrValue),
      ],
    });
    if (!values) return;
    const title = cleanTitle(values.page);
    if (!title) return env.toast("Pick a page first", { kind: "error" });
    lastPage = title;
    lastAttr = String(values.attr ?? "").trim();
    lastAttrValue = String(values.attrValue ?? "").trim();
    const entries = filtered(outlineEntries(elements, readBlock, { onlyText: values.onlyText !== false }), lastAttr, lastAttrValue);
    if (!entries.length && lastAttr) return env.toast("No cards match");
    // Notes children that are the back of a written card show under that card, not twice.
    const backs = new Set(entries.map((c) => c.back?.uid).filter(Boolean));
    const noteKids = notesText ? (readBlock(notes.uid)?.children ?? []).map((k) => k?.uid).filter(Boolean) : [];
    const split = noteKids.some((uid) => backs.has(uid));
    const chunks = outlineChunks({ notesUid: notesText && !split ? notes.uid : null, notesUids: split ? noteKids.filter((uid) => !backs.has(uid)) : null, entries });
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
    env.toast(`Wrote ${entries.length} ${entries.length === 1 ? "card" : "cards"} to ${title}`, { action: { label: "Open", run: () => openPage(env, pageUid) } });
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
