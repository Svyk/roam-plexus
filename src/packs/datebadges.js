// Date badges: read-only pills on regions and cards that say how far their date is from today ("3d overdue", "Today",
// "in 4d", "12d ago"), from Due:: (falling back to BT_attrDue::), any date attribute, or the block's last edit. Nothing
// here writes the graph or the scene: BT_attr* stays read only. While the badges are off there is no listener at all.
import { computeDateBadges, createDateBadgeReader, isEditTimeAttr, itemBoxes, regionTarget, extractCardTarget, summaryText, EDIT_TIME } from "../model/date-badges.js";
import { liveElements } from "../model/scene.js";
import { createDateBadgesLayer } from "../view/date-badges-layer.js";
import * as native from "../host/native.js";

export const id = "datebadges";
export const group = "Regions";

const NAMES_SHOWN = 6;
const states = new WeakMap();

function stateOf(env) {
  let st = states.get(env);
  if (!st) { st = { layer: null, drawingUid: null, options: null }; states.set(env, st); }
  return st;
}

function stop(env) {
  const st = stateOf(env);
  const layer = st.layer;
  st.layer = null;
  st.drawingUid = null;
  if (!layer) return false;
  try { layer.dispose(); } catch (error) { console.warn("[plexus] date badges dispose failed", error); }
  return true;
}

const readerFor = (env) => createDateBadgeReader({
  pull: (pattern, lookup) => env.api?.data?.pull?.(pattern, lookup),
  q: (query, ...args) => env.api?.data?.q?.(query, ...args),
});

function regionsOf(env, drawingUid) {
  try { return env.host?.regionsOf?.(drawingUid) ?? []; } catch (error) { console.warn("[plexus] date badges regions failed", error); return []; }
}

const sceneOf = (ed) => ({
  elements: ed.app?.getSceneElementsIncludingDeleted?.() ?? [],
  appState: ed.app?.state ?? {},
});

function compute(env, ed, options) {
  const regions = regionsOf(env, ed.drawingUid);
  const { elements, appState } = sceneOf(ed);
  const scope = options.scope ?? "both";
  return computeDateBadges({
    regions, elements, appState, reader: readerFor(env),
    options: {
      attr: options.attr, mode: options.mode, soonDays: options.soonDays,
      includeRegions: scope !== "cards", includeCards: scope !== "regions", now: new Date(),
    },
  });
}

function containerOf(ed) {
  try { return ed.el?.closest?.(".excalidraw") ?? ed.el ?? null; } catch { return null; }
}

// Pill click: select the shapes and bring them into view. Viewport and selection only, never elements.
function focusItem(env, ed, item) {
  if (item.elementIds?.length) env.select?.(ed, item.elementIds);
  try { native.zoomTo(ed.app, item.bbox, { maxZoom: 2 }); } catch (error) { console.warn("[plexus] date badges zoom failed", error); }
}

function mount(env, ed, options, result) {
  const st = stateOf(env);
  if (st.layer && st.drawingUid === ed.drawingUid && st.layer.visible()) {
    st.layer.update(result);
    st.options = options;
    return st.layer;
  }
  stop(env);
  const layer = createDateBadgesLayer({
    doc: env.doc,
    app: ed.app,
    containerEl: containerOf(ed),
    native,
    zIndex: 1001,
    onSelect: (item) => focusItem(env, ed, item),
    onClose: () => { if (stateOf(env).layer === layer) { stateOf(env).layer = null; stateOf(env).drawingUid = null; } },
    onRefresh: () => {
      const cur = stateOf(env);
      if (cur.layer !== layer) return;
      try { layer.update(compute(env, ed, cur.options ?? options)); } catch (error) { console.warn("[plexus] date badges refresh failed", error); }
    },
    geometry: (items) => itemBoxes(items, { regions: regionsOf(env, ed.drawingUid), ...sceneOf(ed) }),
  });
  layer.update(result);
  st.layer = layer;
  st.drawingUid = ed.drawingUid;
  st.options = options;
  return layer;
}

// Targets worth checking for date attributes: what the regions and the cards point at.
function targetsOf(env, ed) {
  const out = [];
  for (const entry of regionsOf(env, ed.drawingUid)) {
    try { out.push(regionTarget(entry)); } catch { /* skip */ }
  }
  const live = liveElements(sceneOf(ed).elements);
  for (const el of live) {
    const t = extractCardTarget(el, live);
    if (t) out.push(t.kind === "page" ? { title: t.title } : { uid: t.uid });
  }
  return out.slice(0, 200);
}

