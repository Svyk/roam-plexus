import { viewportToScene } from "../model/scene.js";
import { parseRoamLink } from "../model/links.js";
import { resolveLinkClick } from "../model/link-mods.js";

const MAX_MOVE_PX = 6;
const MAX_HOLD_MS = 400;

// Only the interactive canvas is a link surface; Excalidraw's toolbars and panels sit inside the same container.
export function isCanvasEvent(event) {
  const tag = event?.target?.tagName;
  return !tag || String(tag).toUpperCase() === "CANVAS";
}

// Excalidraw follows links only with the selection tool (or in view mode); other tools own the gesture.
export function linksActive(app) {
  const tool = app?.state?.activeTool?.type;
  return !tool || tool === "selection" || !!app.state.viewModeEnabled;
}

// Excalidraw's link tooltip is orphaned on <body> when Plexus navigates away from under it.
export function clearLinkTooltip(doc) {
  for (const el of doc?.querySelectorAll?.(".excalidraw-tooltip--visible") ?? []) {
    el.classList.remove("excalidraw-tooltip--visible");
  }
}

const TOOLTIP_HOLD_MS = 1200;

// Clears the link tooltip now and whenever it turns visible again until the returned stop() runs.
export function holdTooltipHidden(doc, setTimer = (fn, ms) => setTimeout(fn, ms)) {
  clearLinkTooltip(doc);
  const View = doc?.defaultView?.MutationObserver ?? globalThis.MutationObserver;
  const root = doc?.body;
  if (typeof View !== "function" || !root) {
    for (const ms of [120, 450, 900]) setTimer(() => clearLinkTooltip(doc), ms);
    return () => {};
  }
  const watcher = new View(() => clearLinkTooltip(doc));
  watcher.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  return () => { watcher.disconnect(); clearLinkTooltip(doc); };
}

function pageUidOf(api, title) {
  return api.data.pull("[:block/uid]", [":node/title", title])?.[":block/uid"] || null;
}

function sidebarWindow(api, target) {
  return target.type === "page"
    ? { type: "outline", "block-uid": target.uid ?? pageUidOf(api, target.title) }
    : { type: "block", "block-uid": target.uid };
}

function navigate(api, containerEl, target, sidebar, window) {
  if (sidebar) {
    api.ui.rightSidebar.addWindow({ window });
    return;
  }
  containerEl.closest?.(".excalidraw-outer-container")?.querySelector?.(".bp3-icon-minimize")?.click?.();
  if (target.type === "page") {
    const uid = target.uid ?? pageUidOf(api, target.title);
    if (uid) api.ui.mainWindow.openPage({ page: { uid } });
    else api.ui.mainWindow.openPage({ page: { title: target.title } });
  } else api.ui.mainWindow.openBlock({ block: { uid: target.uid } });
  clearLinkTooltip(containerEl.ownerDocument);
}

// false cancels. A promise is raced by the caller. Undefined means navigate now.
export function linkClickDecision(results, detail) {
  if (detail?.cancelled) return false;
  const list = Array.isArray(results) ? results : [];
  if (list.some((value) => value === false)) return false;
  const pending = list.filter((value) => value && typeof value.then === "function");
  if (!pending.length) return undefined;
  return Promise.all(pending).then((values) => {
    if (detail?.cancelled) return false;
    return values.some((value) => value === false) ? false : true;
  });
}

// Same navigation as link interception: minimize the full-screen editor, then open; sidebar opens a window instead.
export function navigateToTarget({ api, containerEl, target, sidebar = false }) {
  const window = sidebar ? sidebarWindow(api, target) : null;
  if (sidebar && !window["block-uid"]) return false;
  navigate(api, containerEl, target, sidebar, window);
  return true;
}

