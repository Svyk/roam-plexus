// Flip drawing: the open drawing turns to a panel the size of the canvas that shows its notes as live Roam blocks.
// The canvas is not touched while flipped (scene, selection and zoom stay as they were). Writes go to children of the
// drawing block only, never to its own string. Nothing runs per keystroke; the only listener on the document exists
// while the back is showing.
import { NOTES_TITLE, notesBlockOf } from "../model/card-tools.js";
import { FLIP_PLACEHOLDER, backBlocks, backHasText } from "../model/flip-draw.js";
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

  const kidsOf = (uid) => { try { return host.pullBlock(uid)?.children ?? []; } catch { return []; } };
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

  function refreshDot() {
    if (!dot) return;
    let has = false;
    try { has = backHasText(backTexts()); } catch { has = false; }
    dot.hidden = !has;
    if (has) dot.removeAttribute?.("hidden"); else dot.setAttribute?.("hidden", "true");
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

  // Roam renders its own editor into each row; the panel only keeps the keys and the pointer from reaching Excalidraw.
  function installStoppers() {
    const on = (type, fn) => { panel.addEventListener(type, fn); stopOffs.push(() => panel.removeEventListener(type, fn)); };
    const stop = (e) => e.stopPropagation();
    for (const type of KEY_EVENTS) {
      on(type, type === "keydown" || type === "keyup"
        ? (e) => {
          if (MENU_KEYS.has(e.key) && menuOpen()) return;
          // Roam leaves the block on its own Escape listener above the panel; it must reach it.
          if (e.key === "Escape" && isText(e.target)) return;
          e.stopPropagation();
        }
        : stop);
    }
    for (const type of POINTER_EVENTS) on(type, stop);
    for (const type of ["pointerup", "mouseup", "click"]) on(type, stop);
  }

  function installKeyGuard() {
    const onKey = (e) => {
      if (!flipped || e.isComposing) return;
      const t = e.target;
      const inUi = within(panel, t) || within(toggle, t);
      const inMenu = !!t?.closest?.(`${ROAM_MENU_SELECTOR}, .bp3-portal`);
      if (e.key === "Escape") {
        // While a block is being edited, Roam's own Escape (leave the block) comes first; the next one flips back.
        if (isText(t) || inMenu || menuOpen()) return;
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
  function showPlaceholder(parentUid) {
    const row = doc.createElement("div");
    row.className = "plexus-flip-new";
    row.textContent = FLIP_PLACEHOLDER;
    row.setAttribute("tabindex", "0");
    body.append(row);
    const start = () => {
      if (creating || !flipped) return;
      creating = true;
      void (async () => {
        let uid = null;
        try { uid = await host.createBlock({ parentUid, order: "last", string: "" }); } catch (error) {
          console.warn("[plexus] flip first block failed", error);
          toast("Could not add a block");
          creating = false;
          return;
        }
        creating = false;
        if (!uid || !flipped) return;
        renderBack(await resolveTarget());
        await focusBlock(uid);
      })();
    };
    for (const type of ["focus", "pointerdown", "click"]) row.addEventListener(type, start);
    try { row.focus?.({ preventScroll: true }); } catch { /* not focusable here */ }
  }

  async function resolveTarget() {
    if (mode() === "all") return { all: true, parentUid: drawingUid };
    let notesUid = null;
    try { notesUid = await ensureNotes(); } catch (error) { console.warn("[plexus] flip notes failed", error); }
    return notesUid ? { all: false, parentUid: notesUid } : null;
  }

  function renderBack(target) {
    unmountRows();
    body.replaceChildren();
    if (!target) return;
    try {
      if (target.all) {
        const list = backBlocks(kidsOf(drawingUid), "all");
        shownSig = list.map((b) => b.uid).join(",");
        if (!list.length) showPlaceholder(drawingUid);
        for (const b of list) mountRow(b.uid);
      } else if (!kidsOf(target.parentUid).length) showPlaceholder(target.parentUid);
      else mountRow(target.parentUid);
    } catch (error) {
      console.warn("[plexus] flip render failed", error);
      toast("Could not open the notes", { kind: "error" });
    }
  }

  // "All children" back: one pull watch on the drawing block while the panel shows. The handler only marks; one timer
  // re-reads the child list, and the rows are rebuilt only when the list of uids changed (typing in a row changes none).
  function startWatch() {
    stopWatch?.();
    stopWatch = null;
    if (typeof watchChildren !== "function") return;
    const check = () => {
      watchTimer = null;
      if (!flipped || disposed || mode() !== "all") return;
      const sig = backBlocks(kidsOf(drawingUid), "all").map((b) => b.uid).join(",");
      if (sig === shownSig) { refreshDot(); return; }
      renderBack({ all: true, parentUid: drawingUid });
      refreshDot();
    };
    const mark = () => {
      if (watchTimer != null || !flipped || disposed) return;
      watchTimer = setTimeout(check, WATCH_MS);
      watchTimer?.unref?.();
    };
    try { stopWatch = watchChildren(drawingUid, WATCH_PATTERN, mark) ?? null; } catch (error) { console.warn("[plexus] flip watch failed", error); stopWatch = null; }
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

  async function open({ scrollTo = null } = {}) {
    if (disposed || flipped || busy) return false;
    busy = true;
    try {
      const target = await resolveTarget();
      if (!target) { toast("Could not add notes"); return false; }
      if (disposed) return false;
      if (panel) teardown();
      panel = doc.createElement("div");
      panel.className = `plexus-portal plexus-flip-panel${motionOn() ? " plexus-flip-in" : ""}`;
      panel.setAttribute("role", "region");
      panel.setAttribute("aria-label", "Notes about this drawing");
      body = doc.createElement("div");
      body.className = "plexus-flip-body";
      const mine = panel;
      showFront(mine);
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
      if (target.all) startWatch();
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
  }

  async function close() {
    if (!flipped || leaving) return false;
    leaving = true;
    flipped = false;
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
    isFlipped: () => flipped, drawingUid, panel: () => panel, toggleEl: () => toggle,
  };
  active = api;
  return api;
}
