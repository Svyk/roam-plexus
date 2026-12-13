// Link copy pack: copy a link to a group, frame or area (the Roam text of a region reference, pasted into a block),
// open selected text as a link, edit a shape's link, and the click options for linked shapes (Cmd/Ctrl-click, double-click
// in view mode, long press, and a chooser when a shape holds several links).
// Commands write the scene only in "Link details…" (one undo step) and the graph only when a relation was picked.
// setup(env) installs capture listeners on the document (pointerdown, pointerup, dblclick). Each returns at once unless
// the target is the canvas, and the work after that stays behind a settings check. The long-press timer and its move
// listener exist only while a touch or pen press is down.
import { replaceById } from "../model/elements.js";
import { compassApi } from "../model/compass.js";
import { linkModsOf, modifierNote, resolveLinkClick } from "../model/link-mods.js";
import { elementsAtPoint } from "../model/hit-tools.js";
import { viewportToScene } from "../model/scene.js";
import { DEFAULT_PAD } from "../model/region.js";
import { isMarker } from "../model/marker-tools.js";
import { aliasPatches, cleanAlias, hasLink, linkAliasOf, linkPatches, readableTargets } from "../model/link-tools.js";
import {
  chooserItems, defaultCopyKind, fullText, hopQuery, linkDetails, parseLinkInput, regionLink, textTarget, topLinked,
} from "../model/link-copy.js";
import { openLinkRef, secondHopTitles } from "../host/link-open.js";
import { relationField, storeRelation } from "../host/link-relation.js";

export const id = "linkcopy";
export const group = "Links";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const PRESS_MS = 500;
const PRESS_SLOP_PX = 10;
const CLICK_SLOP_PX = 6;
const KIND_OPTIONS = [
  { value: "frame", label: "Frame" },
  { value: "cframe", label: "Frame, clipped" },
  { value: "group", label: "Group" },
  { value: "area", label: "Area" },
];

const last = { pad: DEFAULT_PAD, at100: false };

