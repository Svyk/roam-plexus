// Embed actions: details, natural size, fit to view, narrow a card to a block or heading, reload, open, copy source,
// and a small action bar above one selected embed. Pure logic lives in src/model/embed-tools.js.
// Nothing here writes to the Roam graph. The bar (setup) listens to the editor's own change and scroll emitters, so it
// costs nothing while no embed is selected and never listens to pointermove.
import { bump, replaceById } from "../model/elements.js";
import { embedCardLabel, parseEmbedRef } from "../model/embeds.js";
import { boundsOf } from "../model/select-tools.js";
import {
  ROW_CAP, TREE_DEPTH, applyNarrow, barPlace, detailsPatch, embedSource, embedsOf, fitEmbedView, flattenBlocks, isRoamCard,
  isWebEmbed, narrowPatch, natural100, openableUrl, readTree, reloadPatch, rowLabel, treePattern, widenPatch, zoomOf,
} from "../model/embed-tools.js";

export const id = "embedtools";
export const group = "Embeds";

const WHEN_EMBED = { min: 1, types: ["embeddable", "iframe", "rectangle"] };
const WHEN_WEB = { min: 1, types: ["embeddable", "iframe"] };
const WHEN_CARD = { min: 1, types: ["rectangle"] };

const lastAnswers = new Map();
const WHOLE = "__whole";

