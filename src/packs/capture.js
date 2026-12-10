// Capture note: from anywhere (an open drawing or the Roam outline) pick a page, a kind and a relation, and a named frame
// lands on that page's drawing (Visual) or a block on that page (Outline), with a line on today's daily page that refs
// it. "Fit frame to content" sizes a frame to what is in it; "Undo last capture" takes back exactly what was written.
// Pure logic: src/model/capture-tools.js; graph and scene writes: src/host/capture-writes.js; the form:
// src/view/capture-form.js. Graph writes happen only when the person presses Capture or Undo.
import { replaceById } from "../model/elements.js";
import { parseNaturalDate } from "../model/dates.js";
import { FIT_PAD, KINDS, cleanLine, newPageRow, pushRelation, targetRows } from "../model/capture-tools.js";
import { fitPatches } from "../model/frame-tools.js";
import { DEBOUNCE_MS, PER_KIND, RECENT_QUERY, RECENT_TTL_MS, STRATA_LIMIT, createSearcher, dailyUid, pageItem, recentRows, strataRows } from "../model/page-search.js";
import { captureWriter } from "../host/capture-writes.js";
import { strataAvailable, strataSearch } from "../host/strata.js";
import { openCaptureForm } from "../view/capture-form.js";

export const id = "capture";
export const group = "Create";

const PAGE_KINDS = new Set(["pages", "days"]);
// Remembered for the session (memory only): the last target, kind and relation, and the recent relations.
const session = { last: null, kind: "visual", relation: "", relations: [] };
const controllers = new WeakMap();

const isFrame = (el) => el?.type === "frame" || el?.type === "magicframe";

export const sessionState = () => ({ ...session, relations: [...session.relations] });
export function resetSession() {
  session.last = null;
  session.kind = "visual";
  session.relation = "";
  session.relations = [];
}

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;
  let recent = { at: 0, rows: [] };
  let form = null;

  const today = () => {
    const now = new Date();
    let title = "";
    try { title = env.api?.util?.dateToPageTitle?.(now) || ""; } catch { title = ""; }
    return title ? { title, uid: dailyUid(now) } : null;
  };
  const dateRow = (query) => {
    const d = parseNaturalDate(query, new Date());
    if (!d) return null;
    try {
      const title = env.api?.util?.dateToPageTitle?.(d);
      return title ? { title, uid: dailyUid(d) } : null;
    } catch { return null; }
  };
  const recentList = () => {
    if (Date.now() - recent.at > RECENT_TTL_MS) {
      let rows = [];
      try { rows = env.api?.data?.q?.(RECENT_QUERY) ?? []; } catch (error) { console.warn("[plexus] capture recent pages failed", error); }
      recent = { at: Date.now(), rows: Array.isArray(rows) ? rows : [] };
    }
    return recentRows(recent.rows, { kinds: PAGE_KINDS, today: today(), cap: 8 });
  };

  const roamPages = async (query) => {
    const search = env.api?.data?.async?.search;
    if (typeof search !== "function") return { items: [], error: "Search is not available here." };
    const res = await Promise.resolve(search.call(env.api.data.async, { "search-str": query, "search-pages": true, "search-blocks": false, limit: PER_KIND }));
    const items = (Array.isArray(res) ? res : [])
      .map((r) => pageItem({ uid: r?.[":block/uid"] ?? r?.uid, title: r?.[":node/title"] ?? r?.title }))
      .filter((p) => p && !p.title.startsWith("roam/"));
    return { items };
  };
  const run = async ({ query }) => {
    if (strataAvailable(env.win)) {
      const got = strataRows(await strataSearch(env.win, query, STRATA_LIMIT), { kinds: PAGE_KINDS });
      if (!got.error) return got;
    }
    return roamPages(query);
  };
  const searcher = createSearcher({ run, delay: DEBOUNCE_MS, onUpdate: () => form?.refresh?.() });

  const rowsFor = (query) => {
    const q = cleanLine(query);
    if (!q || (session.last && q === session.last.title)) return { items: targetRows({ last: session.last, today: today(), recent: recentList() }), pending: false, error: "" };
    const got = searcher.get(q.toLowerCase(), { query: q });
    return { items: targetRows({ query: q, found: got.items, date: dateRow(q), last: session.last }), pending: got.pending, error: got.error ?? "" };
  };

  // A typed target (scripted runs): a date word is that daily page, a known title that page, anything else a new page.
  const typedTarget = (text) => {
    const q = cleanLine(text);
    if (!q) return null;
    const date = dateRow(q);
    if (date) return pageItem({ uid: date.uid, title: date.title, daily: true });
    let uid = null;
    try { uid = env.host?.pageUidByTitle?.(q) ?? null; } catch { uid = null; }
    return uid ? pageItem({ uid, title: q }) : newPageRow(q);
  };

  const remember = ({ target, kind, relation }) => {
    session.last = target?.create ? pageItem({ uid: "", title: target.title }) : target;
    session.kind = kind;
    session.relation = cleanLine(relation);
    session.relations = pushRelation(session.relations, relation);
  };

  const done = (target) => env.toast(`Captured to ${target.title}, linked from today`);

  const capture = async () => {
    const writer = captureWriter(env);
    if (env.scripted?.()) {
      const got = await env.form({
        title: "Capture note",
        submitLabel: "Capture",
        fields: [
          { key: "target", label: "Target page", type: "text", value: session.last?.title ?? "" },
          { key: "kind", label: "Kind", type: "select", value: session.kind, options: KINDS.map((k) => ({ value: k, label: k === "visual" ? "Visual" : "Outline" })) },
          { key: "relation", label: "Relation", type: "text", value: session.relation },
          { key: "title", label: "Title", type: "text", value: "" },
        ],
      });
      if (!got) return null;
      const target = typedTarget(got.target);
      if (!target) { env.toast("Name a target page"); return null; }
      const values = { target, kind: KINDS.includes(got.kind) ? got.kind : "visual", relation: got.relation ?? "", title: got.title ?? "" };
      try {
        const out = await writer.capture(values);
        if (out) { remember(values); done(target); }
        return out;
      } catch (error) {
        env.toast(String(error?.message || error), { kind: "error" });
        return null;
      }
    }
    const prev = env.doc?.activeElement ?? null;
    const restoreFocus = () => {
      const canvas = env.editor()?.el;
      try { (canvas ?? prev)?.focus?.({ preventScroll: true }); } catch { /* best effort */ }
    };
    return new Promise((resolve) => {
      let result = null;
      form = openCaptureForm({
        doc: env.doc,
        zIndex: 100004,
        last: session.last,
        kind: session.kind,
        relation: session.relation,
        relations: session.relations,
        rowsFor,
        restoreFocus,
        onSubmit: async (values) => {
          const out = await writer.capture(values);
          if (!out) return;
          result = out;
          remember(values);
          done(values.target);
        },
        onClose: () => { form = null; searcher.cancel(); resolve(result); },
      });
      if (!form) resolve(null);
    });
  };

  const made = {
    capture,
    rowsFor,
    typedTarget,
    close: () => { try { form?.close?.(); } catch { /* already gone */ } form = null; searcher.cancel(); searcher.clear(); },
  };
  controllers.set(env, made);
  return made;
}

