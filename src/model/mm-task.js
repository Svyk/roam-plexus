// Mind-map task dates and priority. The block string of a task node ends with a plain `[[Month Dth, YYYY]]` link and, when
// the user picks one, a `#[[priority/high]]`-style tag. Plexus does not know the user's task plugin, so nothing else is
// written. Pure: no DOM, no Roam calls.
import { taskParts } from "./mindmap.js";
import { parseNaturalDate } from "./dates.js";

export const PRIORITIES = Object.freeze(["high", "medium", "low"]);
export const PRIORITY_COLORS = Object.freeze({ high: "#e03131", medium: "#f08c00", low: "#1971c2" });
export const DATE_COLOR = "#495057";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th");

/** `December 12th, 2026`, the title Roam gives a daily page. Null for an invalid date. */
export function formatRoamDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const d = date.getDate();
  return `${MONTHS[date.getMonth()]} ${d}${ordinal(d)}, ${date.getFullYear()}`;
}

const TITLE_RE = /^([A-Z][a-z]+) (\d{1,2})(?:st|nd|rd|th), (\d{4})$/;

/** A daily page title back to a Date, or null. */
export function parseRoamDate(title) {
  const m = TITLE_RE.exec(String(title ?? ""));
  if (!m) return null;
  const mi = MONTHS.indexOf(m[1]);
  if (mi < 0) return null;
  const d = new Date(Number(m[3]), mi, Number(m[2]));
  return d.getMonth() === mi && d.getDate() === Number(m[2]) ? d : null;
}

const TAIL_RE = /\s+(\[\[([^\]]+)\]\]|#\[\[priority\/(high|medium|low)\]\])\s*$/;

/**
 * Splits the text after a task macro: {body, suffix, date, dateTitle, priority}. `suffix` is the trailing date link and
 * priority tag exactly as written (with their leading spaces); `body` is what stays. At most one of each, any order.
 */
export function splitTaskMeta(rest) {
  let body = String(rest ?? "");
  let date = null;
  let dateTitle = null;
  let priority = null;
  for (let i = 0; i < 2; i++) {
    const m = TAIL_RE.exec(body);
    if (!m) break;
    if (m[3]) {
      if (priority) break;
      priority = m[3];
    } else {
      const d = parseRoamDate(m[2]);
      if (!d || date) break;
      date = d;
      dateTitle = m[2];
    }
    body = body.slice(0, m.index);
  }
  return { body, suffix: String(rest ?? "").slice(body.length), date, dateTitle, priority };
}

/** Task state, date and priority of a node string. Null when the node is not a task. */
export function taskMeta(string) {
  const tp = taskParts(string);
  if (!tp.state) return null;
  const sp = splitTaskMeta(tp.rest);
  return { state: tp.state, prefix: tp.prefix, body: sp.body, suffix: sp.suffix, date: sp.date, dateTitle: sp.dateTitle, priority: sp.priority };
}

/**
 * The new block string. `date`: a Date sets it, null removes it, undefined keeps it. `priority`: a PRIORITIES entry sets
 * it, null removes it, undefined keeps it. Null when the node is not a task or the date is invalid.
 */
export function applyTaskMeta(string, { date, priority } = {}) {
  const meta = taskMeta(string);
  if (!meta) return null;
  let when = meta.dateTitle;
  if (date === null) when = null;
  else if (date !== undefined) {
    when = formatRoamDate(date);
    if (!when) return null;
  }
  let prio = meta.priority;
  if (priority === null) prio = null;
  else if (priority !== undefined) {
    if (!PRIORITIES.includes(priority)) return null;
    prio = priority;
  }
  return `${meta.prefix}${meta.body}${when ? ` [[${when}]]` : ""}${prio ? ` #[[priority/${prio}]]` : ""}`;
}

/** The string a task node shows on the canvas: the date and priority sit on a badge, not in the label. */
export function taskDisplayString(string) {
  const meta = taskMeta(string);
  return meta && meta.suffix ? meta.prefix + meta.body : string;
}

/** Badge of a task with a date or priority: {text, color} or null. The dot takes the priority colour. */
export function taskBadge(string) {
  const meta = taskMeta(string);
  if (!meta || (!meta.date && !meta.priority)) return null;
  const day = meta.date ? `${SHORT[meta.date.getMonth()]} ${meta.date.getDate()}` : "";
  const text = `${meta.priority ? "●" : ""}${meta.priority && day ? " " : ""}${day}`;
  return { text, color: meta.priority ? PRIORITY_COLORS[meta.priority] : DATE_COLOR, priority: meta.priority, day };
}

/** A date typed in the dialog: `2026-12-12`, `today`, `tomorrow`, `dec 12`, a weekday. Null when it is not a date. */
export function parseTaskDate(text, now = new Date()) {
  const s = String(text ?? "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return d.getMonth() === Number(iso[2]) - 1 && d.getDate() === Number(iso[3]) ? d : null;
  }
  return parseNaturalDate(s, now);
}
