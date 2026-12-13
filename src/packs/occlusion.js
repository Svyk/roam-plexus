// Image occlusion study cards. Masks are plain rectangles drawn over a picture or diagram; "Make flashcards from
// masks" turns them into Roam blocks, one question picture and one answer picture per mask. The graph is written
// only inside "Make flashcards from masks…" and "Remove flashcards…", after the form is confirmed.
import { replaceById } from "../model/elements.js";
import { parseUploadResult } from "../model/file-tools.js";
import { commonBounds } from "../model/scene.js";
import {
  CARD_TEMPLATE, CONTAINER_STRING, MAX_CARDS, MODES, answerMasks, answerText, baseElements, buildPlan, cardArea, cardsOf, fillCardTemplate, maskSets,
  maskedSvg, questionMasks, readCardTemplate, readOptions, recordCards, removalPlan, tagMasks, templateHasAnswer, toggleMasks, planAdd,
} from "../model/occlusion-tools.js";
import { addDays, cleanCardLabel } from "../model/review-schedule.js";
import { formatRoamDate } from "../model/mm-task.js";
import { answerReviewCard, findDueReviewCards, resolveClickedReviewCard, stopReviewingCard, writeReviewCard } from "../host/review-store.js";
import { sharedWriteLimiter } from "../host/write-limiter.js";
import { svgToPngBlob } from "../view/export-render.js";
import { closeReviewPopover, openReviewPopover } from "../view/review-popover.js";

export const id = "occlusion";
export const group = "Study";
// The card template a plain card's question block starts from; settings may hold the user's own.
export const CARD_TEMPLATE_KEY = "occlusionCardTemplate";

const last = new Map();

// Words for a review card: the mask's own label, else the drawing's page title.
function cardLabel(env, elements, mask, drawingUid) {
  const own = elements.find((el) => el.type === "text" && el.containerId === mask.id && !el.isDeleted)?.text;
  if (own && String(own).trim()) return cleanCardLabel(own);
  let title = null;
  try { title = env.host?.blockInfo?.(drawingUid)?.pageTitle ?? null; } catch { title = null; }
  return cleanCardLabel(title, "Flashcard");
}

// Opens the review popover for the given cards. Rating rewrites BT_attrDue:: and Plexus review:: in place.
export function reviewCards(env, cards, { today = () => new Date(), onClose } = {}) {
  return openReviewPopover({
    doc: env.doc,
    cards,
    today,
    onRate: (card, rating) => answerReviewCard(env, card.uid, rating, { today: today() }),
    onStop: (card) => stopReviewingCard(env, card.uid),
    onDone: ({ reviewed, stopped }) => env.toast?.(`Reviewed ${reviewed} card${reviewed === 1 ? "" : "s"}${stopped ? `, stopped ${stopped}` : ""}`),
    onClose,
  });
}

const idsOf = (raw) => (Array.isArray(raw) ? raw : raw instanceof Set ? [...raw] : Object.keys(raw ?? {}));

