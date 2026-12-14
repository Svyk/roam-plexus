// Flip drawing: the open drawing turns to a panel the size of the canvas that shows its notes as live Roam blocks.
// The canvas is not touched while flipped (scene, selection and zoom stay as they were). Writes go to children of the
// drawing block only, never to its own string. Nothing runs per keystroke; the only listener on the document exists
// while the back is showing.
import { NOTES_TITLE, notesBlockOf } from "../model/card-tools.js";
import { FLIP_PLACEHOLDER, backBlocks, backHasText, siblingBackBlocks } from "../model/flip-draw.js";
import { lockName, withLock } from "../host/locks.js";
import { ROAM_MENU_SELECTOR } from "./embeds.js";

const KEY_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"];
const POINTER_EVENTS = ["pointerdown", "mousedown", "dblclick", "wheel"];
const MENU_KEYS = new Set(["Escape", "Enter", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
const TURN_MS = 200;
const FOCUS_WAIT_MS = 600;
const FOUND_MS = 2200;
const WATCH_MS = 250;
const WATCH_PATTERN = "[:block/uid {:block/children [:block/uid :block/order]}]";
// The parent's own text is watched too, so the heading over page/parent notes follows a rename.
const PARENT_WATCH_PATTERN = "[:block/uid :block/string :node/title {:block/children [:block/uid :block/order]}]";
const LINEAGE_CAP = 16;
const HEAD_MAX = 160;

let active = null;
// The flip of the open drawing, or null when none is mounted.
export const activeDrawingFlip = () => active;

const isText = (el) => {
  const tag = String(el?.tagName ?? "").toLowerCase();
  return tag === "input" || tag === "textarea" || el?.isContentEditable === true;
};

const within = (root, node) => {
  for (let n = node; n; n = n.parentNode ?? n.parentElement) if (n === root) return true;
  return false;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sigOf = (list) => list.map((b) => b.uid).join(",");
const clip = (text, max = HEAD_MAX) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function setDot(el, on) {
  if (!el) return;
  el.hidden = !on;
  if (on) el.removeAttribute?.("hidden"); else el.setAttribute?.("hidden", "true");
}

export function createDrawingFlip({
  doc, host, components, editor, toast = () => {}, mode = () => "notes", motion = () => true,
  turnMs = TURN_MS, pause = sleep, thumbnail = null, watchChildren = null,
} = {}) {
  const ed = editor?.();
  const outer = ed?.outer ?? null;
  const drawingUid = ed?.drawingUid ?? null;
  if (!doc?.createElement || !outer || !drawingUid) return null;

  let flipped = false;
  let busy = false;
  let disposed = false;
  let panel = null;
  let body = null;
  let toggle = null;
  let homeObserver = null;
  let dot = null;
  let tabFront = null;
  let tabBack = null;
  let keyOff = null;
  let stopOffs = [];
  let mounts = [];
  let creating = false;
  let leaving = false;
  let stopWatch = null;
  let watchTimer = null;
  let shownSig = "";
  let frontUrl = null;
  let scope = "drawing";
  let scopeDrawingBtn = null;
  let scopeParentBtn = null;
  let scopeDrawingDot = null;
  let scopeParentDot = null;
  let parentHead = null;
  // Bumped by every open, close and scope switch: an async render that finds a newer value drops its result.
  let renderSeq = 0;

  const kidsOf = (uid) => { try { return host.pullBlock(uid)?.children ?? []; } catch { return []; } };
  const parentInfo = () => { try { return host.blockInfo?.(drawingUid) ?? null; } catch { return null; } };
  const siblingsOf = (parentUid) => siblingBackBlocks(kidsOf(parentUid), drawingUid);
  const parentUidOf = (uid) => {
    try {
      if (typeof host.parentOf === "function") return host.parentOf(uid)?.uid ?? null;
      return host.blockInfo?.(uid)?.parentUid ?? null;
    } catch { return null; }
  };
  // The uids above a block, nearest first (empty when the host cannot say).
  const lineage = (uid) => {
    const out = [];
    for (let cur = parentUidOf(uid); cur && out.length < LINEAGE_CAP; cur = parentUidOf(cur)) out.push(cur);
    return out;
  };
  const motionOn = () => { try { return !!motion(); } catch { return true; } };
  const menuOpen = () => { try { return !!doc.querySelector?.(ROAM_MENU_SELECTOR); } catch { return false; } };

  // The Notes block of the drawing, created once under the drawing lock. Only a child of the drawing block is written.
  async function ensureNotes() {
    const found = notesBlockOf(kidsOf(drawingUid));
    if (found) return found.uid;
    const res = await withLock(lockName(host.graphName?.() ?? "", drawingUid), async () => {
      const again = notesBlockOf(kidsOf(drawingUid));
      if (again) return again.uid;
      return host.createBlock({ parentUid: drawingUid, order: "last", string: NOTES_TITLE });
    });
    return res.acquired ? res.value ?? null : null;
  }

  const backTexts = () => {
    if (mode() === "all") return backBlocks(kidsOf(drawingUid), "all");
    const notes = notesBlockOf(kidsOf(drawingUid));
    return notes ? kidsOf(notes.uid) : [];
  };

  function refreshScopeDots() {
    if (!scopeDrawingDot && !scopeParentDot) return;
    let mine = false;
    let theirs = false;
    try { mine = backHasText(backTexts()); } catch { mine = false; }
    try { const info = parentInfo(); theirs = info?.parentUid ? backHasText(siblingsOf(info.parentUid)) : false; } catch { theirs = false; }
    setDot(scopeDrawingDot, mine);
    setDot(scopeParentDot, theirs);
  }

  function refreshDot() {
    refreshScopeDots();
    if (!dot) return;
    let has = false;
    try { has = backHasText(backTexts()); } catch { has = false; }
    setDot(dot, has);
    tabBack?.setAttribute?.("title", has ? "Notes (has text)" : "Notes");
  }

  function syncToggle() {
    tabFront?.setAttribute?.("aria-pressed", flipped ? "false" : "true");
    tabBack?.setAttribute?.("aria-pressed", flipped ? "true" : "false");
    for (const [el, on] of [[tabFront, !flipped], [tabBack, flipped]]) {
      if (!el) continue;
      if (on) el.classList.add("plexus-flip-tab-on"); else el.classList.remove("plexus-flip-tab-on");
    }
  }

  // The toggle sits at the end of the full-screen crumb bar; with no bar it takes the top-right corner. The bar remounts
  // on navigation, so a childList watch on the editor re-homes it.
  function homeToggle() {
    if (!toggle || disposed) return;
    let bar = null;
    try { bar = outer.querySelectorAll?.(".plexus-crumbs-nav")?.[0] ?? null; } catch { bar = null; }
    const home = bar ?? outer;
    if (toggle.parentNode !== home) home.append(toggle);
    if (bar) toggle.classList.add("plexus-flip-toggle-inbar"); else toggle.classList.remove("plexus-flip-toggle-inbar");
  }

  function buildToggle() {
    const stop = (e) => { e.stopPropagation?.(); };
    toggle = doc.createElement("div");
    toggle.className = "plexus-portal plexus-flip-toggle";
    toggle.setAttribute("role", "group");
    toggle.setAttribute("aria-label", "Drawing or notes");
    const tab = (label, title, run) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "plexus-flip-tab";
      b.textContent = label;
      b.setAttribute("title", title);
      b.addEventListener("click", (e) => { e.preventDefault?.(); stop(e); void run(); });
      return b;
    };
    tabFront = tab("Drawing", "Back to the drawing", () => close());
    tabBack = tab("Notes", "Notes", () => open());
    dot = doc.createElement("span");
    dot.className = "plexus-flip-dot";
    dot.setAttribute("aria-hidden", "true");
    dot.setAttribute("hidden", "true");
    dot.hidden = true;
    tabBack.append(dot);
    toggle.append(tabFront, tabBack);
    for (const type of ["pointerdown", "mousedown", "dblclick"]) toggle.addEventListener(type, stop);
    homeToggle();
    const MO = doc.defaultView?.MutationObserver ?? globalThis.MutationObserver;
    if (MO) {
      homeObserver = new MO(() => homeToggle());
      homeObserver.observe(outer, { childList: true });
    }
    syncToggle();
    refreshDot();
  }

  function unmountRows() {
    for (const el of mounts) {
      try { components?.unmountNode?.({ el }); } catch (error) { console.warn("[plexus] flip unmount failed", error); }
      el.remove?.();
    }
    mounts = [];
  }

  function mountRow(uid) {
    const el = doc.createElement("div");
    el.className = "plexus-flip-row";
    body.append(el);
    mounts.push(el);
    components.renderBlock({ uid, el });
    return el;
  }

  const hasHighlight = () => {
    try { return !!(panel?.querySelector?.(".block-highlight-blue") ?? panel?.querySelectorAll?.(".block-highlight-blue")?.[0]); } catch { return false; }
  };

  // Clear Roam's blue block-selection highlight without letting mousedown hit `outer` (the drawing's own .rm-block).
  function clearBlockHighlight() {
    if (!hasHighlight()) return;
    const View = doc.defaultView;
    const Ev = View?.MouseEvent;
    if (!Ev || !doc.body?.dispatchEvent) return;
    try {
      doc.body.dispatchEvent(new Ev("mousedown", { bubbles: true, cancelable: true, view: View }));
      doc.body.dispatchEvent(new Ev("mouseup", { bubbles: true, cancelable: true, view: View }));
    } catch { /* fake DOM without MouseEvent */ }
  }

  // Forward mouseup past Roam's wrapper <div> above .excalidraw-outer-container (whose React onMouseUp calls
  // stopPropagation()) directly onto document.body so Roam's document bubble mouseup listener disarms drag-selection.
  // Note: document/window capture listeners see both the original panel-targeted mouseup and this body-targeted relay;
  // bubble listeners see only this relay (the original stops at panel/outer).
  const canForwardMouseUp = () => !!(doc.defaultView?.MouseEvent && doc.body?.dispatchEvent && !within(outer, doc.body));
  function forwardMouseUp(e) {
    const View = doc.defaultView;
    const Ev = View?.MouseEvent;
    if (!Ev || !doc.body?.dispatchEvent || within(outer, doc.body)) return false;
    try {
      doc.body.dispatchEvent(new Ev("mouseup", {
        bubbles: true,
        cancelable: true,
        view: View,
        button: e?.button ?? 0,
        buttons: e?.buttons ?? 0,
        clientX: e?.clientX ?? 0,
        clientY: e?.clientY ?? 0,
      }));
      return true;
    } catch { return false; }
  }

  // Roam renders its own editor into each row; the panel keeps keys and pointers from reaching Excalidraw.
  // Roam arms block drag-selection (.block-highlight-blue) on mousedown inside renderBlock and only disarms it on a
  // document bubble mouseup listener, but Roam's wrapper <div> above .excalidraw-outer-container stops mouseup in React.
  // Relaying mouseup to doc.body bypasses that wrapper while letting renderBlock's own React root handle mouseup first.
  function installStoppers() {
    const on = (type, fn, target = panel) => { target.addEventListener(type, fn); stopOffs.push(() => target.removeEventListener(type, fn)); };
    const stop = (e) => e.stopPropagation();
    const relayMouseUp = (e) => {
      if (!flipped || !canForwardMouseUp()) return;
      e.stopPropagation();
      forwardMouseUp(e);
    };
    for (const type of KEY_EVENTS) {
      on(type, type === "keydown" || type === "keyup"
        ? (e) => {
          if (MENU_KEYS.has(e.key) && menuOpen()) return;
          if (e.key === "Escape" && hasHighlight() && !isText(e.target)) {
            if (e.type === "keydown") clearBlockHighlight();
            e.preventDefault?.();
            e.stopPropagation();
            return;
          }
          // Roam leaves the block on its own Escape listener above the panel; it must reach it.
          if (e.key === "Escape" && isText(e.target)) return;
          e.stopPropagation();
        }
        : stop);
    }
    for (const type of POINTER_EVENTS) {
      if (type === "mousedown") {
        on(type, (e) => {
          e.stopPropagation();
          const hit = e.target?.closest?.(".rm-block, .rm-block-main, .roam-block-container, button, a, input, textarea, .plexus-flip-new, .plexus-flip-front-img");
          if (!hit || !within(panel, hit)) {
            clearBlockHighlight();
          }
        });
      } else {
        on(type, stop);
      }
    }
    on("mouseup", relayMouseUp);
    on("mouseup", relayMouseUp, outer);
    on("click", stop);
  }

  function installKeyGuard() {
    const onKey = (e) => {
      if (!flipped || e.isComposing) return;
      const t = e.target;
      const inUi = within(panel, t) || within(toggle, t);
      const inMenu = !!t?.closest?.(`${ROAM_MENU_SELECTOR}, .bp3-portal`);
      if (e.key === "Escape") {
        // While a block is being edited, Roam's own Escape comes first; while drag-highlighted, clear it without leaking to Excalidraw.
        if (isText(t) || inMenu || menuOpen()) return;
        if (hasHighlight()) {
          clearBlockHighlight();
          e.preventDefault?.();
          e.stopPropagation?.();
          return;
        }
        e.preventDefault?.();
        e.stopPropagation?.();
        void close();
        return;
      }
      if (inUi || inMenu) return;
      const canvasKey = t === doc.body || t === doc.documentElement || t === doc || within(outer, t);
      if (canvasKey && !isText(t)) { e.stopPropagation?.(); e.stopImmediatePropagation?.(); }
    };
    doc.addEventListener("keydown", onKey, true);
    keyOff = () => doc.removeEventListener("keydown", onKey, true);
  }

  async function focusBlock(uid) {
    const end = Date.now() + FOCUS_WAIT_MS;
    const View = doc.defaultView;
    for (;;) {
      if (!flipped || disposed) return false;
      const list = body.querySelectorAll?.(".rm-block__input");
      const input = list ? [...list].find((n) => String(n.id ?? "").endsWith(uid)) : null;
      if (input && View?.MouseEvent) {
        for (const type of ["mousedown", "mouseup", "click"]) input.dispatchEvent(new View.MouseEvent(type, { bubbles: true, cancelable: true, view: View }));
        return true;
      }
      if (Date.now() >= end) return false;
      await pause(25);
    }
  }

  async function scrollToBlock(uid) {
    const end = Date.now() + FOCUS_WAIT_MS * 3;
    for (;;) {
      if (!flipped || disposed) return false;
      const list = body.querySelectorAll?.(".rm-block__input, .rm-block-main");
      const hit = list ? [...list].find((n) => String(n.id ?? "").endsWith(uid)) : null;
      if (hit) {
        try { hit.scrollIntoView?.({ block: "center" }); } catch { /* detached */ }
        hit.classList?.add?.("plexus-flip-found");
        const t = setTimeout(() => { try { hit.classList?.remove?.("plexus-flip-found"); } catch { /* gone */ } }, FOUND_MS);
        t?.unref?.();
        return true;
      }
      if (Date.now() >= end) return false;
      await pause(50);
    }
  }

  // One empty row that becomes a real block on first focus.
  // autofocus is off for page/parent notes: focus() fires the focus event at once, and only looking at a page must not
  // write an empty block into it.
  function showPlaceholder(parentUid, text = FLIP_PLACEHOLDER, { autofocus = true } = {}) {
    const row = doc.createElement("div");
    row.className = "plexus-flip-new";
    row.textContent = text;
    row.setAttribute("tabindex", "0");
    body.append(row);
    const start = () => {
      if (creating || !flipped) return;
      creating = true;
      const seq = renderSeq;
      void (async () => {
        let uid = null;
        try { uid = await host.createBlock({ parentUid, order: "last", string: "" }); } catch (error) {
          console.warn("[plexus] flip first block failed", error);
          toast("Could not add a block");
          creating = false;
          return;
        }
        creating = false;
        if (!uid || !flipped || seq !== renderSeq) return;
        const target = await resolveTarget();
        if (!flipped || disposed || seq !== renderSeq) return;
        renderBack(target);
        await focusBlock(uid);
      })();
    };
    for (const type of ["focus", "pointerdown", "click"]) row.addEventListener(type, start);
    if (autofocus) { try { row.focus?.({ preventScroll: true }); } catch { /* not focusable here */ } }
  }

  async function resolveTarget() {
    if (scope === "parent") {
      const info = parentInfo();
      if (info?.parentUid) return { parent: true, parentUid: info.parentUid, isPage: !!info.parentIsPage, info };
      // The drawing has no readable parent any more (moved or deleted): fall back to its own notes.
      scope = "drawing";
      syncScopeButtons();
    }
    if (mode() === "all") return { all: true, parentUid: drawingUid };
    let notesUid = null;
    try { notesUid = await ensureNotes(); } catch (error) { console.warn("[plexus] flip notes failed", error); }
    return notesUid ? { all: false, parentUid: notesUid } : null;
  }

  // The text of the drawing's parent: the page title, or the parent block's own string. Never a rendered block: the
  // parent's children include the drawing, so rendering it would put the drawing inside its own back.
  function parentLabel(target) {
    const info = target.info ?? parentInfo();
    if (target.isPage) return String(info?.pageTitle ?? "").trim() || "Untitled page";
    let text = info?.parentString;
    if (!text) { try { text = host.pullBlock(target.parentUid)?.string ?? ""; } catch { text = ""; } }
    return String(text ?? "").trim() || "Untitled block";
  }

  function showParentHead(target) {
    const head = doc.createElement("div");
    head.className = "plexus-flip-parent-head";
    const kind = doc.createElement("span");
    kind.className = "plexus-flip-parent-kind";
    kind.textContent = target.isPage ? "Page" : "Parent block";
    const text = doc.createElement("span");
    text.className = "plexus-flip-parent-text";
    const full = parentLabel(target);
    text.textContent = clip(full);
    text.setAttribute("title", full);
    head.append(kind, text);
    if (typeof host.openBlock === "function") {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "plexus-flip-parent-open";
      btn.textContent = "Open in sidebar";
      btn.setAttribute("title", target.isPage ? "Open this page in the right sidebar" : "Open the parent block in the right sidebar");
      btn.addEventListener("click", (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        Promise.resolve()
          .then(() => host.openBlock(target.parentUid, { sidebar: true, page: !!target.isPage }))
          .catch((error) => { console.warn("[plexus] flip open parent failed", error); toast("Could not open it in the sidebar"); });
      });
      head.append(btn);
    }
    body.append(head);
    parentHead = { el: head, text, parentUid: target.parentUid, isPage: !!target.isPage };
  }

  // A rename of the parent only changes the heading's text; the rows stay mounted.
  function refreshParentHead() {
    if (!parentHead) return;
    const full = parentLabel({ parentUid: parentHead.parentUid, isPage: parentHead.isPage });
    if (parentHead.text.getAttribute("title") === full) return;
    parentHead.text.textContent = clip(full);
    parentHead.text.setAttribute("title", full);
  }

  function renderBack(target) {
    unmountRows();
    body.replaceChildren();
    parentHead = null;
    if (!target) return;
    try {
      if (target.parent) {
        showParentHead(target);
        const list = siblingsOf(target.parentUid);
        shownSig = sigOf(list);
        if (!list.length) showPlaceholder(target.parentUid, target.isPage ? "Notes on this page" : "Notes beside this drawing", { autofocus: false });
        for (const b of list) mountRow(b.uid);
      } else if (target.all) {
        const list = backBlocks(kidsOf(drawingUid), "all");
        shownSig = sigOf(list);
        if (!list.length) showPlaceholder(drawingUid);
        for (const b of list) mountRow(b.uid);
      } else if (!kidsOf(target.parentUid).length) showPlaceholder(target.parentUid);
      else mountRow(target.parentUid);
    } catch (error) {
      console.warn("[plexus] flip render failed", error);
      toast("Could not open the notes", { kind: "error" });
    }
  }

  function syncScopeButtons() {
    for (const [el, on] of [[scopeDrawingBtn, scope === "drawing"], [scopeParentBtn, scope === "parent"]]) {
      if (!el) continue;
      el.setAttribute("aria-pressed", on ? "true" : "false");
      if (on) el.classList.add("plexus-flip-scope-on"); else el.classList.remove("plexus-flip-scope-on");
    }
  }

  function watchFor(target) {
    if (target?.parent) startWatch(target.parentUid, true);
    else if (target?.all) startWatch(drawingUid, false);
  }

  // Each click supersedes the one before: the stale resolve finds a newer renderSeq and renders nothing.
  function switchScope(nextScope) {
    if (!flipped || disposed || scope === nextScope) return;
    clearBlockHighlight();
    scope = nextScope;
    syncScopeButtons();
    const seq = ++renderSeq;
    endWatch();
    void (async () => {
      let target = null;
      try { target = await resolveTarget(); } catch (error) { console.warn("[plexus] flip scope failed", error); target = null; }
      if (seq !== renderSeq || !flipped || disposed || !body) return;
      renderBack(target);
      if (!target) { toast("Could not open the notes", { kind: "error" }); return; }
      watchFor(target);
      refreshScopeDots();
    })();
  }

  const parentScopeLabel = (isPage) => (isPage ? "Page notes" : "Parent notes");

  // The label is set as text and the dot appended after it, so a relabel keeps the dot.
  function labelScopeBtn(btn, label, dotEl) {
    btn.textContent = label;
    if (dotEl) btn.append(dotEl);
  }

  function buildScopeBar(info = parentInfo()) {
    if (!info?.parentUid || !panel) return;
    const bar = doc.createElement("div");
    bar.className = "plexus-flip-scope";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Notes scope");
    const makeBtn = (label, nextScope) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "plexus-flip-scope-btn";
      const d = doc.createElement("span");
      d.className = "plexus-flip-dot";
      d.setAttribute("aria-hidden", "true");
      d.setAttribute("hidden", "true");
      d.hidden = true;
      labelScopeBtn(b, label, d);
      b.addEventListener("click", (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        switchScope(nextScope);
      });
      return [b, d];
    };
    [scopeDrawingBtn, scopeDrawingDot] = makeBtn("Drawing notes", "drawing");
    [scopeParentBtn, scopeParentDot] = makeBtn(parentScopeLabel(info.parentIsPage), "parent");
    bar.append(scopeDrawingBtn, scopeParentBtn);
    panel.append(bar);
    syncScopeButtons();
    refreshScopeDots();
  }

  // "All children" or parent/page back: one pull watch while the panel shows. The handler only marks; one timer
  // re-reads the child list, and the rows are rebuilt only when the list of uids changed (typing in a row changes none).
  function startWatch(watchUid = drawingUid, isParent = false) {
    endWatch();
    if (typeof watchChildren !== "function" || !watchUid) return;
    const check = () => {
      watchTimer = null;
      if (!flipped || disposed || !body) return;
      if (isParent) {
        if (scope !== "parent") return;
        const info = parentInfo();
        if (info?.parentUid !== watchUid) {
          // The drawing moved: follow it to its new parent, or back to its own notes when it has none.
          const seq = ++renderSeq;
          if (!info?.parentUid) { scope = "drawing"; syncScopeButtons(); }
          else if (scopeParentBtn) labelScopeBtn(scopeParentBtn, parentScopeLabel(info.parentIsPage), scopeParentDot);
          void (async () => {
            const target = await resolveTarget();
            if (seq !== renderSeq || !flipped || disposed || !body) return;
            renderBack(target);
            watchFor(target);
            refreshScopeDots();
          })();
          return;
        }
        const sig = sigOf(siblingsOf(watchUid));
        if (sig === shownSig) { refreshParentHead(); refreshScopeDots(); return; }
        renderBack({ parent: true, parentUid: watchUid, isPage: !!info.parentIsPage, info });
        refreshScopeDots();
        return;
      }
      if (scope !== "drawing" || mode() !== "all") return;
      const sig = sigOf(backBlocks(kidsOf(drawingUid), "all"));
      if (sig === shownSig) { refreshDot(); return; }
      renderBack({ all: true, parentUid: drawingUid });
      refreshDot();
    };
    const mark = () => {
      if (watchTimer != null || !flipped || disposed) return;
      watchTimer = setTimeout(check, WATCH_MS);
      watchTimer?.unref?.();
    };
    try { stopWatch = watchChildren(watchUid, isParent ? PARENT_WATCH_PATTERN : WATCH_PATTERN, mark) ?? null; } catch (error) { console.warn("[plexus] flip watch failed", error); stopWatch = null; }
  }

  function endWatch() {
    if (watchTimer != null) { clearTimeout(watchTimer); watchTimer = null; }
    try { stopWatch?.(); } catch { /* gone */ }
    stopWatch = null;
  }

  // The front of the drawing at the top of the notes: one small picture, drawn once when the panel opens.
  function showFront(mine) {
    if (typeof thumbnail !== "function" || !panel) return;
    const head = doc.createElement("div");
    head.className = "plexus-flip-front";
    head.setAttribute("hidden", "true");
    panel.append(head);
    void (async () => {
      let blob = null;
      try { blob = await thumbnail(drawingUid); } catch { blob = null; }
      if (!blob || panel !== mine || !flipped || disposed) return;
      let url = null;
      try { url = (doc.defaultView?.URL ?? globalThis.URL).createObjectURL(blob); } catch { url = null; }
      if (!url) return;
      frontUrl = url;
      const img = doc.createElement("img");
      img.className = "plexus-flip-front-img";
      img.setAttribute("src", url);
      img.setAttribute("alt", "Back to the drawing");
      img.setAttribute("title", "Back to the drawing");
      img.setAttribute("role", "button");
      img.addEventListener("click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); void close(); });
      head.append(img);
      head.removeAttribute("hidden");
    })();
  }

  function dropFront() {
    if (!frontUrl) return;
    try { (doc.defaultView?.URL ?? globalThis.URL).revokeObjectURL(frontUrl); } catch { /* gone */ }
    frontUrl = null;
  }

  // Which side a scrollTo block lives on: a block under the drawing is always in "Drawing notes"; a block elsewhere
  // under the drawing's parent is in "Page/Parent notes". Null when the host cannot tell.
  function scopeOfBlock(uid, info) {
    if (!uid) return null;
    if (uid === drawingUid) return "drawing";
    const up = lineage(uid);
    if (up.includes(drawingUid)) return "drawing";
    if (info?.parentUid && uid !== info.parentUid && up.includes(info.parentUid)) return "parent";
    return null;
  }

  async function open({ scrollTo = null, scope: nextScope = "drawing" } = {}) {
    if (disposed || flipped || busy) return false;
    busy = true;
    try {
      const seq = ++renderSeq;
      const info = parentInfo();
      const home = scrollTo ? scopeOfBlock(scrollTo, info) : null;
      scope = info?.parentUid && (home === "parent" || (nextScope === "parent" && home !== "drawing")) ? "parent" : "drawing";
      const target = await resolveTarget();
      if (!target) { toast("Could not add notes"); return false; }
      if (disposed || seq !== renderSeq) return false;
      if (panel) teardown();
      panel = doc.createElement("div");
      panel.className = `plexus-portal plexus-flip-panel${motionOn() ? " plexus-flip-in" : ""}`;
      panel.setAttribute("role", "region");
      panel.setAttribute("aria-label", "Notes about this drawing");
      panel.setAttribute("tabindex", "-1");
      body = doc.createElement("div");
      body.className = "plexus-flip-body";
      const mine = panel;
      showFront(mine);
      buildScopeBar(target.info ?? parentInfo());
      panel.append(body);
      installStoppers();
      outer.append(panel);
      outer.classList?.add?.("plexus-flipped");
      doc.body?.classList?.add?.("plexus-flipped");
      flipped = true;
      leaving = false;
      installKeyGuard();
      syncToggle();
      // Blur the canvas so no key lands there; the scene and the view are left as they are.
      try { const a = doc.activeElement; if (a && a !== doc.body && within(outer, a) && !within(panel, a)) a.blur?.(); } catch { /* ignore */ }
      renderBack(target);
      watchFor(target);
      if (scrollTo) void scrollToBlock(scrollTo);
      return true;
    } finally { busy = false; }
  }

  function teardown() {
    endWatch();
    dropFront();
    unmountRows();
    for (const off of stopOffs) off();
    stopOffs = [];
    panel?.remove?.();
    panel = null;
    body = null;
    scopeDrawingBtn = null;
    scopeParentBtn = null;
    scopeDrawingDot = null;
    scopeParentDot = null;
    parentHead = null;
  }

  async function close() {
    if (!flipped || leaving) return false;
    leaving = true;
    clearBlockHighlight();
    flipped = false;
    renderSeq++;
    endWatch();
    keyOff?.();
    keyOff = null;
    syncToggle();
    const gone = panel;
    const finish = () => { if (panel === gone) teardown(); };
    outer.classList?.remove?.("plexus-flipped");
    doc.body?.classList?.remove?.("plexus-flipped");
    refreshDot();
    if (motionOn() && gone) {
      gone.className = "plexus-portal plexus-flip-panel plexus-flip-out";
      await pause(turnMs);
    }
    finish();
    return true;
  }

  const toggleFlip = () => (flipped ? close() : open());

  function dispose() {
    if (disposed) return;
    disposed = true;
    renderSeq++;
    clearBlockHighlight();
    if (active === api) active = null;
    keyOff?.();
    keyOff = null;
    flipped = false;
    teardown();
    try { homeObserver?.disconnect?.(); } catch { /* gone */ }
    homeObserver = null;
    toggle?.remove?.();
    toggle = null;
    outer.classList?.remove?.("plexus-flipped");
    doc.body?.classList?.remove?.("plexus-flipped");
  }

  buildToggle();
  const api = {
    open, close, toggle: toggleFlip, dispose, refresh: refreshDot, scrollTo: scrollToBlock,
    isFlipped: () => flipped, scope: () => scope, drawingUid, panel: () => panel, toggleEl: () => toggle,
  };
  active = api;
  return api;
}
