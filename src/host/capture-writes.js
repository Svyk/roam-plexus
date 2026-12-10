// The graph and scene writes of "Capture note…" and "Undo last capture". Everything goes through env (env.host for
// blocks and pages, env.plexus().whenOpen for the target drawing, env.apply for the frame), so tests run it with fakes.
// A capture that fails half way deletes the blocks it made before it reports the error.
import { captureFrame, capturePlan, captureSlot, clockText, blockState, frameSig, frameState, leftMessage, onlyFrame, withoutFrame } from "../model/capture-tools.js";
import { zoomPatch } from "../model/frame-tools.js";
import { DEFAULT_PAD, serializeRegion } from "../model/region.js";
import { liveElements } from "../model/scene.js";

const CLOSE_WAIT_MS = 3000;
const OPEN_TIMEOUT_MS = 15000;
const FOCUS_TRIES = 12;
const FOCUS_POLL_MS = 25;

const writers = new WeakMap();
const warn = (what, error) => console.warn(`[plexus] capture ${what} failed`, error);

export function captureWriter(env, seams = {}) {
  const known = writers.get(env);
  if (known && !seams.fresh) return known;
  const sleep = seams.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = seams.now ?? (() => Date.now());
  let last = null;

  const host = () => env.host;
  const api = () => env.api;
  const todayTitle = (date) => {
    try { return api()?.util?.dateToPageTitle?.(date) || ""; } catch { return ""; }
  };

  async function closeEditor() {
    if (!env.editor()) return true;
    try { env.editor()?.outer?.querySelector?.(".bp3-icon-minimize")?.click?.(); } catch (error) { warn("minimize", error); }
    const end = now() + CLOSE_WAIT_MS;
    while (env.editor()) {
      if (now() >= end) return false;
      await sleep(50);
    }
    return true;
  }

  const removeSidebarWindow = (uid) => {
    try { api()?.ui?.rightSidebar?.removeWindow?.({ window: { type: "block", "block-uid": uid } }); } catch (error) { warn("sidebar remove", error); }
  };

  // Writes a block and its children; `made` collects the top uid for the rollback. Returns the uid.
  async function writeTree(parentUid, tree, made) {
    const uid = await host().createBlock({ parentUid, order: "last", string: tree.string });
    made.push(uid);
    for (const child of tree.children ?? []) await host().createBlock({ parentUid: uid, order: "last", string: child });
    return uid;
  }

  async function rollback(made) {
    for (const uid of [...made].reverse()) {
      try { await host().deleteBlock(uid); } catch (error) { warn("rollback", error); }
    }
  }

  async function focusOutline(uid, length) {
    try {
      await host().openBlock(uid, { sidebar: true });
      const ui = api()?.ui;
      let windowId = null;
      for (let i = 0; i < FOCUS_TRIES && !windowId; i += 1) {
        const wins = ui?.rightSidebar?.getWindows?.() ?? [];
        windowId = (Array.isArray(wins) ? wins : []).find((w) => w?.["block-uid"] === uid)?.["window-id"] ?? null;
        if (!windowId) await sleep(FOCUS_POLL_MS);
      }
      if (windowId && typeof ui?.setBlockFocusAndSelection === "function") {
        await ui.setBlockFocusAndSelection({ location: { "block-uid": uid, "window-id": windowId }, selection: { start: length } });
      }
    } catch (error) { warn("focus", error); }
  }

  // The page uid for a target row; makes the page when it does not exist yet. { uid, created }.
  async function resolvePage(target) {
    const existing = host().pageUidByTitle(target.title);
    if (existing) return { uid: existing, created: false };
    const uid = await host().ensurePage(target.title);
    return { uid, created: !target.daily };
  }

  const firstDrawing = (pageUid) => {
    try {
      const list = host().drawingsOn?.(pageUid) ?? [];
      return list[0] ?? host().firstDrawingChild?.(pageUid) ?? null;
    } catch (error) { warn("drawing lookup", error); return null; }
  };

  // values: { target, kind, relation, title }. Resolves to what was written, or null when nothing could be (toasted).
  // Throws (with a message for the form) when a write fails; everything made by then is removed again.
  async function capture({ target, kind, relation = "", title = "" }, { date = new Date(now()) } = {}) {
    if (!target?.title) throw new Error("Pick a target page");
    const today = todayTitle(date);
    if (!today) throw new Error("Could not read today's date page");
    const time = clockText(date);
    const scripted = !!env.scripted?.();
    if (kind === "visual") {
      if (typeof env.plexus?.()?.whenOpen !== "function") throw new Error("Visual capture needs the Plexus editor");
      if (scripted) {
        const uid = host().pageUidByTitle(target.title);
        const drawing = uid ? firstDrawing(uid) : null;
        if (!drawing || env.editor()?.drawingUid !== drawing) {
          env.toast("Visual capture needs a person at the screen; open the target drawing first");
          return null;
        }
      }
    }
    const page = await resolvePage(target);
    const plan = capturePlan({ kind, title, relation, targetTitle: target.title, todayTitle: today, time });
    const todayUid = host().pageUidByTitle(today);
    const isToday = !!todayUid && todayUid === page.uid;
    const made = [];
    const record = { kind, at: now(), blocks: [], frame: null, page: page.created ? page.uid : null };
    try {
      let capturedUid;
      if (kind === "visual") {
        let drawingUid = firstDrawing(page.uid);
        let createdDrawing = false;
        if (!drawingUid) {
          drawingUid = (await host().createDrawing({ parentUid: page.uid, order: "last" }))?.uid;
          if (!drawingUid) throw new Error("Could not make a drawing on that page");
          made.push(drawingUid);
          createdDrawing = true;
        }
        let ed = env.editor();
        if (ed?.drawingUid !== drawingUid) {
          if (ed && !(await closeEditor())) throw new Error("Could not close the open drawing");
          await env.plexus().whenOpen(drawingUid, { sidebar: true, timeoutMs: OPEN_TIMEOUT_MS });
          ed = env.editor();
        }
        if (!ed || ed.drawingUid !== drawingUid) throw new Error("Could not open the page's drawing");
        const frame = captureFrame({ title: plan.title, time, at: captureSlot(env.live(ed.app)), relation, newId: env.newId });
        if (!frame || env.insert(ed, "Capture note", [frame]) === false) throw new Error("Could not add the frame");
        record.frame = { drawingUid, frameId: frame.id, sig: frameSig(frame), createdDrawing };
        if (!scripted) {
          const patch = zoomPatch(frame, ed.app?.state ?? {}, 64);
          if (patch) env.setAppState(ed, patch);
          try { ed.app?.setActiveTool?.({ type: "text" }); } catch (error) { warn("text tool", error); }
          try { ed.el?.focus?.({ preventScroll: true }); } catch (error) { warn("canvas focus", error); }
        }
        const regionString = serializeRegion({ kind: "frame", drawingUid, frameId: frame.id, pad: DEFAULT_PAD, caption: plan.title });
        capturedUid = await host().createRegion(drawingUid, regionString);
        if (!createdDrawing) made.push(capturedUid);
        for (const child of plan.capturedChildren) await host().createBlock({ parentUid: capturedUid, order: "last", string: child });
        record.blocks.push({ uid: capturedUid, string: regionString, children: plan.capturedChildren, label: "the region block" });
      } else {
        const tree = { string: plan.title, children: plan.capturedChildren };
        capturedUid = await writeTree(page.uid, tree, made);
        record.blocks.push({ uid: capturedUid, ...tree, label: "the captured block" });
      }
      let dailyUid = null;
      if (!isToday) {
        const dayUid = todayUid ?? await host().ensurePage(today);
        const tree = plan.daily(capturedUid);
        dailyUid = await writeTree(dayUid, tree, made);
        record.blocks.unshift({ uid: dailyUid, ...tree, label: "the daily line" });
      }
      last = record;
      if (kind === "outline" && !scripted) await focusOutline(capturedUid, plan.title.length);
      return { kind, pageUid: page.uid, uid: capturedUid, dailyUid, drawingUid: record.frame?.drawingUid ?? null, frameId: record.frame?.frameId ?? null };
    } catch (error) {
      await rollback(made);
      if (page.created) {
        try { if (!host().pullBlock(page.uid)?.children?.length) await api()?.data?.page?.delete?.({ page: { uid: page.uid } }); } catch (e) { warn("page rollback", e); }
      }
      if (record.frame && !record.frame.createdDrawing) {
        const ed = env.editor();
        if (ed?.drawingUid === record.frame.drawingUid) env.apply(ed, "Capture note", (c) => withoutFrame(c, record.frame.frameId), { undo: false });
      }
      warn("write", error);
      throw new Error(String(error?.message || "") || "Could not capture the note");
    }
  }

  const elementsOf = (drawingUid) => {
    const ed = env.editor();
    if (ed?.drawingUid === drawingUid) return env.live(ed.app);
    try { return liveElements(host().drawing(drawingUid)?.elements ?? []); } catch { return []; }
  };

  // Removes the capture frame from its drawing. True when it is gone afterwards.
  async function dropFrame(frame) {
    let ed = env.editor();
    if (ed?.drawingUid === frame.drawingUid) return env.apply(ed, "Undo capture", (c) => withoutFrame(c, frame.frameId)) !== false;
    if (ed || env.scripted?.()) return false;
    const plexus = env.plexus?.();
    if (typeof plexus?.whenOpen !== "function") return false;
    let ok = false;
    try {
      await plexus.whenOpen(frame.drawingUid, { sidebar: true, timeoutMs: OPEN_TIMEOUT_MS });
      ed = env.editor();
      if (ed?.drawingUid === frame.drawingUid && frameState(env.live(ed.app), frame.frameId, frame.sig) === "same") {
        ok = env.apply(ed, "Undo capture", (c) => withoutFrame(c, frame.frameId)) !== false;
      }
    } catch (error) { warn("undo open", error); }
    try { await closeEditor(); } catch (error) { warn("undo close", error); }
    removeSidebarWindow(frame.drawingUid);
    return ok;
  }

  // Removes what the last capture wrote, piece by piece, leaving anything edited since. Resolves { done, left, message }.
  async function undo() {
    const rec = last;
    if (!rec) return { done: false, left: [], message: "Nothing to undo yet" };
    last = null;
    const left = [];
    const removeBlock = async (b) => {
      const st = blockState(host().pullBlock(b.uid), b);
      if (st === "changed") { left.push(b.label); return false; }
      if (st === "same") await host().deleteBlock(b.uid);
      return true;
    };
    const daily = rec.blocks.find((b) => b.label === "the daily line");
    const captured = rec.blocks.find((b) => b.label !== "the daily line");
    try {
      if (daily) await removeBlock(daily);
      if (rec.frame) {
        const regionSt = captured ? blockState(host().pullBlock(captured.uid), captured) : "gone";
        const els = elementsOf(rec.frame.drawingUid);
        const fst = frameState(els, rec.frame.frameId, rec.frame.sig);
        if (regionSt === "changed") left.push(captured.label);
        if (fst === "changed") left.push("the frame");
        if (regionSt !== "changed" && fst !== "changed") {
          if (rec.frame.createdDrawing && onlyFrame(els, rec.frame.frameId) && env.editor()?.drawingUid !== rec.frame.drawingUid) {
            await host().deleteBlock(rec.frame.drawingUid);
          } else {
            if (fst === "same" && !(await dropFrame(rec.frame))) left.push("the frame");
            else if (regionSt === "same") await host().deleteBlock(captured.uid);
          }
        }
      } else if (captured) {
        await removeBlock(captured);
      }
      if (rec.page && !left.length) {
        const page = host().pullBlock(rec.page);
        if (page && !page.children.length) await api()?.data?.page?.delete?.({ page: { uid: rec.page } });
      }
    } catch (error) {
      warn("undo", error);
      return { done: false, error: true, left, message: "Could not undo all of the capture" };
    }
    const note = leftMessage(left);
    return { done: true, left, message: note ? `Undid part of the capture. ${note}` : "Undid the last capture" };
  }

  const made = { capture, undo, last: () => last, closeEditor };
  if (!seams.fresh) writers.set(env, made);
  return made;
}
