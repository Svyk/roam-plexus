// Pure model for comment pin metadata (owner, due date, done state), overlay chip state, and Roam attribute write plans.
// Follows Roam's attribute data model (Owner:: [[Name]], Due:: [[December 14th, 2026]], or a bare attribute block whose
// value child is a single page ref), with inline @[[Name]] and daily-page ref fallbacks. Pure: no DOM, no Roam API.

import { harcAttrs, loneRef, outlineAttrs, parseAttr, pickAttr } from "./back-attrs.js";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_INDEX = new Map(MONTHS.map((m, i) => [m.toLowerCase(), i + 1]));
const SHORT_MONTH_INDEX = new Map(SHORT_MONTHS.map((m, i) => [m.toLowerCase(), i + 1]));

const DAILY_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})$/i;
const SHORT_DATE_RE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?$/i;
const ISO_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

const CLASS_TAG = /#\.[^\s[\]]+|#\[\[\.[^\]]*\]\]/g;
const AT_OWNER_RE = /@\s*\[\[([^\]]+)\]\]/;
const AT_OWNER_GLOBAL_RE = /@\s*\[\[[^\]]+\]\]/g;
const PAGE_REF_GLOBAL_RE = /\[\[([^\]]+)\]\]/g;
const DONE_MACRO_RE = /\{\{(?:\[\[)?DONE(?:\]\])?\}\}/i;
const DONE_CHECKBOX_RE = /^\s*(?:\[[xX]\]|☑)(?:\s|$)/;
const DONE_TAG_RE = /(?:^|[\s(])(?:#\[\[(?:done|resolved)\]\]|\[\[(?:done|resolved)\]\]|#(done|resolved)(?=$|[\s.,;:!?)]))/i;
const DONE_STATUS_VALUES = new Set(["done", "resolved", "closed", "complete", "completed"]);
const DONE_BOOL_VALUES = new Set(["true", "yes", "done", "1"]);

const pad2 = (n) => String(n).padStart(2, "0");

const stripClass = (text) => String(text ?? "").replace(CLASS_TAG, " ").replace(/\s+/g, " ").trim();

function ordinal(day) {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  const mod10 = day % 10;
  if (mod10 === 1) return `${day}st`;
  if (mod10 === 2) return `${day}nd`;
  if (mod10 === 3) return `${day}rd`;
  return `${day}th`;
}

function validYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function makeDue(year, month, day) {
  if (!validYmd(year, month, day)) return null;
  const iso = `${year}-${pad2(month)}-${pad2(day)}`;
  const title = `${MONTHS[month - 1]} ${ordinal(day)}, ${year}`;
  return { year, month, day, iso, title };
}

// Parses a Roam daily-page title like "December 14th, 2026" -> { year, month, day, iso, title } or null.
export function parseDailyTitle(title) {
  const text = String(title ?? "").trim();
  const m = DAILY_RE.exec(text);
  if (!m) return null;
  const month = MONTH_INDEX.get(m[1].toLowerCase());
  const day = Number(m[2]);
  const year = Number(m[3]);
  return makeDue(year, month, day);
}

// Formats a Date, ISO string ("2026-12-14"), or { year, month, day } as a Roam daily-page title ("December 14th, 2026").
export function formatDailyTitle(input) {
  if (!input) return "";
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return "";
    return makeDue(input.getFullYear(), input.getMonth() + 1, input.getDate())?.title ?? "";
  }
  if (typeof input === "string") {
    const parsed = parseDateInput(input);
    return parsed.due?.title ?? "";
  }
  if (typeof input === "object" && input.year && input.month && input.day) {
    return makeDue(Number(input.year), Number(input.month), Number(input.day))?.title ?? "";
  }
  return "";
}

// Formats a due object or ISO string as short month + day ("Dec 14").
export function formatShortDue(due) {
  if (!due) return "";
  const d = typeof due === "string" ? parseDateInput(due).due : due;
  if (!d || !validYmd(Number(d.year), Number(d.month), Number(d.day))) return "";
  return `${SHORT_MONTHS[Number(d.month) - 1]} ${Number(d.day)}`;
}

// Parses user date input (ISO YYYY-MM-DD, Roam daily title, "Dec 14, 2026", "Dec 14", "12/14/2026").
// Blank input returns { empty: true, due: null, error: null }.
export function parseDateInput(raw, now = new Date()) {
  let s = String(raw ?? "").trim();
  if (!s) return { empty: true, due: null, error: null };
  const ref = loneRef(s);
  if (ref?.kind === "page") s = ref.title.trim();

  const daily = parseDailyTitle(s);
  if (daily) return { empty: false, due: daily, error: null };

  let m = ISO_RE.exec(s);
  if (m) {
    const due = makeDue(Number(m[1]), Number(m[2]), Number(m[3]));
    return due ? { empty: false, due, error: null } : { empty: false, due: null, error: "Enter a valid date" };
  }

  m = SHORT_DATE_RE.exec(s);
  if (m) {
    const month = SHORT_MONTH_INDEX.get(m[1].slice(0, 3).toLowerCase());
    const day = Number(m[2]);
    const refDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    const year = m[3] ? Number(m[3]) : refDate.getFullYear();
    const due = makeDue(year, month, day);
    return due ? { empty: false, due, error: null } : { empty: false, due: null, error: "Enter a valid date" };
  }

  m = US_DATE_RE.exec(s);
  if (m) {
    const due = makeDue(Number(m[3]), Number(m[1]), Number(m[2]));
    return due ? { empty: false, due, error: null } : { empty: false, due: null, error: "Enter a valid date" };
  }

  return { empty: false, due: null, error: "Enter a valid date" };
}

// Normalises owner input from the form or an attribute tail into a plain Roam page title.
export function cleanOwnerInput(raw) {
  let s = String(raw ?? "").trim();
  if (!s) return "";
  if (s.startsWith("@")) s = s.slice(1).trim();
  const ref = loneRef(s);
  if (ref?.kind === "page") return ref.title.trim();
  return s.replace(/^\[\[|\]\]$/g, "").trim();
}

// Initials for an owner page title: "Jane Doe" -> "JD", "People/Jane Doe" -> "JD", "Alice" -> "A".
export function ownerInitials(name) {
  const raw = cleanOwnerInput(name);
  if (!raw) return "";
  const tail = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1).trim() || raw : raw;
  const words = tail.split(/[\s._-]+/).filter(Boolean);
  if (!words.length) return "";
  const firstChar = (w) => [...w][0] ?? "";
  if (words.length === 1) return firstChar(words[0]).toUpperCase();
  return (firstChar(words[0]) + firstChar(words[words.length - 1])).toUpperCase();
}