function cleanOptions(values, last) {
  const raw = String(values?.attr ?? "").trim();
  if (!raw) throw new Error("Enter an attribute name");
  const attr = isEditTimeAttr(raw) ? EDIT_TIME : raw.replace(/::$/, "").trim();
  const mode = values?.mode === "age" ? "age" : "countdown";
  const soon = Number(values?.soonDays ?? last?.soonDays ?? 7);
  if (!Number.isFinite(soon) || soon < 1 || soon > 365) throw new Error("Due soon days must be 1 to 365");
  const scope = ["regions", "cards"].includes(values?.scope) ? values.scope : "both";
  return { attr, mode, soonDays: Math.round(soon), scope };
}

export function setup(env) {
  const offClose = env.onEditorClose?.(() => stop(env)) ?? (() => {});
  return () => {
    try { offClose(); } catch { /* gone */ }
    stop(env);
  };
}

export function commands(env) {
  return [
    {
      id: "show",
      label: "Date badges…",
      keywords: ["due", "overdue", "deadline", "date", "age", "days since", "BT_attrDue", "countdown", "stale"],
      when: "any",
      interactive: true,
      hint: "Read-only overdue and date-delta pills on regions and cards",
      run: async () => {
        const ed = env.need?.();
        if (!ed) return { ok: false };
        const st = stateOf(env);
        const last = st.options ?? { attr: "Due", mode: "countdown", soonDays: 7, scope: "both" };
        let found = [];
        try { found = readerFor(env).discoverDateAttrs(targetsOf(env, ed)); } catch (error) { console.warn("[plexus] date badges names failed", error); }
        const shown = [...found.slice(0, NAMES_SHOWN), "Edited"].join(", ");
        const values = await env.form({
          title: "Date badges",
          submitLabel: "Show",
          fields: [
            { key: "attr", label: `Date attribute (found: ${shown})`, value: last.attr === EDIT_TIME ? "Edited" : last.attr, placeholder: "Due" },
            { key: "mode", label: "Show", type: "select", value: last.mode, options: [{ value: "countdown", label: "Due / overdue" }, { value: "age", label: "Age / days since" }] },
            { key: "soonDays", label: "Due soon within (days)", type: "number", value: last.soonDays, min: 1, max: 365 },
            { key: "scope", label: "On", type: "select", value: last.scope, options: [{ value: "both", label: "Regions and cards" }, { value: "regions", label: "Regions" }, { value: "cards", label: "Cards" }] },
          ],
        });
        if (!values) return { ok: false, cancelled: true };
        let options;
        try { options = cleanOptions(values, last); } catch (error) { env.toast(error.message, { kind: "error" }); return { ok: false }; }
        let result;
        try { result = compute(env, ed, options); } catch (error) {
          console.warn("[plexus] date badges read failed", error);
          env.toast("Could not read dates", { kind: "error" });
          return { ok: false };
        }
        st.options = options;
        if (!result.items.length) {
          stop(env);
          env.toast(`No dates found for ${options.attr === EDIT_TIME ? "Edited" : options.attr}`);
          return { ok: false, summary: result.summary, items: 0 };
        }
        mount(env, ed, options, result);
        return { ok: true, summary: result.summary, items: result.items.length };
      },
    },
    {
      id: "hide",
      label: "Hide date badges",
      keywords: ["due", "overdue", "clear", "off"],
      when: "any",
      hint: "Clears the date badges overlay",
      run: () => {
        const was = stop(env);
        env.toast(was ? "Date badges cleared" : "Date badges are not showing");
        return { ok: was };
      },
    },
    {
      id: "summary",
      label: "Overdue summary",
      keywords: ["due", "overdue", "count", "deadline", "BT_attrDue"],
      when: "any",
      hint: "Quick count of overdue and due-soon regions and cards",
      run: () => {
        const ed = env.need?.();
        if (!ed) return { ok: false };
        const soonDays = stateOf(env).options?.soonDays ?? 7;
        let result;
        try { result = compute(env, ed, { attr: "Due", mode: "countdown", soonDays, scope: "both" }); } catch (error) {
          console.warn("[plexus] date badges summary failed", error);
          env.toast("Could not read dates", { kind: "error" });
          return { ok: false };
        }
        const dated = result.summary.total - result.summary.none;
        env.toast(dated ? summaryText(result.summary) : "No Due dates on this drawing");
        const overdueItems = result.items
          .filter((it) => it.state === "overdue")
          .sort((a, b) => a.daysDelta - b.daysDelta)
          .map(({ id: itemId, kind, label, iso, daysDelta, target }) => ({ id: itemId, kind, label, iso, daysDelta, target }));
        return { ok: true, summary: result.summary, overdueItems };
      },
    },
  ];
}
