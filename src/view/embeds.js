import { embedAnchors, parseEmbedRef, TODAY_REF } from "../model/embeds.js";
import { matchesSpec, resolveKey } from "../model/keymap.js";
import { sceneToViewport } from "../model/scene.js";
import { subscribeViewport } from "../host/native.js";
import { taskParts } from "../model/mindmap.js";
import { attrRows } from "../model/page-card.js";
import { queryPageTitles } from "../model/query-live.js";
import { ALREADY_SHOWN, isDrawingString, nestGuard } from "../model/nesting.js";
import { defaultDepth, embedDepthOf, embedModeOf, missingLabel, openTarget, snippetLines, titleLine } from "../model/embed-modes.js";

export const EMBED_BLOCK_CAP = 30;
export const SCALE_MIN = 0.05;
export const SCALE_MAX = 20;
export const WATCH_CAP = 150;
const QUERY_WATCH_CAP = 16;
const NOT_FOUND_RETRIES = [300, 1000, 3000];
const HOUR_MS = 60 * 60 * 1000;
const KEYBOARD_LEAVES = new Set(["keyboard", "escape", "enter", "focus-lost"]);
const CHILD_DEPTH = 2;
const LEAVE_WAIT_MS = 300;
const SELECTION_RECHECK_MS = 100;
const QUIET_CAP_MS = 900;
const FOCUS_WAIT_MS = 300;
const REFOCUS_WINDOW_MS = 1200;
// Popups Roam opens from a block editor. Measured only for the [[ autocomplete so far; extend after the live menu survey.
export const ROAM_MENU_SELECTOR = ".rm-autocomplete__results, .bp3-popover, .bp3-menu, .bp3-overlay-open:not(.bp3-toast-container)";
const POPUP_HOST_SELECTOR = ".bp3-portal";
const MENU_KEYS = new Set(["Escape", "Enter", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
const KEY_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"];
const POINTER_ALWAYS = ["pointerdown", "mousedown", "dblclick", "wheel"];
const POINTER_GATED = ["pointerup", "mouseup", "click"];

// The overlay of the editor that is open now; the embed commands use it to measure a card. Null when none is mounted.
let activeOverlay = null;
export const activeEmbedOverlay = () => activeOverlay;

function within(node, root) {
  for (let n = node; n; n = n.parentNode ?? n.parentElement) if (n === root) return true;
  return false;
}

const swallow = (e) => { e.preventDefault?.(); e.stopImmediatePropagation?.(); };

// F2 on the container starts edit mode for a selected embed anchor. Swallows F2 only when it acts.
export function installEmbedF2({ containerEl, app, canEdit, onEdit, getOverrides }) {
  const handler = (e) => {
    const spec = resolveKey("edit-embed", typeof getOverrides === "function" ? getOverrides() : null);
    if (!spec || e.repeat || e.isComposing || e.keyCode === 229 || e.target !== containerEl || !matchesSpec(e, spec)) return;
    const st = app?.state || {};
    if (st.editingTextElement || st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return;
    let ok = false;
    try { ok = !!canEdit(); } catch { ok = false; }
    if (!ok) return;
    swallow(e);
    Promise.resolve().then(onEdit).catch((error) => console.warn("[plexus] edit embed failed", error));
  };
  containerEl.addEventListener("keydown", handler, true);
  return () => containerEl.removeEventListener("keydown", handler, true);
}

// Enter, or a double-click, on a selected card that shows a nested drawing opens that drawing. nestedUid() returns the
// drawing's uid when the one selected card is such a card, else null; the key and click go on untouched otherwise.
export function installNestedOpen({ containerEl, app, nestedUid, open }) {
  if (!containerEl?.addEventListener) return () => {};
  const idle = () => {
    const st = app?.state || {};
    return !(st.editingTextElement || st.openDialog || st.openMenu || st.openPopup || st.contextMenu);
  };
  const target = () => { try { return idle() ? nestedUid() : null; } catch { return null; } };
  const go = (e, uid) => {
    swallow(e);
    Promise.resolve().then(() => open(uid)).catch((error) => console.warn("[plexus] open nested drawing failed", error));
  };
  const onKey = (e) => {
    if (e.key !== "Enter" || e.repeat || e.isComposing || e.keyCode === 229) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target !== containerEl) return;
    const uid = target();
    if (uid) go(e, uid);
  };
  const onDouble = (e) => {
    if (String(e.target?.tagName ?? "").toUpperCase() !== "CANVAS") return;
    const uid = target();
    if (uid) go(e, uid);
  };
  containerEl.addEventListener("keydown", onKey, true);
  containerEl.addEventListener("dblclick", onDouble, true);
  return () => {
    containerEl.removeEventListener("keydown", onKey, true);
    containerEl.removeEventListener("dblclick", onDouble, true);
  };
}

// Screen placement of an anchor: top-left corner after rotation about the element center, zoom, and a clip inset
// (local px, pre-transform) against the container rect. Rotated anchors skip the clip.
export function embedPlacement(el, appState, containerRect) {
  const zoom = appState?.zoom?.value || 1;
  const angle = Number(el.angle) || 0;
  let sx = el.x;
  let sy = el.y;
  if (angle) {
    const cx = el.x + el.width / 2;
    const cy = el.y + el.height / 2;
    const dx = -el.width / 2;
    const dy = -el.height / 2;
    sx = cx + dx * Math.cos(angle) - dy * Math.sin(angle);
    sy = cy + dx * Math.sin(angle) + dy * Math.cos(angle);
  }
  const p = sceneToViewport({ x: sx, y: sy, appState });
  const transform = `translate(${p.x}px, ${p.y}px) scale(${zoom}) rotate(${angle}rad)`;
  let clip = null;
  let hidden = false;
  if (!angle && containerRect) {
    const right = p.x + el.width * zoom;
    const bottom = p.y + el.height * zoom;
    if (right <= containerRect.left || bottom <= containerRect.top || p.x >= containerRect.right || p.y >= containerRect.bottom) {
      hidden = true;
    } else {
      const inset = [
        (containerRect.top - p.y) / zoom,
        (right - containerRect.right) / zoom,
        (bottom - containerRect.bottom) / zoom,
        (containerRect.left - p.x) / zoom,
      ].map((v) => Math.max(0, v));
      if (inset.some((v) => v > 0)) clip = `inset(${inset.map((v) => `${v}px`).join(" ")})`;
    }
  }
  return { transform, clip, hidden, width: el.width, height: el.height };
}

// Read-only overlay of Roam blocks over their Excalidraw anchors. Lives only while an editor is mounted.
export function createEmbedOverlay({
  doc,
  api = globalThis.roamAlphaAPI,
  host,
  app,
  containerEl,
  zIndex = 1000,
  subscribe = subscribeViewport,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  waitQuiet = null,
  now = () => new Date(),
  setTimeout: setTimer = globalThis.setTimeout,
  clearTimeout: clearTimer = globalThis.clearTimeout,
  toast = () => {},
  onStateChange = () => {},
  onLoaded = () => {},
  onToggleTask = null,
  onAttrEdit = null,
  onOpen = null,
  onRelink = null,
  menuSelector = ROAM_MENU_SELECTOR,
  drawingUid = null,
  nestedOf = null,
}) {
  const view = doc.defaultView;
  const portals = new Map();
  const watches = new Map();
  const dirty = new Set();
  let raf = null;
  let disposed = false;
  let unsubscribe = null;
  let session = null;
  let disposePromise = null;
  let midnightTimer = null;
  let visListening = false;
  let watchCapLogged = false;
  let queryCapLogged = false;
  let queryWatchCount = 0;

  const requestFrame = (cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16));
  const cancelFrame = (id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id));

  const unmountHosts = (portal) => {
    for (const el of portal.hosts) {
      try { api?.ui?.components?.unmountNode?.({ el }); } catch (error) { console.warn("[plexus] unmount failed", error); }
      el.remove?.();
    }
    portal.hosts.clear();
  };

  const renderInto = (portal, parent, string, className) => {
    const el = doc.createElement("div");
    el.className = className;
    parent.append(el);
    portal.hosts.add(el);
    try {
      api.ui.components.renderString({ el, string });
    } catch (error) {
      console.warn("[plexus] embed render failed", error);
      el.textContent = string;
    }
    return el;
  };

  const listen = (el, type, fn) => { el.addEventListener?.(type, fn); };

  const plexusMeta = (el) => {
    const liveQuery = typeof el?.customData?.plexus?.liveQuery === "string" ? el.customData.plexus.liveQuery : "";
    const raw = el?.customData?.plexus?.attrs;
    const attrs = Array.isArray(raw) ? raw.filter((name) => typeof name === "string" && name) : [];
    // embedScale (content zoom) and reloads (a counter) are written by the "Embed at 100%", "Embed details" and "Reload embed" commands.
    const factor = Number(el?.customData?.plexus?.embedScale);
    const scale = Number.isFinite(factor) && factor >= SCALE_MIN && factor <= SCALE_MAX ? factor : 1;
    const count = el?.customData?.plexus?.reloads;
    const reloads = Number.isInteger(count) && count > 0 ? count : 0;
    return { liveQuery, attrs, scale, reloads, mode: embedModeOf(el), depth: embedDepthOf(el) };
  };

  // The content of a card is laid out 1/scale times wider and drawn scale times smaller (or larger), so "100%" shows
  // it at its natural size. The title keeps its size, and an editing card is never scaled.
  const applyScale = (portal) => {
    const st = portal.body?.style;
    if (!st) return;
    if (portal.scale === 1 || portal.editing) {
      st.transform = "";
      st.transformOrigin = "";
      st.width = "";
      return;
    }
    st.transformOrigin = "0 0";
    st.transform = `scale(${portal.scale})`;
    st.width = `${100 / portal.scale}%`;
  };

  const sameAttrs = (a, b) => a.length === b.length && a.every((name, i) => name === b[i]);

  function releaseQueryWatches(portal) {
    const list = portal.queryWatches || [];
    portal.queryWatches = [];
    for (const off of list) {
      queryWatchCount = Math.max(0, queryWatchCount - 1);
      try { off(); } catch (error) { console.warn("[plexus] query unwatch failed", error); }
    }
  }

  function watchQueryPages(portal) {
    const key = queryPageTitles(portal.liveQuery).join("\n");
    if (portal.queryKey === key) return;
    releaseQueryWatches(portal);
    portal.queryKey = key;
    if (!key || typeof host.pageUidByTitle !== "function" || typeof host.watchPageRefs !== "function") return;
    for (const title of key.split("\n")) {
      if (queryWatchCount >= QUERY_WATCH_CAP) {
        if (!queryCapLogged) { queryCapLogged = true; console.warn(`[plexus] query watch cap ${QUERY_WATCH_CAP} reached`); }
        break;
      }
      let uid = null;
      try { uid = host.pageUidByTitle(title); } catch { uid = null; }
      if (!uid) continue;
      let dispose = null;
      try {
        dispose = host.watchPageRefs(uid, () => { dirty.add(portal); schedule(); });
      } catch (error) {
        console.warn("[plexus] query watch failed", error);
        continue;
      }
      if (typeof dispose !== "function") continue;
      portal.queryWatches.push(dispose);
      queryWatchCount += 1;
    }
  }

  const paintQuery = (portal) => {
    unmountHosts(portal);
    portal.body.textContent = "";
    portal.root.className = "plexus-portal plexus-embed";
    portal.open.hidden = true;
    portal.title.textContent = "Query";
    const q = portal.liveQuery || "";
    if (!q) {
      const empty = doc.createElement("div");
      empty.className = "plexus-embed-empty";
      empty.textContent = "No query";
      portal.body.append(empty);
      return;
    }
    renderInto(portal, portal.body, q, "plexus-embed-block");
    if (!queryPageTitles(q).length) {
      const note = doc.createElement("div");
      note.className = "plexus-embed-empty";
      note.textContent = "No page to watch";
      portal.body.append(note);
    }
  };

  const paintTask = (portal, content, task) => {
    const box = doc.createElement("input");
    box.type = "checkbox";
    box.className = "plexus-task-check";
    box.checked = task.state === "DONE";
    listen(box, "pointerdown", (event) => event.stopPropagation?.());
    listen(box, "click", (event) => {
      event.stopPropagation?.();
      const want = box.checked;
      Promise.resolve(onToggleTask(content.uid)).then((next) => {
        if (!next) box.checked = !want;
      }).catch((error) => {
        box.checked = !want;
        console.warn("[plexus] task toggle failed", error);
      });
    });
    portal.body.append(box);
    renderInto(portal, portal.body, task.rest || "", "plexus-embed-block");
  };

  const paintAttrs = (portal, content) => {
    for (const row of attrRows(content.children, portal.attrs)) {
      const line = doc.createElement("div");
      line.className = "plexus-attr-row";
      const lab = doc.createElement("span");
      lab.className = "plexus-attr-name";
      lab.textContent = row.name;
      line.append(lab);
      if (row.editable && typeof onAttrEdit === "function") {
        const input = doc.createElement("input");
        input.className = "plexus-attr-value";
        input.value = row.value;
        listen(input, "pointerdown", (event) => event.stopPropagation?.());
        listen(input, "keydown", (event) => {
          event.stopPropagation?.();
          if (event.key !== "Enter") return;
          event.preventDefault?.();
          Promise.resolve(onAttrEdit({ pageUid: content.uid, name: row.name, value: input.value, uid: row.uid })).catch((error) => console.warn("[plexus] attribute edit failed", error));
        });
        line.append(input);
      } else {
        const span = doc.createElement("span");
        span.className = "plexus-attr-value plexus-attr-locked";
        span.textContent = row.value;
        line.append(span);
      }
      portal.body.append(line);
    }
  };

  // A block or page that is gone: a muted card with a button that points the embed at another block or page.
  const paintMissing = (portal) => {
    portal.root.className = "plexus-portal plexus-embed plexus-embed--missing";
    if (typeof onRelink !== "function") return;
    const button = doc.createElement("button");
    button.className = "plexus-embed-relink";
    button.textContent = "Re-link";
    listen(button, "pointerdown", (event) => event.stopPropagation?.());
    listen(button, "click", (event) => {
      event.stopPropagation?.();
      try { onRelink({ anchorId: portal.id, ref: portal.ref }); } catch (error) { console.warn("[plexus] re-link failed", error); }
    });
    portal.body.append(button);
  };

  // "title" and "snippet" modes: plain text, no children, nothing editable.
  const paintCompact = (portal, content, today) => {
    const compact = portal.mode === "title";
    portal.root.className = `plexus-portal plexus-embed plexus-embed--${portal.mode}`;
    if (compact && !today) portal.title.textContent = titleLine(content);
    if (compact) return;
    for (const text of snippetLines(content)) {
      const line = doc.createElement("div");
      line.className = "plexus-embed-line";
      line.textContent = text;
      portal.body.append(line);
    }
  };

  const paint = (portal, content, today = null) => {
    unmountHosts(portal);
    portal.body.textContent = "";
    portal.root.className = "plexus-portal plexus-embed";
    portal.open.hidden = true;
    if (today) {
      portal.title.textContent = `Today · ${today.title || ""}`;
      if (!content) {
        const empty = doc.createElement("div");
        empty.className = "plexus-embed-empty";
        empty.textContent = "No notes yet";
        portal.body.append(empty);
        return;
      }
    } else {
      portal.title.textContent = content ? (content.kind === "page" ? content.title : content.pageTitle) || "" : missingLabel(portal.ref);
    }
    if (!content) {
      if (!today) paintMissing(portal);
      return;
    }
    portal.open.hidden = typeof onOpen !== "function" || (!!today && !today.title);
    if (portal.mode !== "full") {
      paintCompact(portal, content, today);
      return;
    }
    // A drawing inside a drawing is never drawn twice: a small card stands in for one that loops back or sits too deep.
    if (!today && content.kind !== "page" && drawingUid && isDrawingString(content.string)) {
      let guard = { ok: true };
      try { guard = nestGuard(drawingUid, content.uid ?? parseEmbedRef(portal.ref)?.uid, nestedOf); } catch (error) { console.warn("[plexus] nesting check failed", error); }
      if (!guard.ok) {
        portal.root.className = "plexus-portal plexus-embed plexus-embed--shown";
        const card = doc.createElement("div");
        card.className = "plexus-embed-empty plexus-embed-shown";
        card.textContent = guard.label || ALREADY_SHOWN;
        portal.body.append(card);
        return;
      }
    }
    if (!today && content.kind === "page" && portal.attrs?.length) {
      paintAttrs(portal, content);
      return;
    }
    let budget = EMBED_BLOCK_CAP;
    const task = !today && content.kind !== "page" ? taskParts(content.string) : null;
    if (task?.state && typeof onToggleTask === "function") {
      portal.root.className = "plexus-portal plexus-embed plexus-embed--task";
      paintTask(portal, content, task);
      budget -= 1;
    } else if (content.kind !== "page" && content.string) {
      renderInto(portal, portal.body, content.string, "plexus-embed-block");
      budget -= 1;
    }
    const walk = (children, depth, parent) => {
      for (const child of children || []) {
        if (budget <= 0) return;
        budget -= 1;
        const row = doc.createElement("div");
        row.className = "plexus-embed-child";
        parent.append(row);
        portal.hosts.add(row);
        renderInto(portal, row, child.string ?? "", "plexus-embed-block");
        if (depth < maxDepth) walk(child.children, depth + 1, row);
      }
    };
    const maxDepth = portal.depth ?? (content.kind === "page" ? defaultDepth("page") : CHILD_DEPTH);
    walk(content.children, 1, portal.body);
  };

  // Cards that ask for more than the usual levels watch a deeper pattern, so they get their own watch.
  const watchKeyOf = (portal, uid) => (portal.mode === "full" && portal.depth > 2 ? `${uid}#${portal.depth}` : uid);

  const watchUid = (portal, uid) => {
    const key = watchKeyOf(portal, uid);
    if (!uid || !host.watchEmbed || (portal.uid === uid && portal.watchKey === key)) return;
    releaseWatch(portal);
    portal.uid = uid;
    portal.watchKey = key;
    let entry = watches.get(key);
    if (!entry && watches.size >= WATCH_CAP) {
      if (!watchCapLogged) { watchCapLogged = true; console.warn(`[plexus] embed watch cap ${WATCH_CAP} reached; further embeds render once`); }
      return;
    }
    if (!entry) {
      entry = { portals: new Set(), dispose: null };
      const onChange = () => {
        for (const p of entry.portals) dirty.add(p);
        schedule();
      };
      entry.dispose = key === uid ? host.watchEmbed(uid, onChange) : host.watchEmbed(uid, onChange, { depth: portal.depth });
      watches.set(key, entry);
    }
    entry.portals.add(portal);
  };

  function releaseWatch(portal) {
    const key = portal.watchKey ?? portal.uid;
    portal.uid = null;
    portal.watchKey = null;
    const entry = key ? watches.get(key) : null;
    if (!entry) return;
    entry.portals.delete(portal);
    if (entry.portals.size) return;
    watches.delete(key);
    try { entry.dispose?.(); } catch (error) { console.warn("[plexus] unwatch failed", error); }
  }

  const todayTitle = () => {
    try {
      const t = api?.util?.dateToPageTitle?.(now());
      return typeof t === "string" && t ? t : null;
    } catch (error) {
      console.warn("[plexus] today title failed", error);
      return null;
    }
  };

  const pullOnce = async (ref, portal) => {
    try {
      const deeper = portal?.mode === "full" && portal.depth != null;
      return await (deeper ? host.pullEmbedContent(ref, { depth: portal.depth }) : host.pullEmbedContent(ref));
    } catch (error) {
      console.warn("[plexus] embed pull failed", error);
      return null;
    }
  };

  const load = async (portal) => {
    if (portal.editing) { portal.stale = true; return; }
    const gen = ++portal.gen;
    const parsed = parseEmbedRef(portal.ref);
    if (parsed?.kind === "query") {
      if (disposed || portal.dead || gen !== portal.gen) return;
      paintQuery(portal);
      portal.painted = true;
      watchQueryPages(portal);
      releaseWatch(portal);
      try { onLoaded({ anchorId: portal.id, ref: portal.ref, content: { kind: "query", string: portal.liveQuery || "", title: "", children: [] } }); } catch (error) { console.warn("[plexus] onLoaded failed", error); }
      return;
    }
    releaseQueryWatches(portal);
    portal.queryKey = "";
    const isToday = parsed?.kind === "today";
    let ref = portal.ref;
    let today = null;
    if (isToday) {
      const title = todayTitle();
      today = { title };
      ref = title ? `[[${title}]]` : null;
      // Re-resolving to another day releases the old page's watch first.
      if (portal.todayTitle !== title) releaseWatch(portal);
      portal.todayTitle = title;
    }
    let content = ref ? await pullOnce(ref, portal) : null;
    if (!content && !isToday && parsed?.kind === "page") {
      // A page that was just created may not be pullable yet.
      for (const ms of NOT_FOUND_RETRIES) {
        await sleep(ms);
        if (disposed || portal.dead || gen !== portal.gen) return;
        content = await pullOnce(ref, portal);
        if (content) break;
      }
    }
    if (disposed || portal.dead || gen !== portal.gen) return;
    portal.missing = isToday && !content;
    paint(portal, content, today);
    portal.painted = true;
    const uid = content?.uid ?? parsed?.uid;
    if (uid) watchUid(portal, uid);
    else if (isToday) releaseWatch(portal);
    try { onLoaded({ anchorId: portal.id, ref: portal.ref, content }); } catch (error) { console.warn("[plexus] onLoaded failed", error); }
  };

  // ---- today embeds: re-resolve at local midnight ----

  const hasToday = () => {
    for (const portal of portals.values()) if (!portal.dead && parseEmbedRef(portal.ref)?.kind === "today") return true;
    return false;
  };

  const recheckToday = () => {
    if (disposed) return;
    const title = todayTitle();
    for (const portal of portals.values()) {
      if (portal.dead || parseEmbedRef(portal.ref)?.kind !== "today") continue;
      if (portal.todayTitle !== title || portal.missing) void load(portal);
    }
  };

  const onVisibility = () => { recheckToday(); armMidnight(); };

  function armMidnight() {
    const need = !disposed && hasToday();
    if (!need && midnightTimer != null) { clearTimer(midnightTimer); midnightTimer = null; }
    if (need && !visListening && typeof doc.addEventListener === "function") {
      doc.addEventListener("visibilitychange", onVisibility);
      visListening = true;
    } else if (!need && visListening) {
      doc.removeEventListener?.("visibilitychange", onVisibility);
      visListening = false;
    }
    if (!need || midnightTimer != null) return;
    const d = now();
    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const delay = Math.max(1000, Math.min(HOUR_MS, midnight - d.getTime()));
    midnightTimer = setTimer(() => { midnightTimer = null; recheckToday(); armMidnight(); }, delay);
  }

  // The overlay follows the editor's theme, not Roam's.
  const applyTheme = (portal) => {
    const theme = app.state?.theme === "dark" ? "dark" : "light";
    if (portal.theme === theme) return;
    portal.theme = theme;
    portal.root.setAttribute?.("data-theme", theme);
  };

  const create = (el) => {
    const root = doc.createElement("div");
    root.className = "plexus-portal plexus-embed";
    root.setAttribute?.("aria-hidden", "true");
    root.style.zIndex = String(zIndex);
    const title = doc.createElement("div");
    title.className = "plexus-embed-title";
    const body = doc.createElement("div");
    body.className = "plexus-embed-body";
    const open = doc.createElement("button");
    open.className = "plexus-embed-open";
    open.textContent = "\u2197";
    open.setAttribute?.("title", "Open (Shift: sidebar)");
    open.setAttribute?.("aria-label", "Open");
    open.hidden = true;
    root.append(title, body, open);
    doc.body.append(root);
    const meta = plexusMeta(el);
    const portal = { id: el.id, root, title, body, open, mode: meta.mode, depth: meta.depth, painted: false, watchKey: null, hosts: new Set(), ref: el.customData.plexus.embed, uid: null, gen: 0, dead: false, theme: null, editing: false, stale: false, removing: false, session: null, todayTitle: null, missing: false, liveQuery: meta.liveQuery, attrs: meta.attrs, queryWatches: [], queryKey: "", scale: meta.scale, reloads: meta.reloads };
    listen(open, "pointerdown", (event) => event.stopPropagation?.());
    listen(open, "click", (event) => {
      event.stopPropagation?.();
      const target = openTarget(portal.ref, portal.todayTitle);
      if (typeof onOpen !== "function" || !target) return;
      try { onOpen({ anchorId: portal.id, ref: portal.ref, target, sidebar: !!event.shiftKey }); } catch (error) { console.warn("[plexus] open failed", error); }
    });
    applyScale(portal);
    applyTheme(portal);
    portals.set(el.id, portal);
    void load(portal);
    return portal;
  };

  const remove = (id) => {
    const portal = portals.get(id);
    if (!portal) return;
    if (portal.session) {
      // An anchor that vanishes mid-edit (undo, remote change) leaves edit mode first, never unmounts under the editor.
      if (portal.removing) return;
      portal.removing = true;
      void leave("removed").then(() => { if (portals.get(id) === portal) remove(id); });
      return;
    }
    portals.delete(id);
    portal.dead = true;
    dirty.delete(portal);
    releaseWatch(portal);
    releaseQueryWatches(portal);
    portal.queryKey = "";
    unmountHosts(portal);
    portal.root.remove();
    armMidnight();
  };

  let lastNonce;
  const sync = () => {
    // Nothing mounted and the scene has not changed since the last scan: a pure pan/zoom needs no work.
    const nonce = app.scene?.getSceneNonce?.();
    if (!portals.size && nonce !== undefined && nonce === lastNonce) return;
    lastNonce = nonce;
    const anchors = embedAnchors(app.getSceneElementsIncludingDeleted?.() ?? app.getSceneElements?.() ?? []);
    const ids = new Set(anchors.map((el) => el.id));
    for (const id of [...portals.keys()]) if (!ids.has(id)) remove(id);
    if (!anchors.length) { armMidnight(); return; }
    const containerRect = containerEl.getBoundingClientRect();
    for (const el of anchors) {
      let portal = portals.get(el.id);
      const ref = el.customData.plexus.embed;
      const meta = plexusMeta(el);
      let refChanged = false;
      if (portal && portal.scale !== meta.scale) {
        portal.scale = meta.scale;
        applyScale(portal);
      }
      if (portal && (portal.mode !== meta.mode || portal.depth !== meta.depth)) {
        portal.mode = meta.mode;
        portal.depth = meta.depth;
        portal.painted = false;
        if (portal.editing) portal.stale = true;
        else void load(portal);
      }
      if (portal && portal.reloads !== meta.reloads) {
        portal.reloads = meta.reloads;
        if (portal.editing) portal.stale = true;
        else if (portal.ref === ref) void load(portal);
      }
      if (portal && portal.ref !== ref) {
        refChanged = true;
        portal.ref = ref;
        portal.liveQuery = meta.liveQuery;
        portal.attrs = meta.attrs;
        if (!portal.editing) releaseWatch(portal);
        void load(portal);
      }
      if (!portal) portal = create(el);
      else if (!refChanged) {
        if (portal.liveQuery !== meta.liveQuery || !sameAttrs(portal.attrs || [], meta.attrs)) {
          portal.liveQuery = meta.liveQuery;
          portal.attrs = meta.attrs;
          if (!portal.editing) void load(portal);
        }
      }
      const place = embedPlacement(el, app.state, containerRect);
      if (portal.editing) {
        const s = portal.session;
        if (s && s.phase !== "leaving") {
          if (place.hidden) void leave("hidden");
          else placeEditing(portal, el);
        }
        applyTheme(portal);
        continue;
      }
      const s = portal.root.style;
      s.width = `${place.width}px`;
      s.height = `${place.height}px`;
      s.transform = place.transform;
      s.clipPath = place.clip || "";
      s.display = place.hidden ? "none" : "";
      applyTheme(portal);
    }
    armMidnight();
  };

  function schedule() {
    if (disposed || raf != null) return;
    raf = requestFrame(() => {
      raf = null;
      if (disposed) return;
      try {
        for (const portal of [...dirty]) {
          dirty.delete(portal);
          if (portal.editing) portal.stale = true;
          else if (!portal.dead) void load(portal);
        }
        sync();
      } catch (error) {
        console.warn("[plexus] embed reposition failed", error);
      }
    });
  }

  // ---- edit mode: one live Roam block editor over one anchor ----

  const notify = () => { try { onStateChange(); } catch (error) { console.warn("[plexus] state listener failed", error); } };

  const anchorOf = (id) => embedAnchors(app.getSceneElementsIncludingDeleted?.() ?? app.getSceneElements?.() ?? []).find((el) => el.id === id) ?? null;

  const updateSelection = (ids, groups) => {
    try { app.updateScene({ appState: { selectedElementIds: ids, selectedGroupIds: groups } }); } catch (error) { console.warn("[plexus] selection update failed", error); }
  };

  function placeEditing(portal, el) {
    const p = sceneToViewport({ x: el.x, y: el.y, appState: app.state });
    portal.root.style.left = `${p.x}px`;
    portal.root.style.top = `${p.y}px`;
  }

  function applyEditGeometry(portal, el) {
    const zoom = app.state?.zoom?.value || 1;
    const rect = containerEl.getBoundingClientRect();
    const cw = rect.width ?? (rect.right - rect.left);
    const s = portal.root.style;
    s.transform = "";
    s.clipPath = "";
    s.display = "";
    s.width = `${Math.min(Math.max(el.width * zoom, 320), cw > 0 ? cw : Infinity)}px`;
    s.height = "auto";
    s.minHeight = `${el.height * zoom}px`;
    s.pointerEvents = "auto";
    s.zIndex = String(zIndex + 2);
    placeEditing(portal, el);
  }

  const defaultQuiet = (el) => new Promise((resolve) => {
    const MO = view?.MutationObserver ?? globalThis.MutationObserver;
    let frames = 0;
    let done = false;
    let mo = null;
    let cap = null;
    const finish = () => {
      if (done) return;
      done = true;
      try { mo?.disconnect(); } catch { /* already gone */ }
      clearTimeout(cap);
      resolve();
    };
    cap = setTimeout(finish, QUIET_CAP_MS);
    if (typeof MO === "function") {
      mo = new MO(() => { frames = 0; });
      mo.observe(el, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    const tick = () => {
      if (done) return;
      frames += 1;
      if (frames >= 2) finish();
      else requestFrame(tick);
    };
    requestFrame(tick);
  });

  const rootInputOf = (s) => {
    const list = s.inner.querySelectorAll?.(".rm-block__input");
    if (!list) return null;
    return [...list].find((n) => String(n.id ?? "").endsWith(s.uid)) ?? null;
  };
  const isRootTextarea = (s, t) => !!t && t.tagName === "TEXTAREA" && within(t, s.inner) && String(t.id ?? "").endsWith(s.uid);
  const rootTextarea = (s) => {
    const list = s.inner.querySelectorAll?.("textarea");
    return list ? [...list].find((t) => isRootTextarea(s, t)) ?? null : null;
  };
  const caretToEnd = (ta) => {
    const n = String(ta.value ?? "").length;
    if (typeof ta.setSelectionRange === "function") ta.setSelectionRange(n, n);
    else { ta.selectionStart = n; ta.selectionEnd = n; }
  };

  function clickRoot(s) {
    const input = rootInputOf(s);
    if (!input) return false;
    const Mouse = view?.MouseEvent ?? globalThis.MouseEvent;
    for (const type of ["mousedown", "mouseup", "click"]) {
      input.dispatchEvent(new Mouse(type, { bubbles: true, cancelable: true, view }));
    }
    return true;
  }

  const focusedRoot = (s) => (isRootTextarea(s, doc.activeElement) ? doc.activeElement : null);

  async function focusRoot(s) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (s.phase !== "entering") return false;
      clickRoot(s);
      const end = Date.now() + FOCUS_WAIT_MS;
      for (;;) {
        const ta = focusedRoot(s);
        if (ta) { caretToEnd(ta); return true; }
        if (Date.now() >= end) break;
        await sleep(25);
        if (s.phase !== "entering") return false;
      }
    }
    return false;
  }

  function installGlobals(s) {
    const { portal } = s;
    const onKey = (e) => {
      if ((s.phase !== "active" && s.phase !== "entering") || e.isComposing || e.keyCode === 229) return;
      const t = e.target;
      if (s.phase === "entering") {
        // The editor is still mounting: Esc cancels, and keys outside the overlay must not reach Excalidraw's hotkeys.
        if (within(t, portal.root) || t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`)) return;
        swallow(e);
        if (e.key === "Escape") void leave("escape");
        return;
      }
      if (!within(t, portal.root)) {
        if (t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`)) return;
        // Focus fell to body (late hydration): keep the key away from Excalidraw and take focus back.
        swallow(e);
        const ta = rootTextarea(s);
        if (ta) {
          try { ta.focus?.({ preventScroll: true }); caretToEnd(ta); } catch (error) { console.warn("[plexus] refocus failed", error); }
        } else if (Date.now() - s.clickedAt > REFOCUS_WINDOW_MS) void leave("focus-lost");
        else clickRoot(s);
        return;
      }
      const menuOpen = !!doc.querySelector?.(menuSelector);
      if (e.key === "Escape") {
        if (menuOpen) return;
        swallow(e);
        void leave("escape");
        return;
      }
      if (!t || t.tagName !== "TEXTAREA") return;
      const start = t.selectionStart;
      const end = t.selectionEnd;
      const len = String(t.value ?? "").length;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && (e.code === "KeyA" || String(e.key).toLowerCase() === "a") && start === 0 && end === len) {
        swallow(e);
        return;
      }
      const key = e.key;
      // Block selection would leave the mount from any textarea in it, child blocks included.
      if (!menuOpen && ((key === "ArrowUp" && e.shiftKey && !e.altKey && !mod && start === 0) || (key === "ArrowDown" && e.shiftKey && !e.altKey && !mod && end === len))) { swallow(e); return; }
      if (menuOpen || !isRootTextarea(s, t)) return;
      if (key === "Enter" && !e.shiftKey && !mod && !e.altKey) { swallow(e); void leave("enter"); return; }
      const arrow = key === "ArrowUp" || key === "ArrowDown";
      if (key === "Tab"
        || (key === "Backspace" && start === 0 && end === 0)
        || (key === "Delete" && start === len && end === len)
        || (arrow && e.shiftKey && (e.altKey || mod))
        || (key === "ArrowUp" && e.shiftKey && start === 0)
        || (key === "ArrowDown" && e.shiftKey && end === len)) swallow(e);
    };
    const onDown = (e) => {
      if (s.phase !== "active" && s.phase !== "entering") return;
      const t = e.target;
      if (within(t, portal.root) || t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`)) return;
      void leave("pointer");
    };
    const onUp = () => { s.downInside = false; };
    view.addEventListener("keydown", onKey, true);
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("pointerup", onUp);
    s.globalOffs.push(
      () => view.removeEventListener("keydown", onKey, true),
      () => doc.removeEventListener("pointerdown", onDown, true),
      () => doc.removeEventListener("pointerup", onUp),
    );
  }

  function installStoppers(s) {
    const root = s.portal.root;
    const stop = (e) => e.stopPropagation();
    const on = (list, type, fn) => {
      root.addEventListener(type, fn);
      list.push(() => root.removeEventListener(type, fn));
    };
    // Roam handles its autocomplete navigation keys at document level, so while
    // a menu is open those keys must bubble; Excalidraw's selection is cleared
    // in edit mode, so its document handlers ignore them.
    const stopKey = (e) => {
      if (MENU_KEYS.has(e.key) && doc.querySelector?.(menuSelector)) return;
      e.stopPropagation();
    };
    for (const type of KEY_EVENTS) on(s.keyOffs, type, type === "keydown" || type === "keyup" ? stopKey : stop);
    for (const type of POINTER_ALWAYS) {
      on(s.pointerOffs, type, (e) => {
        if (type === "pointerdown" || type === "mousedown") s.downInside = true;
        e.stopPropagation();
      });
    }
    // A canvas drag released over the overlay must still reach Excalidraw's document pointerup.
    for (const type of POINTER_GATED) {
      on(s.pointerOffs, type, (e) => {
        if (s.downInside) e.stopPropagation();
        if (type === "click") s.downInside = false;
      });
    }
  }

  async function edit(id, { onLeave = null } = {}) {
    if (disposed) return false;
    if (session) {
      if (session.phase !== "leaving") return false;
      await session.leavePromise;
      if (disposed || session) return false;
    }
    const portal = portals.get(id);
    const target = portal && !portal.dead ? parseEmbedRef(portal.ref) : null;
    const anchor = target?.kind === "block" ? anchorOf(id) : null;
    if (!anchor) return false;
    const s = {
      id, portal, uid: target.uid, inner: doc.createElement("div"), phase: "entering", clickedAt: 0,
      leavePromise: null, keyOffs: [], pointerOffs: [], globalOffs: [], downInside: false, prev: null, onLeave,
    };
    session = s;
    portal.session = s;
    portal.editing = true;
    applyScale(portal);
    portal.gen += 1;
    dirty.delete(portal);
    notify();
    installStoppers(s);
    installGlobals(s);
    s.prev = { ids: { ...(app.state?.selectedElementIds || {}) }, groups: { ...(app.state?.selectedGroupIds || {}) } };
    updateSelection({}, {});
    unmountHosts(portal);
    portal.body.textContent = "";
    s.inner.className = "plexus-embed-editor";
    portal.body.append(s.inner);
    portal.root.className = "plexus-portal plexus-embed plexus-embed--editing";
    portal.root.removeAttribute?.("aria-hidden");
    applyEditGeometry(portal, anchor);
    try {
      api.ui.components.renderBlock({ uid: s.uid, el: s.inner });
    } catch (error) {
      console.warn("[plexus] editable embed render failed", error);
      toast("Could not open the block editor");
      await leave("error");
      return false;
    }
    await (waitQuiet ?? defaultQuiet)(s.inner);
    if (s.phase !== "entering") return false;
    if (!(await focusRoot(s))) {
      if (s.phase === "entering") {
        toast("Could not open the block editor");
        await leave("error");
      }
      return false;
    }
    s.clickedAt = Date.now();
    s.phase = "active";
    notify();
    return true;
  }

  function leave(trigger = "api") {
    const s = session;
    if (!s) return Promise.resolve();
    if (s.leavePromise) return s.leavePromise;
    s.phase = "leaving";
    s.leavePromise = runLeave(s, trigger);
    return s.leavePromise;
  }

  async function ownsSelection(s) {
    try {
      const get = api?.ui?.multiselect?.getSelected;
      if (typeof get !== "function") return false;
      const list = await get.call(api.ui.multiselect);
      const prefix = `render-block-path-${s.uid}`;
      return Array.isArray(list) && list.some((x) => String(x?.["window-id"] ?? "").startsWith(prefix));
    } catch (error) {
      console.warn("[plexus] selection read failed", error);
      return false;
    }
  }

  async function clearMountSelection(s) {
    if (!(await ownsSelection(s))) return;
    dispatchEscape();
    await sleep(SELECTION_RECHECK_MS);
    if (await ownsSelection(s)) dispatchEscape();
  }

  function dispatchEscape() {
    try {
      const View = doc.defaultView;
      const Ctor = View?.KeyboardEvent ?? globalThis.KeyboardEvent;
      doc.dispatchEvent(new Ctor("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
    } catch (error) {
      console.warn("[plexus] selection clear failed", error);
    }
  }

  async function runLeave(s, trigger) {
    const { portal, inner } = s;
    // 1. no more pointer traffic, no more window/document capture listeners
    for (const off of s.globalOffs.splice(0)) off();
    for (const off of s.pointerOffs.splice(0)) off();
    portal.root.style.pointerEvents = "none";
    notify();
    // 2. blur
    const active = doc.activeElement;
    if (active && within(active, inner)) { try { active.blur?.(); } catch (error) { console.warn("[plexus] blur failed", error); } }
    // 3. keys must reach Excalidraw, not body
    const keyboard = KEYBOARD_LEAVES.has(trigger);
    if (keyboard) { try { containerEl.focus?.({ preventScroll: true }); } catch (error) { console.warn("[plexus] container focus failed", error); } }
    // 4. let Roam save
    await sleep(LEAVE_WAIT_MS);
    // 5. unmount
    try { api?.ui?.components?.unmountNode?.({ el: inner }); } catch (error) { console.warn("[plexus] unmount failed", error); }
    inner.remove?.();
    if (typeof s.onLeave === "function") {
      try {
        Promise.resolve(s.onLeave({ trigger })).catch((error) => console.warn("[plexus] onLeave failed", error));
      } catch (error) { console.warn("[plexus] onLeave failed", error); }
    }
    // 6. restore read-only mode
    for (const off of s.keyOffs.splice(0)) off();
    portal.root.className = "plexus-portal plexus-embed";
    portal.root.setAttribute?.("aria-hidden", "true");
    const st = portal.root.style;
    st.pointerEvents = "";
    st.zIndex = String(zIndex);
    st.left = "";
    st.top = "";
    st.minHeight = "";
    portal.editing = false;
    applyScale(portal);
    portal.stale = false;
    portal.session = null;
    session = null;
    if (!disposed && !portal.dead && !portal.removing) {
      void load(portal);
      try { sync(); } catch (error) { console.warn("[plexus] embed reposition failed", error); }
    }
    // 6b. Roam's block selection can outlive the mount; its Delete would remove the edited blocks
    await clearMountSelection(s);
    // 7. keyboard leave: give the selection back if the anchors are all still there
    if (keyboard && !disposed && s.prev) {
      const live = new Set((app.getSceneElements?.() ?? app.getSceneElementsIncludingDeleted?.() ?? []).filter((e) => !e.isDeleted).map((e) => e.id));
      const now = app.state || {};
      const untouched = !Object.keys(now.selectedElementIds || {}).length && !Object.keys(now.selectedGroupIds || {}).length;
      if (untouched && Object.keys(s.prev.ids).every((id) => live.has(id))) updateSelection(s.prev.ids, s.prev.groups);
    }
    notify();
  }

  unsubscribe = subscribe(app, schedule);
  schedule();

  // The height a card needs for its content, in scene units, or null while it is empty, editing or still painting.
  // One synchronous read: the height is released and put back before the browser paints.
  const measure = (id) => {
    const portal = portals.get(id);
    if (!portal || portal.dead || portal.editing || !portal.painted) return null;
    const st = portal.root.style;
    const kept = st.height;
    st.height = "auto";
    const total = Number(portal.root.offsetHeight);
    const inner = Number(portal.body.offsetHeight) || 0;
    st.height = kept;
    if (!(total > 0)) return null;
    return Math.ceil(total - inner + inner * portal.scale);
  };

  const handle = {
    measure,
    portalCount: () => portals.size,
    isEditing: () => !!session,
    editState: () => session?.phase ?? "idle",
    editingId: () => session?.id ?? null,
    hasPortal: (id) => !!portals.get(id) && !portals.get(id).dead,
    edit,
    leave,
    dispose() {
      if (disposed) return disposePromise;
      disposed = true;
      if (activeOverlay === handle) activeOverlay = null;
      if (raf != null) cancelFrame(raf);
      raf = null;
      try { unsubscribe?.(); } catch (error) { console.warn("[plexus] unsubscribe failed", error); }
      unsubscribe = null;
      const finish = () => {
        for (const id of [...portals.keys()]) remove(id);
        for (const entry of [...watches.values()]) {
          try { entry.dispose?.(); } catch (error) { console.warn("[plexus] unwatch failed", error); }
        }
        watches.clear();
        dirty.clear();
      };
      if (session) {
        disposePromise = leave("unload").then(finish, (error) => { console.warn("[plexus] leave failed", error); finish(); });
      } else {
        finish();
        disposePromise = Promise.resolve();
      }
      return disposePromise;
    },
  };
  activeOverlay = handle;
  return handle;
}