function localTodayIso(now) {
  const d = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function inlineLineAttrs(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const parsed = parseAttr(line.trim());
    if (!parsed) continue;
    const tail = stripClass(parsed.tail);
    if (!tail) continue;
    const ref = loneRef(tail);
    out.push({ name: parsed.name, values: [ref?.kind === "page" ? { text: ref.title, title: ref.title } : { text: tail }] });
  }
  return out;
}

function firstInlineOwner(text) {
  const m = AT_OWNER_RE.exec(String(text ?? ""));
  return m ? m[1].trim() || null : null;
}

function firstInlineDue(text) {
  const s = String(text ?? "");
  const re = new RegExp(PAGE_REF_GLOBAL_RE.source, "g");
  let m;
  while ((m = re.exec(s))) {
    // Skip @[[...]] mentions so a person ref is never mistaken for a due date.
    const before = s.slice(0, m.index).trimEnd();
    if (before.endsWith("@")) continue;
    const due = parseDailyTitle(m[1]);
    if (due) return due;
  }
  return null;
}

function attrFirstValue(attrs, name) {
  const hit = pickAttr(attrs, name);
  const first = hit?.values?.[0];
  if (!first) return "";
  return String(first.title ?? first.text ?? "").trim();
}

function isDoneBlock(text, attrs) {
  const s = String(text ?? "");
  if (DONE_MACRO_RE.test(s) || DONE_CHECKBOX_RE.test(s) || DONE_TAG_RE.test(s)) return true;
  const status = attrFirstValue(attrs, "Status").toLowerCase();
  if (status && DONE_STATUS_VALUES.has(status)) return true;
  const doneAttr = attrFirstValue(attrs, "Done").toLowerCase();
  if (doneAttr && DONE_BOOL_VALUES.has(doneAttr)) return true;
  if (attrFirstValue(attrs, "BT_attrCompleted")) return true;
  return false;
}