export function commands(env, deps = {}) {
  const render = deps.render ?? ((svg) => svgToPngBlob(env.win, svg, 2));
  const makeFile = deps.makeFile ?? ((blob, name) => new (env.win?.File ?? globalThis.File)([blob], name, { type: "image/png" }));

  const addMask = () => {
    const ed = env.need();
    if (!ed) return;
    const selected = env.selected(ed.app, { groups: false, boundText: false });
    const masks = planAdd(selected, env.center(ed.app), ed.app?.state?.zoom?.value, { newId: env.newId });
    env.insert(ed, "Add mask", masks);
  };

  const maskFromSelection = () => {
    const ed = env.need();
    if (!ed) return;
    const picked = (env.needSelection(ed, { message: "Select a rectangle or ellipse first", groups: false, boundText: false }) ?? [])
      .filter((el) => (el.type === "rectangle" || el.type === "ellipse") && !el.locked);
    if (!picked.length) return env.toast("Select a rectangle or ellipse first");
    const ids = new Set(picked.map((el) => el.id));
    env.apply(ed, "Mask from selection", (current) => {
      const patches = tagMasks(current.filter((el) => ids.has(el.id)));
      const next = replaceById(current, patches);
      return [...next.filter((el) => !patches.has(el.id)), ...next.filter((el) => patches.has(el.id))];
    }, { select: [...ids] });
  };

  const toggle = () => {
    const ed = env.need();
    if (!ed) return;
    if (!toggleMasks(env.all(ed.app)).patches.size) return env.toast("No masks in this drawing");
    env.apply(ed, "Show or hide masks", (current) => replaceById(current, toggleMasks(current).patches));
  };

  const upload = async (blob, name) => {
    const send = env.api?.file?.upload;
    if (typeof send !== "function") throw new Error("[plexus] upload is not available");
    const parsed = parseUploadResult(await send.call(env.api.file, { file: makeFile(blob, name), toast: { hide: true } }));
    if (!parsed) throw new Error("[plexus] upload returned nothing");
    return parsed.url;
  };

  const findContainer = (parentUid) => env.host.pullBlock(parentUid)?.children?.find((c) => String(c.string).trim() === CONTAINER_STRING)?.uid ?? null;
  const blockExists = (uid) => { try { return !!env.host.pullBlock(uid); } catch { return false; } };

  const storedTemplate = () => {
    let raw;
    try { raw = env.settings?.()?.[CARD_TEMPLATE_KEY]; } catch { raw = undefined; }
    return typeof raw === "string" && !readCardTemplate(raw).error ? raw.trim() : "";
  };

  const makeCards = async () => {
    const ed = env.need();
    if (!ed) return;
    const elements = env.all(ed.app);
    const sets = maskSets(elements, idsOf(env.selectedIds(ed.app)));
    if (!sets.all.length) return env.toast("Add masks to the picture first");
    const has = { selected: sets.selected.length > 0, frame: !!sets.frame && sets.inside.length > 0, all: true };
    const sources = { selected: sets.selected, frame: sets.inside, all: sets.all };
    const first = has.selected ? "selected" : has.frame ? "frame" : "all";
    const count = (which) => Math.min(MAX_CARDS, sources[which].length);
    const mem = last.get("cards") ?? {};
    const n = count(first);
    const options = [];
    if (has.selected) options.push({ value: "selected", label: `Selected masks (${sources.selected.length})` });
    if (has.frame) options.push({ value: "frame", label: `Masks in the frame (${sources.frame.length})` });
    options.push({ value: "all", label: `All masks in the drawing (${sources.all.length})` });
    const got = await env.form({
      title: "Flashcards from masks",
      submitLabel: "Make cards",
      fields: [
        { key: "which", type: "select", label: "Masks", value: first, options },
        { key: "mode", type: "select", label: "Each card", value: mem.mode ?? "one", options: [{ value: "one", label: MODES.one }, { value: "all", label: MODES.all }] },
        { key: "where", type: "select", label: "Put the cards", value: mem.where ?? "drawing", options: [{ value: "drawing", label: "Under this drawing" }, { value: "page", label: "On a page" }] },
        { key: "page", type: "text", label: "Page title (for On a page)", value: mem.page ?? "", placeholder: "Flashcards" },
        {
          key: "review", type: "checkbox", label: "Review with Better Tasks", value: mem.review ?? false,
          hint: "Each card becomes a task due tomorrow; click its question picture to review it",
        },
        {
          key: "template", type: "text", label: "Card template", value: mem.template ?? storedTemplate(), placeholder: CARD_TEMPLATE,
          hint: "{{question}}, {{answer}}, {{label}}, {{tag}}. With {{answer}} the answer stays in the card block.",
        },
        {
          key: "tag", type: "text", label: "Card tag", value: mem.tag ?? "", placeholder: "#card",
          hint: `Examples: #card, #memo. This makes ${n} cards and uploads ${2 * n} pictures to this graph.`,
        },
      ],
    });
    if (!got) {
      if (!env.scripted()) return null;
      const plan = buildPlan(sources[first]);
      const area = cardArea(plan.masks, elements);
      env.toast(`Would make ${plan.count} cards`);
      return { count: plan.count, total: plan.total, capped: plan.capped, area };
    }
    const read = readOptions(got, { has });
    if (read.error) return env.toast(read.error);
    const o = read.options;
    const tpl = readCardTemplate(got.template);
    if (tpl.error) return env.toast(tpl.error);
    const template = tpl.template;
    last.set("cards", { mode: o.mode, where: o.where, page: o.page, tag: o.tag, review: o.review, template });
    const pool = sources[o.which];
    const fresh = pool.filter((m) => !cardsOf(m).some(blockExists));
    const skipped = pool.length - fresh.length;
    if (!fresh.length) {
      env.toast(`Made 0 cards, ${skipped} already had one`);
      return { made: 0, count: 0, capped: false };
    }
    const plan = buildPlan(fresh);
    const area = cardArea(plan.masks, elements);
    const base = baseElements(elements, area);
    const bounds = commonBounds(base);
    if (!area || !base.length || !bounds) return env.toast("Put the picture under the masks first");
    const scene = env.plexus?.()?.scene?.(ed.drawingUid);
    if (!scene?.exportSvg) return env.toast("Export is not available here", { kind: "error" });
    let svg = null;
    try { svg = await scene.exportSvg(base.map((el) => el.id), { padding: 0, background: "transparent", theme: "light" }); } catch (error) { console.warn("[plexus] occlusion export failed", error); }
    if (!svg) return env.toast("Could not export the picture", { kind: "error" });

    let parent;
    let container = null;
    let madeContainer = false;
    try {
      parent = o.where === "page" ? await env.host.ensurePage(o.page) : ed.drawingUid;
      container = findContainer(parent);
    } catch (error) {
      console.warn("[plexus] occlusion container failed", error);
      return env.toast("Could not write to the graph", { kind: "error" });
    }

    const limiter = sharedWriteLimiter(env.api ?? env);
    const dueTitle = o.review ? formatRoamDate(addDays(new Date(), 1)) : null;
    const stamp = Date.now().toString(36);
    const made = new Map();
    let failed = false;
    let closed = false;
    const stillOpen = () => {
      if (typeof env.editor !== "function") return true;
      return env.editor()?.app === ed.app;
    };
    const rollback = async () => {
      for (const uids of made.values()) {
        for (const uid of uids) { try { await env.host.deleteBlock(uid); } catch { /* already gone */ } }
      }
      made.clear();
      if (madeContainer && container) {
        try {
          if (!(env.host.pullBlock(container)?.children?.length)) await env.host.deleteBlock(container);
        } catch { /* already gone */ }
      }
    };
    for (let i = 0; i < plan.masks.length; i += 1) {
      const mask = plan.masks[i];
      let questionUid = null;
      try {
        const q = maskedSvg(svg, { base: bounds, area, draw: questionMasks(plan.masks, mask.id, o.mode) });
        const a = maskedSvg(svg, { base: bounds, area, draw: answerMasks(plan.masks, mask.id, o.mode) });
        if (!q || !a) throw new Error("[plexus] could not draw the card");
        const qBlob = await render(q);
        const aBlob = await render(a);
        if (!qBlob || !aBlob) throw new Error("[plexus] could not render the card");
        const qUrl = await upload(qBlob, `occlusion-${stamp}-${i + 1}-question.png`);
        const aUrl = await upload(aBlob, `occlusion-${stamp}-${i + 1}-answer.png`);
        if (!stillOpen()) { closed = true; break; }
        if (!container) {
          container = await limiter.run(() => env.host.createBlock({ parentUid: parent, order: "last", string: CONTAINER_STRING, open: false }));
          madeContainer = true;
        }
        if (o.review) {
          const label = cardLabel(env, elements, mask, ed.drawingUid);
          questionUid = await writeReviewCard(env, { parentUid: container, label, qUrl, aUrl, dueTitle, tag: o.tag }, { limiter });
        } else {
          const label = template.includes("{{label}}") ? cardLabel(env, elements, mask, ed.drawingUid) : "";
          const string = fillCardTemplate(template, { question: qUrl, answer: aUrl, label, tag: o.tag });
          questionUid = await limiter.run(() => env.host.createBlock({ parentUid: container, order: "last", string }));
          if (!templateHasAnswer(template)) await limiter.run(() => env.host.createBlock({ parentUid: questionUid, order: "last", string: answerText(aUrl) }));
        }
        made.set(mask.id, [questionUid]);
      } catch (error) {
        console.warn("[plexus] occlusion card failed", error);
        if (questionUid) { try { await env.host.deleteBlock(questionUid); } catch { /* already gone */ } }
        failed = true;
        break;
      }
    }
    let recorded = true;
    if (!closed && made.size) {
      recorded = env.apply(ed, "Record flashcards", (current) => replaceById(current, recordCards(current.filter((el) => !el.isDeleted), made)), { select: [...made.keys()] }) !== false;
    }
    if (closed || !recorded) {
      await rollback();
      env.toast("Could not save the cards on the drawing; nothing was added", { kind: "error" });
      return { made: 0, count: plan.count, capped: plan.capped };
    }
    if (!made.size && madeContainer) await rollback();
    if (failed) env.toast(`Made ${made.size} of ${plan.count} cards. A picture could not be uploaded.`, { kind: "error" });
    else {
      const more = skipped ? `, ${skipped} already had one` : "";
      env.toast(plan.capped ? `Made ${made.size} cards${more}. ${MAX_CARDS} is the most in one run.` : `Made ${made.size} cards${more}`);
    }
    return { made: made.size, count: plan.count, capped: plan.capped };
  };

  const removeCards = async () => {
    const ed = env.need();
    if (!ed) return;
    const plan = removalPlan(env.all(ed.app));
    if (!plan.uids.length) return env.toast("No flashcards were made from this drawing");
    const got = await env.form({
      title: "Remove flashcards",
      submitLabel: "Remove",
      fields: [{ key: "go", type: "checkbox", label: `Remove ${plan.uids.length} flashcard blocks made from this drawing's masks`, value: true }],
    });
    if (!got) return env.scripted() ? { count: plan.uids.length } : null;
    if (got.go === false || got.go === "false") return null;
    let removed = 0;
    for (const uid of plan.uids) {
      try {
        if (!env.host.pullBlock(uid)) continue;
        await env.host.deleteBlock(uid);
        removed += 1;
      } catch (error) { console.warn("[plexus] occlusion delete failed", error); }
    }
    env.apply(ed, "Remove flashcards", (current) => replaceById(current, removalPlan(current).patches));
    env.toast(`Removed ${removed} flashcards`);
    return { removed };
  };

  const reviewDue = async () => {
    const due = findDueReviewCards(env, { today: new Date() });
    if (!due.length) {
      env.toast("No flashcards are due today");
      return { due: 0 };
    }
    if (env.scripted?.()) return { due: due.length };
    reviewCards(env, due);
    return { due: due.length };
  };

  return [
    { id: "add-mask", label: "Add mask", keywords: ["occlusion", "cover", "hide", "flashcard", "study"], when: "any", hint: "Covers a spot, or the selected shapes, with a mask", run: addMask },
    { id: "mask-from-selection", label: "Mask from selection", keywords: ["occlusion", "cover", "rectangle", "ellipse", "study"], when: { min: 1, types: ["rectangle", "ellipse"] }, hint: "Turns the selected shapes into solid masks", run: maskFromSelection },
    { id: "toggle-masks", label: "Show or hide masks", keywords: ["occlusion", "reveal", "peek", "study"], when: "any", hint: "Fades every mask so you can check your answer", run: toggle },
    { id: "make-cards", label: "Make flashcards from masks…", keywords: ["occlusion", "cards", "anki", "memo", "study", "quiz"], when: "any", hint: "Writes a question and answer picture per mask to Roam", run: makeCards },
    { id: "review-due", label: "Review due flashcards…", keywords: ["occlusion", "cards", "review", "spaced", "repetition", "better tasks", "study"], when: "any", hint: "Walks today's due review cards one after another", run: reviewDue },
    { id: "remove-cards", label: "Remove flashcards…", keywords: ["occlusion", "cards", "delete", "study"], when: "any", hint: "Deletes only the card blocks made from this drawing", run: removeCards },
  ];
}

// Clicking a review card's question picture anywhere in Roam opens the review popover for that card.
export function setup(env) {
  const doc = env.doc;
  if (!doc?.addEventListener || !doc.body) return () => {};
  const onClick = (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const img = event.target;
    if (String(img?.tagName ?? "").toUpperCase() !== "IMG") return;
    if (img.closest?.(".plexus-portal, .excalidraw")) return;
    let card = null;
    try { card = resolveClickedReviewCard(env, img); } catch (error) { console.warn("[plexus] review card lookup failed", error); }
    if (!card) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    reviewCards(env, [card]);
  };
  doc.addEventListener("click", onClick, true);
  return () => {
    doc.removeEventListener("click", onClick, true);
    closeReviewPopover();
  };
}

// Drops this session's remembered form answers (tests, and a fresh start).
export function forgetAnswers() {
  last.clear();
}