const onCanvas = (target) => {
  try { return String(target?.tagName).toUpperCase() === "CANVAS" && !!target.matches?.(CANVAS); } catch { return false; }
};

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const sidebarDefault = () => (env.settings?.().linkTarget ?? "main") === "sidebar";

  const copy = async (text, done) => {
    try {
      await env.win.navigator.clipboard.writeText(text);
      env.toast(done);
    } catch (error) {
      console.warn("[plexus] copy link failed", error);
      env.toast("Could not copy to the clipboard", { kind: "error" });
    }
  };

  const copyKind = (kind) => async () => {
    const ed = env.need();
    if (!ed) return;
    const made = regionLink(kind, { drawingUid: ed.drawingUid, elements: env.all(ed.app), selection: env.selected(ed.app), pad: last.pad });
    if (!made.text) return env.toast(made.hint);
    await copy(made.text, "Copied. Paste it into a block.");
  };

  const copyForm = async () => {
    const ed = env.need();
    if (!ed) return;
    const elements = env.all(ed.app);
    const selection = env.selected(ed.app);
    const values = await env.form({
      title: "Copy link",
      submitLabel: "Copy",
      fields: [
        { key: "kind", label: "Link to", type: "select", value: defaultCopyKind(elements, selection) ?? "frame", options: KIND_OPTIONS },
        { key: "alias", label: "Alias (optional)", type: "text", value: "" },
        { key: "frameName", label: "Frame name (optional)", type: "text", value: "", hint: "Leave empty to use the selection." },
        { key: "pad", label: "Padding (px)", type: "number", value: last.pad, min: 0, max: 200, step: 1 },
        { key: "at100", label: "Open at 100% zoom", type: "checkbox", value: last.at100 },
      ],
    });
    if (!values) return;
    const kind = KIND_OPTIONS.some((o) => o.value === values.kind) ? values.kind : "frame";
    const pad = Number(values.pad);
    if (!Number.isInteger(pad) || pad < 0 || pad > 200) return env.toast("Padding must be a whole number from 0 to 200");
    last.pad = pad;
    last.at100 = !!values.at100;
    const made = regionLink(kind, {
      drawingUid: ed.drawingUid, elements, selection, pad, alias: values.alias, frameName: values.frameName, at100: !!values.at100,
    });
    if (!made.text) return env.toast(made.hint);
    await copy(made.text, "Copied. Paste it into a block.");
  };

  const openText = (sidebar) => async () => {
    const ed = env.need();
    if (!ed) return;
    const picked = env.selected(ed.app).find((el) => el.type === "text");
    const text = picked ? fullText(picked) : "";
    if (!text) return env.toast("Select a text first");
    const target = textTarget(text);
    if (!target) return env.toast("That text is not a link or page title");
    if (target.kind === "page" && target.plain && !env.host?.pageUidByTitle?.(target.title)) return env.toast(`No page named ${target.title}`);
    if (env.scripted?.()) return env.toast(`Would open ${target.ref}`);
    const result = openLinkRef(env, target, { sidebar: sidebar || (sidebarDefault() && target.kind !== "url") });
    if (result === "missing") env.toast("That page was not found");
    else if (result === "failed") env.toast("Could not open that link", { kind: "error" });
  };

  const details = async () => {
    const ed = env.need();
    if (!ed) return;
    const el = readableTargets(env.all(ed.app), env.selected(ed.app)).find((e) => hasLink(e));
    if (!el) return env.toast("Select a shape that has a link");
    const info = linkDetails(env.all(ed.app), el);
    if (!info) return env.toast("Select a shape that has a link");
    const currentAlias = linkAliasOf(el);
    const relation = relationField(env);
    const fields = [
      { key: "link", label: `Link (${info.kindLabel.toLowerCase()})`, type: "text", value: info.link, hint: info.alias ? `Shape text: ${info.alias}. ${modifierNote(linkModsOf(env.settings?.()))}` : modifierNote(linkModsOf(env.settings?.())) },
      { key: "alias", label: "Alias (optional)", type: "text", value: currentAlias, hint: "Separate display alias kept on this linked shape." },
      { key: "remove", label: "Remove this link", type: "checkbox", value: false },
    ];
    if (relation) fields.push(relation);
    const values = await env.form({ title: "Link details", submitLabel: "Save", fields });
    if (!values) return;
    const ids = [el.id];
    if (values.remove) {
      if (el.locked) return env.toast("That shape is locked");
      env.apply(ed, "Remove link", (current) => replaceById(current, linkPatches(current, ids, null)), { select: ids });
      return env.toast("Link removed");
    }
    const next = parseLinkInput(values.link);
    if (!next) return env.toast("Enter [[page]], ((block)) or a web address");
    if (el.locked) return env.toast("That shape is locked");
    const nextAlias = values.alias !== undefined ? cleanAlias(values.alias) : currentAlias;
    const linkChanged = next !== info.link;
    const aliasChanged = nextAlias !== currentAlias;
    if (linkChanged || aliasChanged) {
      const ok = env.apply(ed, "Edit link", (current) => {
        let out = linkChanged ? replaceById(current, linkPatches(current, ids, next)) : current;
        if (aliasChanged) out = replaceById(out, aliasPatches(out, ids, nextAlias));
        return out;
      }, { select: ids });
      if (ok === false) return;
    }
    const name = String(values.relation ?? "").trim();
    const target = name ? textTarget(next) : null;
    if (name && target?.kind === "page") {
      env.toast(await storeRelation(env, ed.drawingUid, target.title, name));
    } else if (next !== info.link) {
      env.toast("Link saved");
    }
  };

  const needsText = { min: 1, types: ["text"] };
  // A marker counts as a frame for these links.
  const frameOrMarker = { min: 1, types: ["frame", "magicframe", "rectangle"], match: (el) => el.type !== "rectangle" || isMarker(el) };
  return [
    { id: "copy-group", label: "Copy link to group", keywords: ["region", "reference", "clipboard", "grouped"], when: { min: 1 }, hint: "Copies a reference to the selected group", run: copyKind("group") },
    { id: "copy-frame", label: "Copy link to frame", keywords: ["region", "reference", "clipboard", "slide", "marker"], when: frameOrMarker, hint: "Copies a reference to the frame, with padding", run: copyKind("frame") },
    { id: "copy-frame-clipped", label: "Copy link to frame, clipped", keywords: ["region", "reference", "clipboard", "crop", "slide", "marker"], when: frameOrMarker, hint: "Copies a reference that cuts off at the frame edge", run: copyKind("cframe") },
    { id: "copy-area", label: "Copy link to area", keywords: ["region", "reference", "clipboard", "selection"], when: { min: 1 }, hint: "Copies a reference to the area around the selection", run: copyKind("area") },
    { id: "copy-link", label: "Copy link…", keywords: ["region", "reference", "clipboard", "alias", "100%", "frame name"], when: "any", hint: "One form for group, frame, area, alias and zoom", run: copyForm },
    { id: "open-text", label: "Open text as link", keywords: ["page", "go to", "follow", "text"], when: needsText, hint: "Opens the page, block or address written in the text", run: openText(false) },
    { id: "open-text-sidebar", label: "Open text as link in sidebar", keywords: ["page", "right sidebar", "follow", "text"], when: needsText, hint: "Opens the page or block written in the text, in the sidebar", run: openText(true) },
    { id: "link-details", label: "Link details…", keywords: ["edit link", "remove link", "target", "alias", "relation"], when: { min: 1 }, hint: "Shows, edits or removes the link on a shape", run: details },
  ];
}

