// Turns shapes and cards over in place. The back is a live Roam outline drawn over the shape's rectangle; nothing is
// written to the scene or the drawing block, and a reopened drawing shows every front. Also draws the small dog-ear on
// shapes whose back has something on it. Placement follows the viewport the same way the embed overlay does; the
// dog-ears are placed from a cached list and only the visible ones are measured, never per frame beyond arithmetic.
import { subscribeViewport } from "../host/native.js";
import { sceneToViewport, viewportToScene } from "../model/scene.js";
import { backUses } from "../model/back-uses.js";
import { chipText, createAttrReader, headerRows } from "../model/back-attrs.js";
import { ROAM_MENU_SELECTOR, embedNearView } from "./embeds.js";
import { inHole, uiHoles } from "./ui-holes.js";
import { iconMarkup } from "./icon-node.js";
import {
  BADGE_TTL_MS, FLIP_CHILD_CAP, FLIP_REF_CAP, PEEK_DELAY_MS, alsoOn, backBox, badgeCandidates, drawingFaceUids, facesOf, faceLabel, hasBackContent, isRegionBlock, nextFace, peekLines, zoomBackBox, zoomBackView,
} from "../model/flip-card.js";
import { NOTES_TITLE, notesBlockOf, parseBackTemplate, writeBackTemplate } from "../model/card-tools.js";
import { isDrawingString } from "../model/nesting.js";
import { OPTIONS as DRAWING_OPTIONS } from "../model/drawing-options.js";
import { lockName, withLock } from "../host/locks.js";

