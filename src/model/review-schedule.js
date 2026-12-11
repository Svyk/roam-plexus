// Pure spaced-repetition scheduling, card markdown formatting, card block parsing, and in-place Better Tasks
// rewrite planning for occlusion flashcards. No DOM, no Roam API calls.
import { formatRoamDate, parseRoamDate } from "./mm-task.js";
import { cleanTag } from "./occlusion-tools.js";

export const MAX_INTERVAL_DAYS = 365;
export const RATINGS = Object.freeze(["again", "hard", "good", "easy"]);
export const RATING_LABELS = Object.freeze({ again: "Again", hard: "Hard", good: "Good", easy: "Easy" });
export const BT_DUE_ATTR = "BT_attrDue";
export const REVIEW_ATTR = "Plexus review";
export const TODO_MACRO = "{{[[TODO]]}}";
export const DONE_MACRO = "{{[[DONE]]}}";

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DUE_ATTR_RE = /^BT_attrDue::\s*(.*)$/;
const DUE_LINK_RE = /\[\[([^\]]+)\]\]/;
const REVIEW_ATTR_RE = /^Plexus review::\s*(.*)$/;
const IMG_MD_RE = /!\[[^\]]*\]\(([^)\s]+)\)/;
const TODO_START_RE = /^(\s*)\{\{\[\[TODO\]\]\}\}/;

export function startOfDay(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date, days) {
  const base = startOfDay(date);
  if (!base || !Number.isFinite(Number(days))) return null;
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + Math.round(Number(days)));
}