// Parses owner, due date, done state, and overdue flag from a comment block (or plain string).
export function parsePinMeta(block, { now = new Date(), proxies = null } = {}) {
  const isObj = block && typeof block === "object";
  const text = isObj ? String(block.string ?? "") : String(block ?? "");
  const fromHarcs = isObj && Array.isArray(block.harcs) && block.harcs.length ? harcAttrs(block.harcs) : [];
  const blockAttrs = fromHarcs.length ? fromHarcs : (isObj ? outlineAttrs(block, { proxies }) : []);
  const lineAttrs = inlineLineAttrs(text);
  const combinedAttrs = [...blockAttrs, ...lineAttrs];

  let owner = cleanOwnerInput(attrFirstValue(combinedAttrs, "Owner")) || null;
  if (!owner) owner = firstInlineOwner(text);

  let due = null;
  const dueAttrRaw = attrFirstValue(combinedAttrs, "Due") || attrFirstValue(combinedAttrs, "BT_attrDue");
  if (dueAttrRaw) due = parseDateInput(dueAttrRaw, now).due;
  if (!due) due = firstInlineDue(text);

  const done = isDoneBlock(text, combinedAttrs);
  const today = localTodayIso(now);
  const overdue = Boolean(due && !done && due.iso < today);

  return {
    owner,
    ownerInitials: owner ? ownerInitials(owner) : "",
    due,
    dueShort: due ? formatShortDue(due) : "",
    done,
    overdue,
  };
}

// Computes the rendered chip state and hover tooltip from parsePinMeta() output. Null when there is nothing to show.
export function pinChipState(meta) {
  if (!meta || (!meta.owner && !meta.due)) return null;
  const status = meta.done ? "done" : (meta.overdue ? "overdue" : "open");
  const ownerChip = meta.owner
    ? { text: meta.ownerInitials || ownerInitials(meta.owner), state: meta.done ? "done" : "open" }
    : null;
  const dueChip = meta.due
    ? { text: meta.dueShort || formatShortDue(meta.due), state: status }
    : null;
  const parts = [];
  if (meta.owner) parts.push(meta.owner);
  if (meta.due) parts.push(meta.owner ? meta.due.title : `Due ${meta.due.title}`);
  const suffix = meta.done ? " (done)" : (meta.overdue ? " (overdue)" : "");
  return {
    ownerChip,
    dueChip,
    status,
    tooltip: `${parts.join(" · ")}${suffix}`,
  };
}

const byOrder = (a, b) => (a?.order ?? 0) - (b?.order ?? 0);

function findAttrChild(block, attrName) {
  const want = attrName.toLowerCase();
  const children = Array.isArray(block?.children) ? [...block.children].sort(byOrder) : [];
  for (const child of children) {
    const parsed = parseAttr(child?.string);
    if (parsed && parsed.name.toLowerCase() === want) return { child, parsed };
  }
  return null;
}