function makeRunners(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const picked = (ed, test = () => true) => embedsOf(env.selected(ed.app, { groups: false, boundText: false })).filter(test);
  const needEmbeds = (ed, { test, none = "Select an embed first", unlocked = true } = {}) => {
    const list = picked(ed, test);
    if (!list.length) { env.toast(none); return null; }
    const free = unlocked ? list.filter((el) => !el.locked) : list;
    if (!free.length) { env.toast("That embed is locked"); return null; }
    return free;
  };

  const runDetails = async () => {
    const ed = env.need();
    if (!ed) return;
    const list = needEmbeds(ed);
    if (!list) return;
    if (list.length > 1) return env.toast("Select one embed");
    const [el] = list;
    const web = isWebEmbed(el);
    const p = el.customData?.plexus ?? {};
    const values = await env.form({
      title: "Embed details",
      submitLabel: "Apply",
      fields: [
        { key: "link", label: web ? "Web address" : "Page or block", type: "text", value: String(el.link ?? p.embed ?? "") },
        { key: "width", label: "Width", type: "number", value: Math.round(el.width), min: 20, max: 20000, step: 10 },
        { key: "height", label: "Height", type: "number", value: Math.round(el.height), min: 20, max: 20000, step: 10 },
        { key: "lockAspect", label: "Keep proportions", type: "checkbox", value: lastAnswers.get("lockAspect") ?? true },
        { key: "scalePct", label: "Content zoom (percent)", type: "number", value: Math.round(100 * (Number(p.embedScale) > 0 ? Number(p.embedScale) : 1)), min: 10, max: 1000, step: 5 },
      ],
    });
    if (!values) return;
    lastAnswers.set("lockAspect", !!values.lockAspect);
    const result = detailsPatch(el, { ...values, width: values.width === "" ? undefined : values.width, height: values.height === "" ? undefined : values.height });
    if (result.error) return env.toast(result.error);
    if (!result.patch) return;
    env.apply(ed, "Embed details", (current) => replaceById(current, new Map(current.filter((e) => e.id === el.id).map((e) => [e.id, bump(e, result.patch)]))), { select: [el.id] });
  };

  const runAt100 = () => {
    const ed = env.need();
    if (!ed) return;
    const list = needEmbeds(ed);
    if (!list) return;
    const zoom = zoomOf(stateOf(ed));
    const ids = new Set(list.map((el) => el.id));
    const plan = (current) => new Map(current.filter((el) => ids.has(el.id)).map((el) => [el.id, natural100(el, zoom) && bump(el, natural100(el, zoom))]).filter(([, next]) => next));
    if (!plan(env.all(ed.app)).size) return env.toast("Those embeds have no size to scale");
    env.apply(ed, "Embed at 100%", (current) => replaceById(current, plan(current)), { select: [...ids] });
  };

  const runFit = () => {
    const ed = env.need();
    if (!ed) return;
    const list = needEmbeds(ed, { unlocked: false });
    if (!list) return;
    const view = fitEmbedView(list, stateOf(ed));
    if (!view) return env.toast("The canvas has no size yet");
    env.setAppState(ed, { zoom: { value: view.zoom }, scrollX: view.scrollX, scrollY: view.scrollY });
  };

  const treeOf = (ref) => {
    let uid = ref.uid ?? null;
    if (ref.kind === "page") uid = env.host?.pageUidByTitle?.(ref.title) ?? null;
    if (!uid || !env.api?.data?.pull) return null;
    try { return readTree(env.api.data.pull(treePattern(TREE_DEPTH), [":block/uid", uid])); } catch (error) { console.warn("[plexus] pull failed", error); return null; }
  };

  const runNarrow = (headingsOnly) => async () => {
    const ed = env.need();
    if (!ed) return;
    const list = needEmbeds(ed, { test: isRoamCard, none: "Select a page or block card first" });
    if (!list) return;
    if (list.length > 1) return env.toast("Select one card");
    const [card] = list;
    const ref = parseEmbedRef(card.customData?.plexus?.embed);
    const tree = ref ? treeOf(ref) : null;
    if (!tree) return env.toast("That page or block was not found");
    const { rows, truncated } = flattenBlocks(tree, { headingsOnly });
    const from = card.customData?.plexus?.narrowedFrom;
    if (!rows.length && !from) return env.toast(headingsOnly ? "No headings in there" : "No blocks in there");
    const items = rows.map((row) => ({ id: row.uid, label: rowLabel(row) }));
    if (from) items.unshift({ id: WHOLE, label: `Whole ${parseEmbedRef(from)?.kind === "page" ? "page" : "block"}` });
    const choice = await env.pick({ title: headingsOnly ? "Narrow to heading" : "Narrow to block", items });
    if (!choice) return;
    const text = env.all(ed.app).find((t) => t.type === "text" && t.containerId === card.id) ?? null;
    let narrowed;
    if (choice.id === WHOLE) {
      const back = parseEmbedRef(from);
      const title = back?.kind === "page" ? back.title : back?.ref ?? "";
      const shaped = embedCardLabel(title, env.settings?.(), { isPage: back?.kind === "page" });
      narrowed = widenPatch(card, shaped.label, text, shaped);
    } else {
      const row = rows.find((r) => r.uid === choice.id);
      const shaped = embedCardLabel(row?.string ?? "", env.settings?.());
      narrowed = narrowPatch(card, { uid: choice.id, string: shaped.label }, text, shaped);
    }
    if (!narrowed) return env.toast("Could not narrow that card");
    env.apply(ed, headingsOnly ? "Narrow to heading" : "Narrow to block", (current) => applyNarrow(current, card, narrowed), { select: [card.id] });
    if (truncated) env.toast(`Showing the first ${ROW_CAP} blocks`);
  };

  const runReload = () => {
    const ed = env.need();
    if (!ed) return;
    const list = needEmbeds(ed, { test: (el) => isWebEmbed(el) || isRoamCard(el), none: "Select an embed first" });
    if (!list) return;
    const ids = new Set(list.map((el) => el.id));
    env.apply(ed, "Reload embed", (current) => replaceById(current, new Map(current.filter((el) => ids.has(el.id)).map((el) => [el.id, reloadPatch(el)]).filter(([, patch]) => patch).map(([k, patch]) => {
      const { changed: _c, ...rest } = patch;
      return [k, bump(current.find((el) => el.id === k), rest)];
    }))), { select: [...ids] });
  };

  const runOpen = () => {
    const ed = env.need();
    if (!ed) return;
    const [el] = needEmbeds(ed, { test: isWebEmbed, none: "Select a web embed first", unlocked: false }) ?? [];
    if (!el) return;
    const url = openableUrl(el);
    if (!url) return env.toast("This embed has no web address");
    if (env.scripted()) return env.toast(`Would open ${url}`);
    try { env.win.open(url, "_blank", "noopener"); } catch (error) { console.warn("[plexus] open embed failed", error); env.toast("Could not open that address", { kind: "error" }); }
  };

  const runCopy = async () => {
    const ed = env.need();
    if (!ed) return;
    const [el] = needEmbeds(ed, { test: isWebEmbed, none: "Select a web embed first", unlocked: false }) ?? [];
    if (!el) return;
    const source = embedSource(el);
    if (!source) return env.toast("This embed has no source to copy");
    try {
      await env.win.navigator.clipboard.writeText(source.text);
      env.toast(source.kind === "html" ? "Copied the page source" : "Copied the address");
    } catch (error) {
      console.warn("[plexus] copy embed failed", error);
      env.toast("Could not copy to the clipboard", { kind: "error" });
    }
  };

  return { details: runDetails, at100: runAt100, fit: runFit, narrowBlock: runNarrow(false), narrowHeading: runNarrow(true), reload: runReload, open: runOpen, copy: runCopy };
}

export function commands(env) {
  const r = makeRunners(env);
  return [
    { id: "details", label: "Embed details…", keywords: ["embed", "link", "size", "zoom", "properties", "web"], when: WHEN_EMBED, hint: "Edit the link, size and content zoom of an embed", run: r.details },
    { id: "at100", label: "Embed at 100%", keywords: ["embed", "natural", "scale", "actual size"], when: WHEN_EMBED, hint: "Sizes embeds so their content shows at natural scale", run: r.at100 },
    { id: "fit", label: "Fit embed to view", keywords: ["embed", "zoom", "fill", "focus"], when: WHEN_EMBED, hint: "Zooms so the selected embed fills the view", run: r.fit },
    { id: "narrow-block", label: "Narrow to block…", keywords: ["embed", "card", "child", "limit", "block"], when: WHEN_CARD, hint: "Points a page or block card at one of its blocks", run: r.narrowBlock },
    { id: "narrow-heading", label: "Narrow to heading…", keywords: ["embed", "card", "section", "limit", "heading"], when: WHEN_CARD, hint: "Points a page or block card at one of its headings", run: r.narrowHeading },
    { id: "reload", label: "Reload embed", keywords: ["embed", "refresh", "original", "web", "card"], when: WHEN_EMBED, hint: "Loads the embed again from its link or page", run: r.reload },
    { id: "open-browser", label: "Open embed in browser", keywords: ["embed", "web", "new tab", "visit"], when: WHEN_WEB, hint: "Opens the embed's address in a new browser tab", run: r.open },
    { id: "copy-source", label: "Copy embed source", keywords: ["embed", "html", "address", "clipboard"], when: WHEN_WEB, hint: "Copies the page HTML, or the address for a web link", run: r.copy },
  ];
}