export function setup(env) {
  const doc = env.doc;
  if (!doc?.addEventListener) return () => {};
  const win = env.win;
  const mac = /mac/i.test(String(win?.navigator?.platform ?? ""));
  const settings = () => env.settings?.() ?? {};
  const flag = (key) => (settings()[key] ?? true) !== false;
  const hotKey = (e) => (mac ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey);

  let down = null;
  let press = null;
  let busy = false;

  const toolIsSelection = (state) => {
    const tool = state?.activeTool?.type;
    return !tool || tool === "selection";
  };

  // { ed, el, links } when the event hit a linked shape; null otherwise.
  const hitLinked = (e) => {
    const ed = env.editor();
    if (!ed?.app) return null;
    const state = ed.app.state ?? {};
    if (!toolIsSelection(state) && !state.viewModeEnabled) return null;
    if (state.editingTextElement || state.newElement || state.multiElement) return null;
    const rect = e.target.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    const point = viewportToScene({ x: e.clientX, y: e.clientY, appState: { ...state, offsetLeft: rect.left, offsetTop: rect.top } });
    const elements = env.live(ed.app);
    const zoom = (typeof state.zoom === "number" ? state.zoom : state.zoom?.value) || 1;
    const found = topLinked(elementsAtPoint(elements, [point.x, point.y], 8 / zoom), elements);
    return found ? { ed, ...found } : null;
  };

  const go = (ref, mods, containerEl) => {
    const action = resolveLinkClick(mods, linkModsOf(settings()), { compass: !!compassApi(win) });
    const sidebar = action === "sidebar" || (action === "default" && sidebarDefault() && ref.kind !== "url");
    const compass = action === "compass";
    const result = openLinkRef(env, ref, { sidebar: sidebar && ref.kind !== "url", compass, containerEl });
    if (result === "missing") env.toast("That page was not found");
    else if (result === "failed") env.toast("Could not open that link", { kind: "error" });
  };
  const sidebarDefault = () => (settings().linkTarget ?? "main") === "sidebar";

  const open = async (hit, mods, containerEl) => {
    if (busy) return;
    if (hit.links.length === 1) return go(hit.links[0], mods, containerEl);
    busy = true;
    try {
      const hops = secondHopTitles(env, hit.links.map(hopQuery));
      const { items, lookup } = chooserItems(hit.links, hops);
      const chosen = await env.pick({ title: "Open link", items });
      const ref = chosen ? lookup.get(chosen.id) : null;
      if (ref) go(ref, mods, containerEl);
    } finally {
      busy = false;
    }
  };

  const modsOf = (e) => ({ shift: !!e.shiftKey, alt: !!e.altKey, meta: !!(e.metaKey || e.ctrlKey) });
  const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

  const cancelPress = () => {
    if (!press) return;
    try { win.clearTimeout(press.timer); } catch { /* already fired */ }
    press.drop();
    press = null;
  };

  const onDown = (e) => {
    if (!e.isTrusted) return;
    const touch = e.pointerType === "touch" || e.pointerType === "pen";
    down = null;
    if (touch) {
      cancelPress();
      if (!onCanvas(e.target) || !flag("linkLongPress")) return;
      const start = { x: e.clientX, y: e.clientY };
      const target = e.target;
      const mods = modsOf(e);
      const dropMove = env.listen(doc, "pointermove", (m) => {
        if (Math.hypot(m.clientX - start.x, m.clientY - start.y) > PRESS_SLOP_PX) cancelPress();
      }, true);
      const dropUp = env.listen(doc, "pointerup", cancelPress, true);
      const dropCancel = env.listen(doc, "pointercancel", cancelPress, true);
      const timer = win.setTimeout(() => {
        const mine = press;
        cancelPress();
        if (!mine) return;
        try {
          const hit = hitLinked({ target, clientX: start.x, clientY: start.y });
          if (hit) void open(hit, mods, target);
        } catch (error) { console.warn("[plexus] long press failed", error); }
      }, PRESS_MS);
      press = { timer, drop: () => { dropMove(); dropUp(); dropCancel(); } };
      return;
    }
    if ((e.button ?? 0) !== 0 || !hotKey(e) || !onCanvas(e.target) || !flag("linkCtrlClick")) return;
    down = { x: e.clientX, y: e.clientY };
  };

  const onUp = (e) => {
    const start = down;
    down = null;
    if (!start || !e.isTrusted || !hotKey(e) || !onCanvas(e.target)) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP_PX) return;
    try {
      const hit = hitLinked(e);
      if (!hit) return;
      swallow(e);
      void open(hit, modsOf(e), e.target);
    } catch (error) { console.warn("[plexus] link click failed", error); }
  };

  const onDouble = (e) => {
    if (!e.isTrusted || !onCanvas(e.target) || !flag("linkDblClick")) return;
    try {
      const ed = env.editor();
      if (!ed?.app?.state?.viewModeEnabled) return;
      const hit = hitLinked(e);
      if (!hit) return;
      swallow(e);
      void open(hit, modsOf(e), e.target);
    } catch (error) { console.warn("[plexus] link double-click failed", error); }
  };

  const drops = [
    env.listen(doc, "pointerdown", onDown, true),
    env.listen(doc, "pointerup", onUp, true),
    env.listen(doc, "dblclick", onDouble, true),
  ];
  return () => {
    cancelPress();
    down = null;
    for (const drop of drops.splice(0)) drop();
  };
}