// Capture-phase pointerdown/up on the editor container. Only trusted, short, still clicks on an element whose
// link is a Roam link are taken over; everything else falls through to Excalidraw.
export function installLinkInterception({ app, containerEl, api = globalThis.roamAlphaAPI, getSettings, onNavigate, beforeNavigate, isRegion, openRegion, getMods, compassOn, openCompass, parse = parseRoamLink, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id), linkWaitMs = 300 } = {}) {
  if (!app || !containerEl?.addEventListener) return () => {};
  let down = null;

  const kindOf = (uid) => {
    const raw = api.data.pull("[:node/title :block/string]", [":block/uid", uid]);
    if (!raw) return null;
    return raw[":node/title"] != null ? "page" : "block";
  };

  function resolve(event) {
    const el = containerEl.getBoundingClientRect?.() || { left: 0, top: 0 };
    const appState = { ...app.state, offsetLeft: el.left, offsetTop: el.top };
    const point = viewportToScene({ x: event.clientX, y: event.clientY, appState });
    const found = app.getElementLinkAtPosition(point, null);
    const link = typeof found === "string" ? found : found?.link;
    if (!link) return null;
    const target = parse(link, api.graph.name);
    if (!target) return null;
    if (target.type === "block" && target.uid) return withRegion(target);
    if (target.type === "page" && target.title) return target;
    if (target.uid) {
      const type = kindOf(target.uid);
      return type ? withRegion({ type, uid: target.uid }) : null;
    }
    return null;
  }

  // A block link to a supported region opens the region itself; the flag stays off the target the hooks see.
  const regionOf = (target) => {
    if (typeof openRegion !== "function" || typeof isRegion !== "function") return false;
    if (target.type !== "block" || !target.uid) return false;
    try { return !!isRegion(target.uid); } catch { return false; }
  };
  const withRegion = (target) => (regionOf(target) ? { ...target, region: true } : target);

  const onDown = (e) => {
    down = e.isTrusted && (e.button ?? 0) === 0 ? { x: e.clientX, y: e.clientY, t: now() } : null;
  };

  const onUp = (e) => {
    const start = down;
    down = null;
    if (!start || !e.isTrusted) return;
    if (getSettings?.()?.links === false) return;
    if (!isCanvasEvent(e) || !linksActive(app)) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > MAX_MOVE_PX || now() - start.t > MAX_HOLD_MS) return;
    try {
      const target = resolve(e);
      if (!target) return;
      const compass = typeof openCompass === "function" && !!compassOn?.();
      const action = resolveLinkClick({ shift: !!e.shiftKey, alt: !!e.altKey, meta: !!(e.metaKey || e.ctrlKey) }, getMods?.(), { compass, region: !!target.region });
      const sidebar = action === "sidebar";
      const window = sidebar ? sidebarWindow(api, target) : null;
      // Nothing to open in the sidebar (page does not exist): leave the click to Excalidraw, no false toast.
      if (sidebar && !window["block-uid"]) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (action === "compass") {
        try {
          const uid = target.uid ?? pageUidOf(api, target.title);
          if (uid) Promise.resolve(openCompass({ target, uid })).catch((error) => console.warn("[plexus] compass open failed", error));
          onNavigate?.({ target, sidebar: false });
        } catch (error) { console.warn("[plexus] compass open failed", error); }
        return;
      }
      if (action === "main") {
        navigate(api, containerEl, target.region ? { type: target.type, uid: target.uid } : target, false, null);
        onNavigate?.({ target, sidebar: false });
        return;
      }
      const go = () => {
        if (target.region && !sidebar) {
          // The drawing stays open, so Excalidraw's hover can show the link tooltip again after the view has moved
          // away from the link; keep it hidden for a moment.
          const stop = holdTooltipHidden(containerEl.ownerDocument, setTimer);
          Promise.resolve(openRegion(target.uid)).finally(() => setTimer(stop, TOOLTIP_HOLD_MS));
        } else navigate(api, containerEl, target, sidebar, window);
        onNavigate?.({ target, sidebar });
      };
      if (typeof beforeNavigate !== "function") {
        go();
        return;
      }
      let decision;
      try { decision = beforeNavigate(target, { sidebar }); }
      catch (error) {
        console.warn("[plexus] link click hook failed", error);
        go();
        return;
      }
      // A listener took the click over (the Snip pack opens a region zoomed to it, the drawing stays open).
      const takenOver = () => { const stop = holdTooltipHidden(containerEl.ownerDocument, setTimer); setTimer(stop, TOOLTIP_HOLD_MS); };
      if (decision === false) {
        takenOver();
        return;
      }
      if (decision && typeof decision.then === "function") {
        let settled = false;
        const timer = setTimer(() => {
          if (settled) return;
          settled = true;
          go();
        }, linkWaitMs);
        const finish = (value) => {
          if (settled) return;
          settled = true;
          try { clearTimer(timer); } catch { /* already fired */ }
          if (value !== false) go();
          else takenOver();
        };
        decision.then(finish, () => finish(true));
        return;
      }
      go();
    } catch (error) {
      console.warn("[plexus] link interception failed", error);
    }
  };

  containerEl.addEventListener("pointerdown", onDown, true);
  containerEl.addEventListener("pointerup", onUp, true);
  return () => {
    containerEl.removeEventListener("pointerdown", onDown, true);
    containerEl.removeEventListener("pointerup", onUp, true);
  };
}