export function shortDateLabel(date, today = new Date()) {
  const d = startOfDay(date);
  if (!d) return "";
  const ref = startOfDay(today);
  const head = `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
  return ref && d.getFullYear() !== ref.getFullYear() ? `${head}, ${d.getFullYear()}` : head;
}

export function formatDueLine(date) {
  const title = typeof date === "string" ? date.trim() : formatRoamDate(date);
  return title ? `${BT_DUE_ATTR}:: [[${title}]]` : null;
}

export function formatReviewLine(intervalDays) {
  const n = Number(intervalDays);
  const days = Number.isFinite(n) && n > 0 ? Math.min(MAX_INTERVAL_DAYS, Math.round(n)) : 0;
  return `${REVIEW_ATTR}:: ${days}`;
}

export function isDueOn(dueDate, today = new Date()) {
  const d = startOfDay(dueDate);
  const t = startOfDay(today);
  if (!d || !t) return false;
  return d.getTime() <= t.getTime();
}

// Compute the next interval and due date for a rating button:
// - again: due tomorrow (1 day)
// - hard: interval * 1.2, at least 1 day
// - good: interval * 2.5, at least 3 days
// - easy: interval * 4, at least 7 days
// Capped at MAX_INTERVAL_DAYS (365). Returns null for an invalid rating or date.
export function scheduleReview(currentIntervalDays, rating, today = new Date()) {
  const base = startOfDay(today);
  if (!base || !RATINGS.includes(rating)) return null;
  const raw = Number(currentIntervalDays);
  const prev = Number.isFinite(raw) && raw > 0 ? raw : 0;
  let intervalDays;
  if (rating === "again") intervalDays = 1;
  else if (rating === "hard") intervalDays = Math.max(1, Math.round(prev * 1.2));
  else if (rating === "good") intervalDays = Math.max(3, Math.round(prev * 2.5));
  else intervalDays = Math.max(7, Math.round(prev * 4));
  intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
  const date = addDays(base, intervalDays);
  const dueTitle = formatRoamDate(date);
  return {
    rating,
    label: RATING_LABELS[rating],
    intervalDays,
    date,
    dueTitle,
    shortDate: shortDateLabel(date, base),
    dueLine: formatDueLine(dueTitle),
    reviewLine: formatReviewLine(intervalDays),
  };
}

export function reviewOptions(currentIntervalDays, today = new Date()) {
  return RATINGS.map((r) => scheduleReview(currentIntervalDays, r, today)).filter(Boolean);
}

// ---- card text and markdown ----------------------------------------------------------------------------------------

export function cleanCardLabel(text, fallback = "Flashcard") {
  const cleaned = String(text ?? "").replace(/::/g, " ").replace(/\s+/g, " ").trim().slice(0, 120).trim();
  return cleaned || fallback;
}

export function reviewCardTitle(label, tag = "") {
  const t = cleanTag(tag);
  return `${TODO_MACRO} Review: ${cleanCardLabel(label)}${t ? ` ${t}` : ""}`;
}

export function reviewCardChildrenMarkdown({ qUrl, aUrl, dueTitle, intervalDays = 0 }) {
  return [
    `- ${formatDueLine(dueTitle)}`,
    `- ${formatReviewLine(intervalDays)}`,
    `- ![](${qUrl})`,
    `    - ![](${aUrl})`,
  ].join("\n");
}

export function reviewCardMarkdown({ label, qUrl, aUrl, dueTitle, intervalDays = 0, tag = "" }) {
  return [
    `- ${reviewCardTitle(label, tag)}`,
    `    - ${formatDueLine(dueTitle)}`,
    `    - ${formatReviewLine(intervalDays)}`,
    `    - ![](${qUrl})`,
    `        - ![](${aUrl})`,
  ].join("\n");
}

// ---- parsing and in-place Better Tasks rewrites --------------------------------------------------------------------

export function extractImageUrl(string) {
  const m = IMG_MD_RE.exec(String(string ?? ""));
  return m ? m[1] : null;
}

export function parseDueChild(string) {
  const m = DUE_ATTR_RE.exec(String(string ?? "").trim());
  if (!m) return null;
  const link = DUE_LINK_RE.exec(m[1]);
  const dueTitle = link ? link[1].trim() : null;
  const dueDate = dueTitle ? parseRoamDate(dueTitle) : null;
  return { dueTitle, dueDate };
}

export function parseReviewChild(string) {
  const m = REVIEW_ATTR_RE.exec(String(string ?? "").trim());
  if (!m) return null;
  const n = Number(m[1].trim());
  return { intervalDays: Number.isFinite(n) && n > 0 ? Math.min(MAX_INTERVAL_DAYS, Math.round(n)) : 0 };
}

export function isTodoString(string) {
  return TODO_START_RE.test(String(string ?? ""));
}

// Parses a Roam block tree into a review card descriptor, or null when it is not an active review card.
// Supports both the nested layout (card -> question -> answer) and sibling layout (card -> question, answer).
export function parseReviewCard(cardBlock, pullBlock = null) {
  if (!cardBlock?.uid || !isTodoString(cardBlock.string)) return null;
  const children = Array.isArray(cardBlock.children) ? cardBlock.children : [];
  let dueChild = null;
  let reviewChild = null;
  const imageChildren = [];
  for (const child of children) {
    const str = String(child?.string ?? "");
    const due = !dueChild ? parseDueChild(str) : null;
    if (due) { dueChild = { uid: child.uid, ...due }; continue; }
    const rev = !reviewChild ? parseReviewChild(str) : null;
    if (rev) { reviewChild = { uid: child.uid, ...rev }; continue; }
    const url = extractImageUrl(str);
    if (url) imageChildren.push({ uid: child.uid, url, children: child.children });
  }
  if (!reviewChild || !imageChildren.length) return null;
  const q = imageChildren[0];
  let answerUid = null;
  let answerUrl = null;
  const qKids = Array.isArray(q.children) ? q.children : (typeof pullBlock === "function" ? pullBlock(q.uid)?.children ?? [] : []);
  for (const c of qKids) {
    const u = extractImageUrl(c?.string);
    if (u) { answerUid = c.uid; answerUrl = u; break; }
  }
  if (!answerUrl && imageChildren.length >= 2) {
    answerUid = imageChildren[1].uid;
    answerUrl = imageChildren[1].url;
  }
  if (!answerUrl) return null;
  const title = String(cardBlock.string).replace(TODO_START_RE, "").trim() || "Review card";
  return {
    uid: cardBlock.uid,
    title,
    string: cardBlock.string,
    dueUid: dueChild?.uid ?? null,
    dueTitle: dueChild?.dueTitle ?? null,
    dueDate: dueChild?.dueDate ?? null,
    reviewUid: reviewChild.uid,
    intervalDays: reviewChild.intervalDays,
    questionUid: q.uid,
    questionUrl: q.url,
    answerUid,
    answerUrl,
  };
}

// Plans the in-place Roam mutations for answering a review card.
// Keeps cardBlock.uid, keeps cardBlock.string as {{[[TODO]]}}, and never touches any other child.
export function planReviewWrite(cardBlock, rating, today = new Date()) {
  if (!cardBlock?.uid) return null;
  const children = Array.isArray(cardBlock.children) ? cardBlock.children : [];
  let dueUid = null;
  let reviewUid = null;
  let intervalDays = 0;
  for (const child of children) {
    const str = String(child?.string ?? "");
    if (!dueUid && parseDueChild(str)) { dueUid = child.uid; continue; }
    const rev = !reviewUid ? parseReviewChild(str) : null;
    if (rev) { reviewUid = child.uid; intervalDays = rev.intervalDays; }
  }
  const next = scheduleReview(intervalDays, rating, today);
  if (!next) return null;
  const ops = [];
  if (dueUid) ops.push({ action: "update", uid: dueUid, string: next.dueLine });
  else ops.push({ action: "create", parentUid: cardBlock.uid, order: 0, string: next.dueLine });
  if (reviewUid) ops.push({ action: "update", uid: reviewUid, string: next.reviewLine });
  else ops.push({ action: "create", parentUid: cardBlock.uid, order: 1, string: next.reviewLine });
  return { next, ops };
}

// Plans marking a review card DONE ("Stop reviewing"). Keeps uid and all children untouched.
export function planStopReview(cardBlock) {
  if (!cardBlock?.uid || !isTodoString(cardBlock.string)) return null;
  const string = String(cardBlock.string).replace(TODO_START_RE, `$1${DONE_MACRO}`);
  return { action: "update", uid: cardBlock.uid, string };
}