const TURN_MS = 200;
const SAVE_WAIT_MS = 300;
const CLICK_WAIT_MS = 30;
const DRAIN_BATCH = 20;
const BASE_CLASS = "plexus-portal plexus-flip";
const POPUP_HOST_SELECTOR = ".bp3-portal";
const MENU_KEYS = new Set(["Escape", "Enter", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
const KEY_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"];
const POINTER_EVENTS = ["pointerdown", "mousedown", "dblclick", "wheel"];
const REFS_PATTERN = "[{:block/_refs [:block/uid]}]";
// Attributes a nested drawing carries for Plexus itself (its Name:: title and the per-drawing options under roam/meta::):
// never shown on the card's header or chip.
const DRAWING_OWN_ATTRS = new Set(["name", ...Object.values(DRAWING_OPTIONS).map((o) => o.name.toLowerCase())]);

const within = (node, root) => !!node && !!root && (node === root || root.contains?.(node) === true);

export function createFlipLayer({
  doc,
  api = globalThis.roamAlphaAPI,
  host,
  app,
  containerEl,
  zIndex = 1000,
  subscribe = subscribeViewport,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  menuSelector = ROAM_MENU_SELECTOR,
  reduceMotion = null,
  toast = () => {},
  onOpenFull = null,
  onOpenDrawing = null,
  onOpenElement = null,
  onFlipBadge = null,
  onOpenPage = null,
  getAttrName = () => "",
  getFlipMode = () => "notes",
  getBackTemplate = () => "",
  withLockFn = withLock,
  drawingUid = null,
}) {
  const view = doc.defaultView;
  const entries = new Map();
  const content = new Map();
  const pending = new Map();
  const badges = new Map();
  const chips = new Map();
  const attrName = () => { try { return String(getAttrName?.() ?? "").trim(); } catch { return ""; } };
  const flipMode = () => { try { return getFlipMode?.() === "all" ? "all" : "notes"; } catch { return "notes"; } };
  const pullSafe = (uid) => { try { return host.pullBlock(uid); } catch { return null; } };
  const attrReader = createAttrReader({ pull: (pattern, lookup) => api.data.pull(pattern, lookup), q: (query) => api.data.q(query) });
  let candidates = [];
  let candKey;
  let candArr = null;
  let candPages = false;
  let raf = null;
  let drainTimer = null;
  let clickTimer = null;
  let peekTimer = null;
  let peekNode = null;
  let disposed = false;
  let listening = false;
  let unsubscribe = null;

  const requestFrame = (cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16));
  const cancelFrame = (id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id));
  const still = () => (typeof reduceMotion === "function" ? reduceMotion() : view?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true);
  const elements = () => app.getSceneElementsIncludingDeleted?.() ?? app.getSceneElements?.() ?? [];

  const badgeLayer = doc.createElement("div");
  badgeLayer.className = "plexus-portal plexus-flip-badges";
  badgeLayer.style.zIndex = String(zIndex + 1);
  badgeLayer.setAttribute?.("aria-hidden", "true");
  doc.body.append(badgeLayer);

  const rootOf = (node) => {
    for (const entry of entries.values()) if (within(node, entry.root)) return entry;
    return null;
  };
  const menuOpen = () => !!doc.querySelector?.(menuSelector);
  const swallow = (e) => { e.preventDefault?.(); e.stopPropagation?.(); };

  // ---- the back face ----

  const renderBlockInto = (entry, uid) => {
    const el = doc.createElement("div");
    el.className = "plexus-flip-row";
    entry.body.append(el);
    entry.mounts.push(el);
    api.ui.components.renderBlock({ uid, el });
    return el;
  };

  const childUids = (uid) => {
    let block = null;
    try { block = host.pullBlock(uid); } catch (error) { console.warn("[plexus] flip pull failed", error); }
    return (block?.children ?? []).map((c) => c?.uid).filter((u) => typeof u === "string" && u).slice(0, FLIP_CHILD_CAP);
  };

  const showNewRow = (entry, parentUid) => {
    const row = doc.createElement("div");
    row.className = "plexus-flip-new";
    row.textContent = "Click to write";
    row.setAttribute?.("tabindex", "0");
    entry.body.append(row);
    let started = false;
    const start = async () => {
      if (started || entry.dead) return;
      started = true;
      let uids = [];
      try {
        const tpl = (() => { try { return parseBackTemplate(getBackTemplate?.()); } catch { return []; } })();
        if (tpl.length) uids = await writeBackTemplate((args) => host.createBlock(args), parentUid, tpl);
        if (!uids.length) {
          const single = await host.createBlock({ parentUid, order: "last", string: "" });
          if (single) uids = [single];
        }
      } catch (error) { console.warn("[plexus] flip first block failed", error); }
      if (!uids.length || entry.dead) { started = false; if (!uids.length) toast("Could not add a block"); return; }
      row.remove?.();
      try {
        const direct = childUids(parentUid);
        const toRender = direct.length ? direct : uids.slice(0, FLIP_CHILD_CAP);
        for (const uid of toRender) renderBlockInto(entry, uid);
      } catch (error) { console.warn("[plexus] flip render failed", error); toast("Could not open the block editor"); }
    };
    row.addEventListener?.("pointerdown", start);
    row.addEventListener?.("click", start);
    row.addEventListener?.("focus", start);
  };

  const refsOf = (uid) => {
    let raw = null;
    try { raw = api.data.pull(REFS_PATTERN, [":block/uid", uid]); } catch (error) { console.warn("[plexus] flip refs failed", error); }
    const list = raw?.[":block/_refs"];
    const rows = Array.isArray(list) ? list : list ? [list] : [];
    return rows.map((r) => r?.[":block/uid"]).filter((u) => typeof u === "string" && u);
  };

  // A nested drawing is referenced as ((drawing)) and, through "Open", as ((Notes)): both lists, each block once.
  const backRefsOf = (back) => {
    if (back.kind === "refs") return pageRefsOf(back.title);
    if (!back.uid) return [];
    const own = refsOf(back.uid);
    if (back.kind !== "drawing") return own;
    const notesUid = notesBlockOf(pullSafe(back.uid)?.children ?? [])?.uid;
    if (!notesUid) return own;
    const seen = new Set(own);
    const out = [...own];
    for (const uid of refsOf(notesUid)) {
      if (seen.has(uid) || uid === back.uid) continue;
      seen.add(uid);
      out.push(uid);
    }
    return out;
  };

  const pageRefsOf = (title) => {
    let pageUid = null;
    try { pageUid = host.pageUidByTitle?.(title) ?? null; } catch { pageUid = null; }
    return pageUid ? refsOf(pageUid) : [];
  };

  const mountRefs = (entry, uids) => {
    if (!uids.length) {
      const empty = doc.createElement("div");
      empty.className = "plexus-flip-empty";
      empty.textContent = "No linked references";
      entry.body.append(empty);
    }
    for (const uid of uids.slice(0, FLIP_REF_CAP)) {
      const el = doc.createElement("div");
      el.className = "plexus-flip-row";
      entry.body.append(el);
      entry.mounts.push(el);
      api.ui.components.renderString({ el, string: `((${uid}))` });
    }
  };

  const ensureNestedNotes = async (nestedUid) => {
    const found = notesBlockOf(pullSafe(nestedUid)?.children ?? []);
    if (found) return found.uid;
    const res = await withLockFn(lockName(host.graphName?.() ?? "", nestedUid), async () => {
      const again = notesBlockOf(pullSafe(nestedUid)?.children ?? []);
      if (again) return again.uid;
      return host.createBlock({ parentUid: nestedUid, order: "last", string: NOTES_TITLE });
    });
    return res?.acquired ? res.value ?? null : null;
  };

  const showNewDrawingRow = (entry, nestedUid) => {
    const row = doc.createElement("div");
    row.className = "plexus-flip-new";
    row.textContent = "Click to write";
    row.setAttribute?.("tabindex", "0");
    entry.body.append(row);
    let started = false;
    const face = entry.face;
    const start = async () => {
      if (started || entry.dead) return;
      started = true;
      let notesUid = null;
      let firstUid = null;
      try {
        notesUid = await ensureNestedNotes(nestedUid);
        if (!notesUid) throw new Error("could not create Notes");
        const tpl = (() => { try { return parseBackTemplate(getBackTemplate?.()); } catch { return []; } })();
        if (tpl.length) {
          const made = await writeBackTemplate((args) => host.createBlock(args), notesUid, tpl);
          firstUid = made[0] ?? null;
        }
        if (!firstUid) firstUid = await host.createBlock({ parentUid: notesUid, order: "last", string: "" });
      } catch (error) { console.warn("[plexus] flip drawing note failed", error); }
      if (!notesUid || !firstUid || entry.dead) { started = false; if (!firstUid && !entry.dead) toast("Could not add a block"); return; }
      row.remove?.();
      // The person may have turned to References while the blocks were written: the Notes face mounts them next time.
      if (entry.leaving || entry.face !== face) return;
      try { renderBlockInto(entry, notesUid); } catch (error) { console.warn("[plexus] flip render failed", error); toast("Could not open the block editor"); }
    };
    row.addEventListener?.("pointerdown", start);
    row.addEventListener?.("click", start);
    row.addEventListener?.("focus", start);
  };

  const mountFace = (entry) => {
    const { back } = entry;
    const key = entry.faces[entry.face]?.key;
    if (key === "notes" && back.kind === "drawing") {
      // Only the nested drawing's Notes (or, in "all" mode, its own non-internal children): never the drawing block.
      const uids = drawingFaceUids(pullSafe(back.uid), pullSafe, flipMode());
      if (uids.length) for (const uid of uids) renderBlockInto(entry, uid);
      else showNewDrawingRow(entry, back.uid);
    } else if (key === "notes") {
      renderBlockInto(entry, back.uid);
    } else if (key === "children") {
      const uids = childUids(back.uid);
      if (uids.length) for (const uid of uids) renderBlockInto(entry, uid);
      else showNewRow(entry, back.uid);
    } else {
      mountRefs(entry, backRefsOf(back));
    }
  };

  const unmountMounts = (entry) => {
    for (const el of entry.mounts) {
      try { api?.ui?.components?.unmountNode?.({ el }); } catch (error) { console.warn("[plexus] unmount failed", error); }
    }
    entry.mounts.length = 0;
  };

  const paintTabs = (entry) => {
    entry.tabs.forEach((tab, i) => {
      const on = i === entry.face;
      tab.className = on ? "plexus-flip-tab plexus-flip-tab--on" : "plexus-flip-tab";
      tab.setAttribute?.("aria-selected", on ? "true" : "false");
    });
  };

  // Turns to another face. The editor on this face is blurred and given time to save before it goes.
  const switchFace = async (entry, index) => {
    if (entry.dead || entry.leaving || entry.switching || index === entry.face || !entry.faces[index]) return;
    entry.switching = true;
    try {
      const active = doc.activeElement;
      if (within(active, entry.root)) { try { active.blur?.(); } catch (error) { console.warn("[plexus] blur failed", error); } }
      clearHighlightIn(entry.root);
      if (entry.faces[entry.face]?.key !== "refs") await sleep(SAVE_WAIT_MS);
      if (entry.dead || entry.leaving) return;
      unmountMounts(entry);
      for (const child of [...entry.body.children]) child.remove?.();
      entry.face = index;
      paintTabs(entry);
      try { mountFace(entry); } catch (error) { console.warn("[plexus] flip render failed", error); toast("Could not open the back"); }
      mountAttrs(entry);
    } finally {
      entry.switching = false;
    }
  };

  // Attributes for a nested drawing back: Notes attributes first, plus any non-Name attributes on the drawing itself.
  // `read` is the drawing's own readFull result when the caller already has it (the badge drain), so nothing pulls twice.
  const drawingAttrsOf = (nestedUid, read = null) => {
    const tree = read?.block ?? pullSafe(nestedUid);
    const notes = notesBlockOf(tree?.children ?? []);
    const fromNotes = notes ? attrReader.read({ uid: notes.uid }) : [];
    const seen = new Set(fromNotes.map((a) => String(a?.name ?? "").trim().toLowerCase()));
    const fromDraw = (read ? read.attrs : attrReader.read({ uid: nestedUid })).filter((a) => {
      const k = String(a?.name ?? "").trim().toLowerCase();
      return !DRAWING_OWN_ATTRS.has(k) && !seen.has(k);
    });
    return [...fromNotes, ...fromDraw];
  };

  // The back entity's attributes, read only, under the header. A page value opens the page (Shift-click: the sidebar).
  const mountAttrs = (entry) => {
    const box = entry.attrsBox;
    if (!box) return;
    entry.headDirty = true;
    for (const child of [...box.children]) child.remove?.();
    let attrs = [];
    try {
      attrs = entry.back.kind === "drawing"
        ? drawingAttrsOf(entry.back.uid)
        : attrReader.read(entry.back.kind === "refs" ? { title: entry.back.title } : { uid: entry.back.uid });
    } catch (error) { console.warn("[plexus] flip attributes failed", error); }
    const rows = headerRows(attrs);
    if (!rows.length) { box.remove?.(); return; }
    if (!box.parentNode) {
      if (typeof entry.root.insertBefore === "function") entry.root.insertBefore(box, entry.head.nextSibling ?? null);
      else entry.root.append(box);
    }
    for (const row of rows) {
      const line = doc.createElement("div");
      line.className = "plexus-flip-attr";
      line.append(Object.assign(doc.createElement("span"), { className: "plexus-flip-attr-name", textContent: row.name }));
      row.values.forEach((value, i) => {
        if (i) line.append(Object.assign(doc.createElement("span"), { textContent: ", " }));
        if (value.title != null) {
          const link = doc.createElement("button");
          link.className = "plexus-flip-attr-page";
          link.textContent = value.text;
          link.setAttribute?.("type", "button");
          link.addEventListener?.("pointerdown", (e) => e.stopPropagation?.());
          link.addEventListener?.("click", (e) => {
            e.stopPropagation?.();
            try { onOpenPage?.(value.title, { sidebar: e.shiftKey === true }); } catch (error) { console.warn("[plexus] open page failed", error); }
          });
          line.append(link);
        } else {
          line.append(Object.assign(doc.createElement("span"), { className: "plexus-flip-attr-text", textContent: value.text }));
        }
      });
      if (row.more) line.append(Object.assign(doc.createElement("span"), { textContent: ` +${row.more}` }));
      box.append(line);
    }
  };

  const mountUses = (entry, id) => {
    if (!entry.back.uid) return;
    const { rows, more } = alsoOn(backUses(entry.back.uid), { drawingUid: typeof drawingUid === "function" ? drawingUid() : drawingUid, elementId: id });
    if (!rows.length) return;
    const line = doc.createElement("div");
    line.className = "plexus-flip-uses";
    line.append(Object.assign(doc.createElement("span"), { textContent: "Also on: " }));
    rows.forEach((row, i) => {
      if (i) line.append(Object.assign(doc.createElement("span"), { textContent: ", " }));
      const link = doc.createElement("button");
      link.className = "plexus-flip-use";
      link.textContent = row.drawingName;
      link.setAttribute?.("type", "button");
      link.addEventListener?.("pointerdown", (e) => e.stopPropagation?.());
      link.addEventListener?.("click", (e) => {
        e.stopPropagation?.();
        try { onOpenElement?.(row.drawingUid, row.elementId); } catch (error) { console.warn("[plexus] open drawing failed", error); }
      });
      line.append(link);
    });
    if (more) line.append(Object.assign(doc.createElement("span"), { textContent: ` +${more}` }));
    entry.usesEl = line;
    entry.root.append(line);
  };

  const hasHighlightIn = (root) => {
    try { return !!(root?.querySelector?.(".block-highlight-blue") ?? root?.querySelectorAll?.(".block-highlight-blue")?.[0]); } catch { return false; }
  };

  const clearHighlightIn = (root) => {
    if (!hasHighlightIn(root)) return;
    const Ev = view?.MouseEvent;
    if (!Ev || !doc.body?.dispatchEvent) return;
    try {
      doc.body.dispatchEvent(new Ev("mousedown", { bubbles: true, cancelable: true, view }));
      doc.body.dispatchEvent(new Ev("mouseup", { bubbles: true, cancelable: true, view }));
    } catch { /* fake DOM */ }
  };

  const installStoppers = (entry) => {
    const root = entry.root;
    const on = (type, fn) => { root.addEventListener?.(type, fn); };
    const stop = (e) => e.stopPropagation?.();
    const stopKey = (e) => {
      if (MENU_KEYS.has(e.key) && doc.querySelector?.(menuSelector)) return;
      if (e.key === "Escape" && hasHighlightIn(root)) {
        if (e.type === "keydown") clearHighlightIn(root);
        e.preventDefault?.();
        e.stopPropagation?.();
        return;
      }
      e.stopPropagation?.();
    };
    for (const type of KEY_EVENTS) on(type, type === "keydown" || type === "keyup" ? stopKey : stop);
    for (const type of POINTER_EVENTS) {
      if (type === "mousedown") {
        on(type, (e) => {
          e.stopPropagation?.();
          const hit = e.target?.closest?.(".rm-block, .rm-block-main, .roam-block-container, button, a, input, textarea, .plexus-flip-new");
          if (!hit || !within(hit, root)) {
            clearHighlightIn(root);
          }
        });
      } else {
        on(type, stop);
      }
    }
  };

  // ---- listeners that exist only while something is flipped ----

  const onKey = (e) => {
    if (!entries.size || e.key !== "Escape" || e.isComposing) return;
    const t = e.target;
    const entry = rootOf(t);
    if (entry) {
      if (menuOpen()) return;
      if (hasHighlightIn(entry.root)) {
        clearHighlightIn(entry.root);
        swallow(e);
        return;
      }
      swallow(e);
      void flipBack(entry.id);
      return;
    }
    if (t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`)) return;
    if (!t || t === doc.body || within(t, containerEl)) {
      swallow(e);
      void flipAllBack();
    }
  };

  // An empty-canvas click clears Excalidraw's selection; read that a moment later instead of hit-testing here.
  const onDown = (e) => {
    if (!entries.size) return;
    const t = e.target;
    if (rootOf(t) || t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`) || !within(t, containerEl)) return;
    if (clickTimer != null) clearTimer(clickTimer);
    clickTimer = setTimer(() => {
      clickTimer = null;
      if (entries.size && !Object.values(app.state?.selectedElementIds ?? {}).some(Boolean)) void flipAllBack();
    }, CLICK_WAIT_MS);
  };

  const listen = () => {
    if (listening) return;
    listening = true;
    view?.addEventListener?.("keydown", onKey, true);
    doc.addEventListener?.("pointerdown", onDown, true);
  };
  const unlisten = () => {
    if (!listening) return;
    listening = false;
    view?.removeEventListener?.("keydown", onKey, true);
    doc.removeEventListener?.("pointerdown", onDown, true);
    if (clickTimer != null) { clearTimer(clickTimer); clickTimer = null; }
  };

  // ---- placement ----

  // Height of everything above the body (tabs, attribute list, "also on" line), read only when the width or the faces
  // changed. Null when the browser cannot say (not laid out).
  const headerHeightOf = (entry, width) => {
    if (entry.headW === width && entry.headH !== undefined && !entry.headDirty) return entry.headH;
    let sum = 0;
    for (const node of [entry.head, entry.attrsBox?.parentNode ? entry.attrsBox : null, entry.usesEl]) {
      const h = Number(node?.offsetHeight);
      if (Number.isFinite(h) && h > 0) sum += h;
    }
    entry.headW = width;
    entry.headDirty = false;
    entry.headH = sum > 0 ? sum : null;
    return entry.headH;
  };

  const place = (entry, el) => {
    const zoom = app.state?.zoom?.value || 1;
    const rect = containerEl.getBoundingClientRect?.();
    const cw = rect ? (rect.width ?? (rect.right - rect.left)) : Infinity;
    const p = sceneToViewport({ x: el.x, y: el.y, appState: app.state });
    const s = entry.root.style;
    const wide = backBox(el, zoom, cw);
    if (s.width !== `${wide.width}px`) s.width = `${wide.width}px`;
    const box = backBox(el, zoom, cw, headerHeightOf(entry, wide.width));
    s.left = `${p.x}px`;
    s.top = `${p.y}px`;
    s.minHeight = `${box.minHeight}px`;
    s.maxHeight = `${box.maxHeight}px`;
    s.display = rect && !embedNearView(el, app.state, rect, 0) ? "none" : "";
    const theme = app.state?.theme === "dark" ? "dark" : "light";
    if (entry.theme !== theme) { entry.theme = theme; entry.root.setAttribute?.("data-theme", theme); }
  };

  const placeEntries = () => {
    if (!entries.size) return;
    const byId = new Map(elements().filter((el) => el && !el.isDeleted).map((el) => [el.id, el]));
    for (const entry of [...entries.values()]) {
      if (entry.leaving) continue;
      const el = byId.get(entry.id);
      if (!el) { void flipBack(entry.id); continue; }
      place(entry, el);
    }
  };

  // ---- dog-ears ----

  const rebuildCandidates = () => {
    const pages = attrName() !== "";
    const nonce = app.scene?.getSceneNonce?.();
    if (pages === candPages && nonce !== undefined && nonce === candKey) return;
    const els = elements();
    if (pages === candPages && nonce === undefined && els === candArr) return;
    candKey = nonce;
    candArr = els;
    candPages = pages;
    candidates = badgeCandidates(els, { pages }).map((c) => ({ ...c, el: els.find((e) => e.id === c.id) }));
  };

  const drain = () => {
    drainTimer = null;
    if (disposed) return;
    const name = attrName();
    let n = 0;
    for (const [key, spec] of [...pending]) {
      if (n >= DRAIN_BATCH) break;
      n += 1;
      pending.delete(key);
      let block = null;
      let chip = "";
      let got = null;
      if (name) {
        try {
          got = attrReader.readFull(spec.kind === "refs" ? { title: spec.title } : { uid: spec.uid });
          block = got.block;
          chip = chipText(got.attrs, name);
        } catch (error) { console.warn("[plexus] flip chip read failed", error); }
      }
      if (!block && spec.kind !== "refs") {
        try { block = host.pullBlock(spec.uid); } catch (error) { console.warn("[plexus] flip badge pull failed", error); }
      }
      // A link to a Plexus block (a region) is not a back: no dog-ear and no chip.
      const region = spec.kind === "note" && isRegionBlock(block);
      const drawing = !region && spec.kind !== "refs" && isDrawingString(block?.string);
      // A nested drawing card's chip reads the same attributes as its back's header: Notes first, then the drawing's own.
      if (drawing && name) {
        // Notes and non-Name drawing attributes first; a setting naming Name (or another drawing attribute) still reads it.
        try { chip = chipText(drawingAttrsOf(spec.uid, got?.block ? got : null), name) || chip; } catch (error) { console.warn("[plexus] flip chip read failed", error); }
      }
      const mode = flipMode();
      const has = spec.kind === "refs" || region
        ? false
        : drawing
          ? hasBackContent(block, "drawing", pullSafe, mode)
          : hasBackContent(block, spec.kind);
      content.set(key, { has, at: now(), chip: region ? "" : chip, name, mode });
    }
    if (pending.size) drainTimer = setTimer(drain, 0);
    schedule();
  };

  const queue = (key, spec) => {
    if (pending.has(key)) return;
    pending.set(key, spec);
    if (drainTimer == null) drainTimer = setTimer(drain, 0);
  };

  const hideChip = (id) => {
    const node = chips.get(id);
    if (!node) return;
    node.remove?.();
    chips.delete(id);
  };

  const hideBadge = (id) => {
    const node = badges.get(id);
    if (!node) return;
    if (peekNode && peekNode.forId === id) hidePeek();
    node.remove?.();
    badges.delete(id);
  };

  // ---- peek: a read-only look at the back while the pointer rests on the dog-ear ----

  function hidePeek() {
    if (peekTimer != null) { clearTimer(peekTimer); peekTimer = null; }
    if (peekNode) { peekNode.remove?.(); peekNode = null; }
  }

  const showPeek = (id) => {
    peekTimer = null;
    const node = badges.get(id);
    const cand = candidates.find((c) => c.id === id);
    if (disposed || !node || !cand || entries.has(id)) return;
    let block = null;
    try { block = host.pullBlock(cand.uid); } catch (error) { console.warn("[plexus] flip peek failed", error); }
    const resolve = (uid) => host.pullBlock(uid)?.string ?? "";
    const kind = isDrawingString(block?.string) ? "drawing" : cand.kind;
    const lines = peekLines(block, kind, resolve, undefined, { pull: pullSafe, mode: flipMode() });
    if (!lines.length) return;
    const box = doc.createElement("div");
    box.className = "plexus-flip-peek";
    for (const line of lines) {
      const row = doc.createElement("div");
      row.className = "plexus-flip-peek-line";
      row.textContent = line;
      box.append(row);
    }
    box.style.left = `${(parseFloat(node.style.left) || 0) + (parseFloat(node.style.width) || 16) + 6}px`;
    box.style.top = node.style.top;
    box.forId = id;
    badgeLayer.append(box);
    peekNode = box;
  };

  const startPeek = (id) => {
    hidePeek();
    peekTimer = setTimer(() => showPeek(id), PEEK_DELAY_MS);
    peekTimer?.unref?.();
  };

  const makeBadge = (id) => {
    const node = doc.createElement("div");
    node.className = "plexus-flip-badge";
    node.setAttribute?.("role", "button");
    node.setAttribute?.("title", "Flip");
    node.addEventListener?.("pointerenter", () => startPeek(id));
    node.addEventListener?.("pointerleave", hidePeek);
    node.addEventListener?.("pointerdown", (e) => e.stopPropagation?.());
    node.addEventListener?.("click", (e) => {
      e.stopPropagation?.();
      e.preventDefault?.();
      hidePeek();
      try { onFlipBadge?.(id); } catch (error) { console.warn("[plexus] badge flip failed", error); }
    });
    return node;
  };

  const placeBadges = () => {
    rebuildCandidates();
    const state = app.state;
    const rect = containerEl.getBoundingClientRect?.();
    const zoom = state?.zoom?.value || 1;
    const size = Math.max(16, Math.min(18, 14 * zoom));
    const shown = new Set();
    const shownChips = new Set();
    let holes = null; // read once per pass, on the first badge that is on screen
    const name = attrName();
    const mode = flipMode();
    for (const c of candidates) {
      if (!c.el || entries.has(c.id)) continue;
      if (rect && !embedNearView(c.el, state, rect, 0)) continue;
      const key = c.kind === "refs" ? `page:${c.title}` : c.uid;
      const known = content.get(key);
      if (!known || now() - known.at > BADGE_TTL_MS || known.name !== name || known.mode !== mode) queue(key, c);
      if (name && known?.chip && known.name === name) {
        shownChips.add(c.id);
        let chip = chips.get(c.id);
        if (!chip) {
          chip = doc.createElement("div");
          chip.className = "plexus-flip-chip";
          badgeLayer.append(chip);
          chips.set(c.id, chip);
        }
        if (chip.textContent !== known.chip) chip.textContent = known.chip;
        const q = sceneToViewport({ x: c.el.x, y: c.el.y + c.el.height, appState: state });
        chip.style.left = `${q.x + 4}px`;
        chip.style.top = `${q.y + 3}px`;
      }
      if (c.kind === "refs" || !known?.has) continue;
      shown.add(c.id);
      let node = badges.get(c.id);
      if (!node) {
        node = makeBadge(c.id);
        badgeLayer.append(node);
        badges.set(c.id, node);
      }
      const p = sceneToViewport({ x: c.el.x + c.el.width, y: c.el.y, appState: state });
      node.style.left = `${p.x - size}px`;
      node.style.top = `${p.y}px`;
      node.style.width = `${size}px`;
      node.style.height = `${size}px`;
      if (!holes) holes = uiHoles(doc, containerEl.closest?.(".excalidraw") ?? containerEl);
      const under = inHole({ left: p.x - size, top: p.y, right: p.x, bottom: p.y + size }, holes);
      const want = under ? "hidden" : "";
      if (node.style.visibility !== want) node.style.visibility = want;
    }
    for (const id of [...badges.keys()]) if (!shown.has(id)) hideBadge(id);
    for (const id of [...chips.keys()]) if (!shownChips.has(id)) hideChip(id);
  };

  function schedule() {
    if (disposed || raf != null) return;
    raf = requestFrame(() => {
      raf = null;
      if (disposed) return;
      try { placeEntries(); placeBadges(); } catch (error) { console.warn("[plexus] flip reposition failed", error); }
    });
  }

  // ---- flip and flip back ----

  const teardown = (entry) => {
    entry.dead = true;
    unmountMounts(entry);
    entry.root.remove?.();
  };

  const ownsSelection = async (entry) => {
    try {
      const get = api?.ui?.multiselect?.getSelected;
      if (typeof get !== "function" || !entry.back.uid) return false;
      const list = await get.call(api.ui.multiselect);
      const prefix = `render-block-path-${entry.back.uid}`;
      return Array.isArray(list) && list.some((x) => String(x?.["window-id"] ?? "").startsWith(prefix));
    } catch { return false; }
  };

  const dispatchEscape = () => {
    try {
      const Ctor = view?.KeyboardEvent ?? globalThis.KeyboardEvent;
      doc.dispatchEvent?.(new Ctor("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
    } catch (error) { console.warn("[plexus] selection clear failed", error); }
  };

  function flip(unit) {
    if (disposed || !unit?.id || entries.has(unit.id)) return false;
    const back = unit.back;
    if (!back || !(back.kind === "note" || back.kind === "children" || back.kind === "drawing" || back.kind === "refs")) return false;
    const el = elements().find((e) => e && !e.isDeleted && e.id === unit.id);
    if (!el) return false;
    const root = doc.createElement("div");
    root.className = still() ? BASE_CLASS : `${BASE_CLASS} plexus-flip--in`;
    root.style.zIndex = String(zIndex + 2);
    const head = doc.createElement("div");
    head.className = "plexus-flip-head";
    const body = doc.createElement("div");
    body.className = "plexus-flip-body";
    const faces = facesOf(back);
    const attrsBox = doc.createElement("div");
    attrsBox.className = "plexus-flip-attrs";
    const entry = { id: unit.id, back, root, head, body, attrsBox, mounts: [], theme: null, dead: false, leaving: null, faces, face: 0, tabs: [], switching: false };
    const button = (className, text, title, onClick, icon = null) => {
      const b = doc.createElement("button");
      b.className = className;
      if (icon) b.innerHTML = iconMarkup(icon, 14);
      else b.textContent = text;
      b.setAttribute?.("type", "button");
      if (title) { b.setAttribute?.("title", title); b.setAttribute?.("aria-label", title); }
      b.addEventListener?.("pointerdown", (e) => e.stopPropagation?.());
      b.addEventListener?.("click", (e) => { e.stopPropagation?.(); onClick(); });
      return b;
    };
    if (faces.length > 1) {
      const tabs = doc.createElement("div");
      tabs.className = "plexus-flip-tabs";
      tabs.setAttribute?.("role", "tablist");
      const count = back.uid ? backRefsOf(back).length : 0;
      faces.forEach((face, i) => {
        const tab = button("plexus-flip-tab", face.label, null, () => { void switchFace(entry, i); });
        tab.setAttribute?.("role", "tab");
        if (face.key === "refs" && count > 0) {
          tab.append(Object.assign(doc.createElement("span"), { className: "plexus-flip-tab-n", textContent: String(count) }));
          tab.setAttribute?.("aria-label", faceLabel(face, count));
        }
        entry.tabs.push(tab);
        tabs.append(tab);
      });
      paintTabs(entry);
      head.append(tabs);
    }
    const tools = doc.createElement("div");
    tools.className = "plexus-flip-tools";
    tools.append(button("plexus-flip-zoom", "Zoom", "Zoom to back", () => zoomToBack(unit.id), "zoom-in"));
    if (back.kind === "drawing" && back.uid) {
      if (typeof onOpenDrawing === "function") {
        tools.append(button("plexus-flip-open-drawing", "Drawing", "Open drawing", () => {
          try { onOpenDrawing(back.uid); } catch (error) { console.warn("[plexus] open drawing failed", error); }
        }, "external-link"));
      }
      tools.append(button("plexus-flip-open", "Open", "Open as full note", () => {
        try {
          const notesUid = notesBlockOf(pullSafe(back.uid)?.children ?? [])?.uid ?? back.uid;
          onOpenFull?.({ uid: notesUid });
        } catch (error) { console.warn("[plexus] open note failed", error); }
      }, "arrow-up-right"));
    } else if (back.kind !== "refs" && back.uid) {
      tools.append(button("plexus-flip-open", "Open", "Open as full note", () => {
        try { onOpenFull?.({ uid: back.uid }); } catch (error) { console.warn("[plexus] open note failed", error); }
      }, "arrow-up-right"));
    }
    tools.append(button("plexus-flip-close", "Back", "Flip back (Esc)", () => { void flipBack(unit.id); }, "rotate-ccw"));
    head.append(tools);
    root.append(head);
    mountAttrs(entry);
    mountUses(entry, unit.id);
    root.append(body);
    hidePeek();
    try {
      mountFace(entry);
    } catch (error) {
      console.warn("[plexus] flip render failed", error);
      teardown(entry);
      toast("Could not open the back");
      return false;
    }
    installStoppers(entry);
    doc.body.append(root);
    entries.set(entry.id, entry);
    place(entry, el);
    listen();
    schedule();
    return true;
  }

  function flipBack(id) {
    const entry = entries.get(id);
    if (!entry) return Promise.resolve();
    if (entry.leaving) return entry.leaving;
    entry.leaving = (async () => {
      const active = doc.activeElement;
      if (within(active, entry.root)) { try { active.blur?.(); } catch (error) { console.warn("[plexus] blur failed", error); } }
      clearHighlightIn(entry.root);
      if (!still()) entry.root.className = `${BASE_CLASS} plexus-flip--out`;
      await sleep(Math.max(SAVE_WAIT_MS, TURN_MS));
      if (!entry.dead) teardown(entry);
      if (entries.get(id) === entry) entries.delete(id);
      if (!entries.size) unlisten();
      if (entry.back.uid) {
        const known = content.get(entry.back.uid);
        if (known) content.set(entry.back.uid, { ...known, at: -Infinity });
        pending.delete(entry.back.uid);
      }
      if (disposed) return;
      try { containerEl.focus?.({ preventScroll: true }); } catch (error) { console.warn("[plexus] container focus failed", error); }
      if (await ownsSelection(entry)) dispatchEscape();
      schedule();
    })();
    return entry.leaving;
  }

  const flipAllBack = () => Promise.all([...entries.keys()].map((id) => flipBack(id)));

  // The next face, or the front after the last one.
  function advance(id) {
    const entry = entries.get(id);
    if (!entry || entry.leaving) return Promise.resolve();
    const next = nextFace(entry.faces, entry.face);
    return next < 0 ? flipBack(id) : switchFace(entry, next);
  }

  // Fits the view so the shape and its back both show, with padding. Immediate when motion is off.
  function zoomToBack(id) {
    const entry = entries.get(id);
    if (!entry || entry.leaving) return false;
    const el = elements().find((e) => e && !e.isDeleted && e.id === id);
    if (!el) return false;
    const rect = entry.root.getBoundingClientRect?.();
    const box = backBox(el, app.state?.zoom?.value || 1);
    const screen = rect && rect.width > 0 ? { left: rect.left, top: rect.top, width: rect.width, height: Math.max(rect.height ?? 0, box.minHeight) } : null;
    const fallback = sceneToViewport({ x: el.x, y: el.y, appState: app.state });
    const toScene = (point) => viewportToScene({ ...point, appState: app.state });
    const bounds = zoomBackBox(el, screen ?? { left: fallback.x, top: fallback.y, width: box.width, height: box.maxHeight }, toScene);
    if (!bounds) return false;
    const view = zoomBackView(bounds, app.state);
    if (!view) return false;
    if (!still() && typeof app.scrollToContent === "function") {
      const target = (x, y, width, height) => ({ ...el, id: `${el.id}:back`, x, y, width, height, angle: 0 });
      const targets = [el, target(bounds.minX, bounds.minY, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)];
      app.scrollToContent(targets, view.centreOnly
        ? { fitToViewport: false, animate: true }
        : { fitToViewport: true, viewportZoomFactor: view.factor, maxZoom: view.zoom, animate: true });
      return true;
    }
    app.updateScene?.({ appState: { zoom: { value: view.zoom }, scrollX: view.scrollX, scrollY: view.scrollY } });
    return true;
  }

  unsubscribe = subscribe(app, schedule);
  schedule();

  return {
    flip,
    flipBack,
    flipAllBack,
    isFlipped: (id) => entries.has(id) && !entries.get(id).leaving,
    flippedIds: () => [...entries.keys()],
    advance,
    zoomToBack,
    faceOf: (id) => entries.get(id)?.faces[entries.get(id).face]?.key ?? null,
    isVisible: (el) => {
      const rect = containerEl.getBoundingClientRect?.();
      return !rect || embedNearView(el, app.state, rect, 0);
    },
    viewCentre: () => {
      const rect = containerEl.getBoundingClientRect?.();
      if (!rect) return { x: 0, y: 0 };
      const w = rect.width ?? (rect.right - rect.left);
      const h = rect.height ?? (rect.bottom - rect.top);
      return viewportToScene({ x: (rect.left ?? 0) + w / 2, y: (rect.top ?? 0) + h / 2, appState: app.state });
    },
    badgeCount: () => badges.size,
    chipCount: () => chips.size,
    chipTexts: () => [...chips.values()].map((n) => n.textContent),
    refresh: schedule,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf != null) cancelFrame(raf);
      raf = null;
      if (drainTimer != null) clearTimer(drainTimer);
      drainTimer = null;
      hidePeek();
      unlisten();
      try { unsubscribe?.(); } catch (error) { console.warn("[plexus] unsubscribe failed", error); }
      for (const entry of [...entries.values()]) if (!entry.dead) teardown(entry);
      entries.clear();
      for (const node of badges.values()) node.remove?.();
      badges.clear();
      for (const node of chips.values()) node.remove?.();
      chips.clear();
      badgeLayer.remove?.();
    },
  };
}