function stripInlineOwner(text) {
  return String(text ?? "")
    .replace(AT_OWNER_GLOBAL_RE, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function stripInlineDue(text) {
  const s = String(text ?? "");
  let out = "";
  let last = 0;
  const re = new RegExp(PAGE_REF_GLOBAL_RE.source, "g");
  let m;
  while ((m = re.exec(s))) {
    const before = s.slice(0, m.index).trimEnd();
    if (!before.endsWith("@") && parseDailyTitle(m[1])) {
      out += s.slice(last, m.index);
      last = m.index + m[0].length;
    }
  }
  out += s.slice(last);
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

// Plans the minimal Roam block operations to write owner and due onto a comment block following Roam's attribute model.
// - Inline attribute child (`Owner:: [[Name]]`) is updated in place to keep its uid stable.
// - Bare attribute child (`Owner::` with value child `[[Name]]`) updates its single page-ref value child in place.
// - Missing attribute creates `Owner:: [[Name]]` / `Due:: [[December 14th, 2026]]` as a child block.
// - Blank value clears the attribute child (or strips an inline-only @[[Name]] / daily ref from the comment block).
export function planPinMetaWrite(block, { owner = "", due = "" } = {}, { now = new Date() } = {}) {
  const parsedDue = parseDateInput(due, now);
  if (parsedDue.error) return { error: parsedDue.error, owner: null, due: null, ops: [] };

  const cleanOwner = cleanOwnerInput(owner);
  const dueTitle = parsedDue.due?.title ?? "";
  const ops = [];
  let nextBlockString = String(block?.string ?? "");
  let blockStringChanged = false;

  const planAttr = (attrName, pageTitle, stripInline) => {
    const found = findAttrChild(block, attrName);
    if (pageTitle) {
      const refText = `[[${pageTitle}]]`;
      if (found) {
        const { child, parsed } = found;
        const tailClean = stripClass(parsed.tail);
        if (!tailClean) {
          // Bare `Name::` block: check child value blocks per Roam's attribute model.
          const kids = Array.isArray(child.children) ? [...child.children].sort(byOrder) : [];
          const valKids = kids.filter((k) => !parseAttr(k?.string));
          if (valKids.length >= 1 && valKids[0]?.uid) {
            if (String(valKids[0].string ?? "").trim() !== refText) {
              ops.push({ op: "update", uid: valKids[0].uid, string: refText });
            }
            for (const extra of valKids.slice(1)) {
              if (extra?.uid) ops.push({ op: "delete", uid: extra.uid });
            }
          } else {
            ops.push({ op: "update", uid: child.uid, string: `${parsed.name}:: ${refText}` });
          }
        } else {
          const desired = `${parsed.name}:: ${refText}`;
          if (String(child.string ?? "").trim() !== desired) {
            ops.push({ op: "update", uid: child.uid, string: desired });
          }
        }
      } else if (block?.uid) {
        ops.push({ op: "create", parentUid: block.uid, order: "last", string: `${attrName}:: ${refText}` });
      }
      return;
    }

    // Clearing this field.
    if (found) {
      const { child, parsed } = found;
      const kids = Array.isArray(child.children) ? [...child.children].sort(byOrder) : [];
      const attrKids = kids.filter((k) => parseAttr(k?.string));
      if (!attrKids.length) {
        ops.push({ op: "delete", uid: child.uid });
      } else {
        // Keep relationship sub-attributes; clear only the value.
        if (stripClass(parsed.tail)) ops.push({ op: "update", uid: child.uid, string: `${parsed.name}::` });
        for (const vk of kids.filter((k) => !parseAttr(k?.string))) {
          if (vk?.uid) ops.push({ op: "delete", uid: vk.uid });
        }
      }
    }
    const stripped = stripInline(nextBlockString);
    if (stripped !== nextBlockString) {
      nextBlockString = stripped;
      blockStringChanged = true;
    }
  };

  planAttr("Owner", cleanOwner, stripInlineOwner);
  planAttr("Due", dueTitle, stripInlineDue);

  if (blockStringChanged && block?.uid) {
    ops.push({ op: "update", uid: block.uid, string: nextBlockString });
  }

  return { error: null, owner: cleanOwner || null, due: parsedDue.due, ops };
}
