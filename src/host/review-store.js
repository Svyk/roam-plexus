// Roam graph reads and rate-limited writes for Better Tasks spaced-repetition flashcards.
// Never writes onto a daily page; schedules every review in place by rewriting BT_attrDue:: and Plexus review::.
import {
  REVIEW_ATTR, TODO_MACRO, formatDueLine, formatReviewLine, isDueOn, parseReviewCard, planReviewWrite, planStopReview,
  reviewCardChildrenMarkdown, reviewCardTitle,
} from "../model/review-schedule.js";
import { sharedWriteLimiter } from "./write-limiter.js";

export const REVIEW_CARDS_QUERY = `[:find ?u :where [?attr :node/title "${REVIEW_ATTR}"] [?rc :block/refs ?attr] [?b :block/children ?rc] [?b :block/uid ?u] [?b :block/string ?s] [(clojure.string/starts-with? ?s "${TODO_MACRO}")]]`;

const limiterFor = (env, limiter) => limiter ?? sharedWriteLimiter(env?.api ?? env);

// Executes planned in-place review ops sequentially through the shared write limiter.
export async function applyReviewOps(env, ops, { limiter } = {}) {
  const lim = limiterFor(env, limiter);
  for (const op of Array.isArray(ops) ? ops : []) {
    if (op.action === "update") {
      const update = env?.api?.data?.block?.update;
      if (typeof update !== "function") throw new Error("[plexus] block update is not available");
      await lim.run(() => update.call(env.api.data.block, { block: { uid: op.uid, string: op.string } }));
    } else if (op.action === "create") {
      await lim.run(() => env.host.createBlock({ parentUid: op.parentUid, order: op.order ?? "last", string: op.string }));
    }
  }
}

// Writes one review card under `parentUid` (the Flashcards container). Uses fromMarkdown for the card's children
// when available, falling back to createBlock, all through the shared write limiter.
export async function writeReviewCard(env, { parentUid, label, qUrl, aUrl, dueTitle, tag = "", intervalDays = 0 }, { limiter } = {}) {
  const lim = limiterFor(env, limiter);
  const title = reviewCardTitle(label, tag);
  const cardUid = await lim.run(() => env.host.createBlock({ parentUid, order: "last", string: title }));
  try {
    const fromMd = env?.api?.data?.block?.fromMarkdown;
    if (typeof fromMd === "function") {
      const markdown = reviewCardChildrenMarkdown({ qUrl, aUrl, dueTitle, intervalDays });
      await lim.run(() => fromMd.call(env.api.data.block, {
        location: { "parent-uid": cardUid, order: 0 },
        "markdown-string": markdown,
      }));
      const qChild = env.host?.pullBlock?.(cardUid)?.children?.find((c) => String(c.string ?? "").includes(qUrl));
      const update = env?.api?.data?.block?.update;
      if (qChild?.uid && typeof update === "function") {
        try { await lim.run(() => update.call(env.api.data.block, { block: { uid: qChild.uid, open: false } })); } catch { /* best effort */ }
      }
    } else {
      await lim.run(() => env.host.createBlock({ parentUid: cardUid, order: "last", string: formatDueLine(dueTitle) }));
      await lim.run(() => env.host.createBlock({ parentUid: cardUid, order: "last", string: formatReviewLine(intervalDays) }));
      const qUid = await lim.run(() => env.host.createBlock({ parentUid: cardUid, order: "last", string: `![](${qUrl})`, open: false }));
      await lim.run(() => env.host.createBlock({ parentUid: qUid, order: "last", string: `![](${aUrl})` }));
    }
    return cardUid;
  } catch (error) {
    try { await lim.run(() => env.host.deleteBlock(cardUid)); } catch { /* already gone */ }
    throw error;
  }
}

// Re-pulls the card block, plans the in-place BT_attrDue:: and Plexus review:: updates, and writes them.
// The TODO macro stays TODO.
export async function answerReviewCard(env, cardUid, rating, { today = new Date(), limiter } = {}) {
  const block = env.host?.pullBlock?.(cardUid);
  if (!block) throw new Error("[plexus] flashcard block not found");
  const plan = planReviewWrite(block, rating, today);
  if (!plan) throw new Error("[plexus] could not schedule review");
  await applyReviewOps(env, plan.ops, { limiter });
  return plan.next;
}

// Marks the card DONE in place ("Stop reviewing"), keeping its uid and all children.
export async function stopReviewingCard(env, cardUid, { limiter } = {}) {
  const block = env.host?.pullBlock?.(cardUid);
  if (!block) throw new Error("[plexus] flashcard block not found");
  const op = planStopReview(block);
  if (!op) return false;
  await applyReviewOps(env, [op], { limiter });
  return true;
}

// Finds all review cards due on or before `today`, oldest due date first.
export function findDueReviewCards(env, { today = new Date() } = {}) {
  const q = env?.api?.data?.q;
  const pull = env?.host?.pullBlock;
  if (typeof q !== "function" || typeof pull !== "function") return [];
  let rows = [];
  try { rows = q.call(env.api.data, REVIEW_CARDS_QUERY) || []; } catch { rows = []; }
  const seen = new Set();
  const due = [];
  for (const row of rows) {
    const uid = Array.isArray(row) ? row[0] : row;
    if (typeof uid !== "string" || !uid || seen.has(uid)) continue;
    seen.add(uid);
    const block = pull(uid);
    const card = parseReviewCard(block, pull);
    if (card && isDueOn(card.dueDate, today)) due.push(card);
  }
  due.sort((a, b) => (a.dueDate?.getTime?.() ?? 0) - (b.dueDate?.getTime?.() ?? 0) || a.uid.localeCompare(b.uid));
  return due;
}

const imgSrcOf = (img) => String(img?.getAttribute?.("src") ?? img?.src ?? "").trim();

// Resolves a clicked <img> anywhere in Roam to its review card if it is that card's question picture.
export function resolveClickedReviewCard(env, imgEl) {
  if (!imgEl || !env?.host?.pullBlock) return null;
  const pull = (uid) => env.host.pullBlock(uid);
  const src = imgSrcOf(imgEl);
  let uid = null;
  try { uid = env.host.blockUidFromNode?.(imgEl) ?? null; } catch { uid = null; }
  if (!uid) uid = imgEl.closest?.("[data-uid]")?.getAttribute?.("data-uid") ?? null;
  if (!uid) return null;

  const direct = parseReviewCard(pull(uid), pull);
  if (direct && (!src || direct.questionUrl === src)) return direct;

  let parentUid = null;
  try { parentUid = env.host.parentOf?.(uid)?.uid ?? null; } catch { parentUid = null; }
  if (!parentUid) return null;
  const parentCard = parseReviewCard(pull(parentUid), pull);
  if (!parentCard) return null;
  if (parentCard.questionUid === uid || (src && parentCard.questionUrl === src)) return parentCard;
  return null;
}