export function commands(env) {
  return [
    {
      id: "capture",
      label: "Capture note…",
      keywords: ["daily", "journal", "inbox", "quick", "note", "frame", "log"],
      when: "any",
      hint: "Adds a note to a page and links it from today",
      interactive: true,
      run: () => controller(env).capture(),
    },
    {
      id: "fit",
      label: "Fit frame to content",
      keywords: ["shrink", "grow", "wrap", "resize", "capture"],
      when: { min: 1, max: 1, types: ["frame"] },
      hint: "Sizes the frame to what is inside it, plus 24 px",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const ids = new Set(env.selectedIds(ed.app) ?? []);
        const frames = env.live(ed.app).filter((el) => ids.has(el.id) && isFrame(el));
        if (frames.length !== 1) return env.toast("Select one frame");
        const frame = frames[0];
        if (frame.locked) return env.toast("That frame is locked");
        const { changed } = fitPatches(env.live(ed.app), [frame], FIT_PAD);
        if (!changed.size) return env.toast("The frame is empty");
        env.apply(ed, "Fit frame to content", (current) => replaceById(current, changed), { select: [frame.id] });
      },
    },
    {
      id: "undo",
      label: "Undo last capture",
      keywords: ["revert", "remove", "capture", "daily"],
      when: "any",
      hint: "Removes the blocks and frame the last capture wrote",
      run: async () => {
        const res = await captureWriter(env).undo();
        env.toast(res.message, res.error ? { kind: "error" } : undefined);
        return res;
      },
    },
  ];
}

export function setup(env) {
  return () => {
    controllers.get(env)?.close?.();
    controllers.delete(env);
  };
}
