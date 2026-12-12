import { createCrumbNav } from "../model/crumb-nav.js";
import { animateView } from "./camera.js";

const SWITCH_CAP = 12;

// Ties the full-screen drawing's breadcrumb bar to the editor: history, leaving for a Roam page or block, and the
// chip that brings the drawing back. Every dependency is passed in, so nothing here touches Roam on its own.
//   getEditor()            -> { app, drawingUid } or null (the full-screen editor)
//   closeEditor()          -> Promise<boolean>, the normal close and save path
//   openDrawing(uid, { history }) -> Promise<editor|null>, opens a drawing full-screen; { history: false } records nothing
//   openPage / openBlock   -> (uid, { sidebar }) open in the main window or the right sidebar
//   titleOf(uid)           -> drawing name or "Drawing"
//   showChip({ name, onOpen }) -> { close }
export function createCrumbController({
  nav = createCrumbNav(), host, getEditor, closeEditor, openDrawing, openPage, openBlock, captureView, titleOf, showChip,
  allDrawings = () => [], toast = () => {}, doc, setTimer = (fn, ms) => setTimeout(fn, ms),
} = {}) {
  let chip = null;

  const dropChip = () => {
    const was = chip;
    chip = null;
    try { was?.close?.(); } catch { /* already gone */ }
  };

  const applyView = (app, view) => {
    if (!app || !view || !Number.isFinite(view.zoom)) return;
    const go = () => { try { animateView(app, view, { animate: false, doc }); } catch (error) { console.warn("[plexus] restore view failed", error); } };
    go();
    setTimer(go, 350);
  };

  const viewNow = () => {
    const ed = getEditor();
    if (!ed?.app) return null;
    try { const v = captureView(ed.app); return Number.isFinite(v.zoom) ? { scrollX: v.scrollX, scrollY: v.scrollY, zoom: v.zoom } : null; }
    catch { return null; }
  };

  async function reopen(entry) {
    dropChip();
    if (!entry?.uid) return null;
    const editor = await openDrawing(entry.uid, { history: false });
    if (editor?.app) applyView(editor.app, entry.view);
    return editor || null;
  }

  function offerReturn(uid, view) {
    dropChip();
    if (!uid || typeof showChip !== "function") return;
    const entry = { uid, view };
    let name = "Drawing";
    try { name = titleOf?.(uid) || "Drawing"; } catch { name = "Drawing"; }
    chip = showChip({ name, onOpen: () => reopen(entry), onClose: () => { chip = null; } }) || null;
  }

  // Leave the drawing for a Roam page or block (closing and saving the drawing first), and offer the way back.
  async function leaveTo(open, { chip: offer = true } = {}) {
    const ed = getEditor();
    const uid = ed?.drawingUid ?? null;
    const view = viewNow();
    if (ed && !(await closeEditor())) {
      toast("Could not close the drawing");
      return false;
    }
    try { await open(); }
    catch (error) {
      console.warn("[plexus] crumb open failed", error);
      toast("Could not open that");
      return false;
    }
    if (offer && uid) offerReturn(uid, view);
    return true;
  }

  return {
    nav,
    // Resolves once the origin page is known (right away when this was a history move).
    onMount(uid) {
      dropChip();
      const { fresh } = nav.mounted(uid);
      if (!fresh) return Promise.resolve();
      return Promise.resolve(host?.openPageUid?.()).then((open) => {
        // Opened by zooming into the drawing block itself: its page is where Back should go.
        const pageUid = open === uid ? host.blockInfo?.(uid)?.pageUid : open;
        if (!pageUid || nav.current()?.uid !== uid) return;
        nav.setOrigin({ uid: pageUid, title: host.pageTitleOf?.(pageUid) || "" });
      }).catch(() => {});
    },
    // A drawing open is about to replace the one on screen: remember it. Returns an entry for failed().
    beforeOpen(uid) {
      const ed = getEditor();
      if (!ed || ed.drawingUid === uid) return null;
      return nav.leave(viewNow());
    },
    failed(entry) { nav.cancel(entry); },
    // The editor closed because a link took the user to Roam.
    noteLeft(uid, view) { offerReturn(uid, view || null); },
    dismiss: dropChip,
    chipOpen: () => !!chip,
    reopen,
    async back() {
      const move = nav.back(viewNow());
      if (!move) return false;
      if (move.kind === "page") {
        return leaveTo(async () => {
          const now = await host?.openPageUid?.();
          if (now !== move.page.uid) await openPage(move.page.uid, {});
        });
      }
      const editor = await openDrawing(move.uid, { history: false });
      if (!editor) { nav.cancel(); toast("Could not open the drawing"); return false; }
      applyView(editor.app, move.view);
      return true;
    },
    async forward() {
      const move = nav.forward(viewNow());
      if (!move) return false;
      const editor = await openDrawing(move.uid, { history: false });
      if (!editor) { nav.cancel(); toast("Could not open the drawing"); return false; }
      applyView(editor.app, move.view);
      return true;
    },
    // A crumb was clicked. Drawings open full-screen with history; pages and blocks close the drawing first, and a
    // sidebar click keeps it open.
    async open(row, { sidebar = false } = {}) {
      if (!row?.uid) return false;
      if (row.drawing) return !!(await openDrawing(row.uid));
      if (sidebar) {
        try { await (row.page ? openPage(row.uid, { sidebar: true }) : openBlock(row.uid, { sidebar: true })); return true; }
        catch (error) { console.warn("[plexus] crumb sidebar failed", error); toast("Could not open that"); return false; }
      }
      return leaveTo(() => (row.page ? openPage(row.uid, {}) : openBlock(row.uid, {})));
    },
    // Drawings to switch to: the ones visited this session, then the others on the same page, then every drawing in
    // the graph, newest edit first. A drawing with no name is labelled by its page; the search matches name and page.
    switcherRows(query = "", pageUid = null) {
      const here = getEditor()?.drawingUid ?? nav.current()?.uid ?? null;
      const seen = new Set(here ? [here] : []);
      const uids = [];
      const pages = new Map();
      const add = (uid) => { if (uid && !seen.has(uid)) { seen.add(uid); uids.push(uid); } };
      nav.recent().forEach(add);
      try { (pageUid ? host?.drawingsOn?.(pageUid) || [] : []).forEach(add); } catch { /* page read failed */ }
      let graph = [];
      try { graph = allDrawings() || []; } catch { graph = []; }
      for (const d of graph) { if (d?.uid) { if (d.pageTitle) pages.set(d.uid, d.pageTitle); add(d.uid); } }
      const q = String(query || "").trim().toLowerCase();
      const rows = [];
      for (const uid of uids) {
        let name = "";
        try { name = titleOf?.(uid) || ""; } catch { name = ""; }
        const page = pages.get(uid) || "";
        const named = name && name !== "Drawing";
        const label = named ? name : page || "Drawing";
        if (q && !`${named ? name : ""} ${page}`.toLowerCase().includes(q)) continue;
        rows.push(named && page ? { uid, label, page } : { uid, label });
        if (rows.length >= SWITCH_CAP) break;
      }
      return rows;
    },
  };
}