// ---- action bar ---------------------------------------------------------------------------------------------------

const FADE_MS = 5000;

export function setup(env) {
  const doc = env.doc;
  const win = env.win;
  if (!doc?.createElement || !doc.body || typeof env.onEditorOpen !== "function") return () => {};
  const runners = makeRunners(env);

  let bar = null;
  let timer = null;
  let unsubChange = null;
  let unsubScroll = null;
  let current = null; // { id, el, embed }
  let editor = null;

  const stopTimer = () => { if (timer != null) { try { win.clearTimeout(timer); } catch { /* gone */ } timer = null; } };
  const startTimer = () => {
    stopTimer();
    timer = win.setTimeout(() => { timer = null; bar?.classList?.add("plexus-faded"); }, FADE_MS);
  };
  const hide = () => {
    stopTimer();
    if (bar) { bar.remove?.(); bar = null; }
  };
  const button = (label, title, handler) => {
    const b = doc.createElement("button");
    b.className = "plexus-embed-bar-button";
    b.type = "button";
    b.textContent = label;
    b.setAttribute?.("title", title);
    b.addEventListener("click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); Promise.resolve(handler()).catch((error) => console.warn("[plexus] embed bar failed", error)); });
    return b;
  };
  const build = (embed) => {
    const root = doc.createElement("div");
    root.className = "plexus-portal plexus-embed-bar";
    root.setAttribute?.("role", "toolbar");
    root.setAttribute?.("aria-label", "Embed actions");
    root.style.zIndex = "100002";
    root.append(button("Fit", "Fit embed to view", runners.fit), button("100%", "Embed at 100%", runners.at100), button("Details", "Embed details", runners.details));
    root.append(isRoamCard(embed) ? button("Narrow", "Narrow to block", runners.narrowBlock) : button("Open", "Open embed in browser", runners.open));
    root.addEventListener("pointerdown", (e) => e.preventDefault?.());
    root.addEventListener("pointerenter", () => { stopTimer(); root.classList.remove("plexus-faded"); });
    root.addEventListener("pointerleave", startTimer);
    return root;
  };
  const place = () => {
    if (!bar || !current?.embed || !editor) return;
    const st = editor.app?.state ?? {};
    const spot = barPlace(boundsOf([current.embed]), st, { width: win?.innerWidth, height: win?.innerHeight });
    if (!spot) { bar.style.display = "none"; return; }
    bar.style.display = "";
    bar.style.left = `${spot.x}px`;
    bar.style.top = `${spot.y}px`;
    bar.style.transform = spot.above ? "translate(-50%, -100%)" : "translate(-50%, 0)";
  };
  const show = (embed) => {
    if (env.settings?.()?.selectionBar === false) return hide();
    if (!bar) {
      bar = build(embed);
      doc.body.append(bar);
      startTimer();
    }
    place();
  };

  const onChange = () => {
    if (!editor) return;
    const st = editor.app?.state;
    const ids = st?.selectedElementIds ? Object.keys(st.selectedElementIds).filter((k) => st.selectedElementIds[k]) : [];
    if (ids.length !== 1) { current = null; return hide(); }
    if (current && current.id === ids[0]) {
      if (!current.embed) return;
      const fresh = env.live(editor.app).find((el) => el.id === ids[0]);
      if (!fresh || !(isWebEmbed(fresh) || fresh.type === "rectangle")) { current = null; return hide(); }
      current.embed = fresh;
      return place();
    }
    hide();
    const el = env.live(editor.app).find((e) => e.id === ids[0]);
    const embed = el && embedsOf([el]).length && !el.locked ? el : null;
    current = { id: ids[0], embed };
    if (embed) show(embed);
  };

  const detach = () => {
    try { unsubChange?.(); } catch { /* gone */ }
    try { unsubScroll?.(); } catch { /* gone */ }
    unsubChange = null;
    unsubScroll = null;
    current = null;
    editor = null;
    hide();
  };
  const offOpen = env.onEditorOpen((ed) => {
    detach();
    editor = ed;
    try { unsubChange = ed?.app?.onChangeEmitter?.on?.(onChange) ?? null; } catch { unsubChange = null; }
    try { unsubScroll = ed?.app?.onScrollChangeEmitter?.on?.(() => { if (bar) place(); }) ?? null; } catch { unsubScroll = null; }
    onChange();
  });
  const offClose = env.onEditorClose?.(() => detach());

  return () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    detach();
  };
}
