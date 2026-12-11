// What happens when a snip is released: one region block is written (or the same box's block is reused), ((uid)) goes
// on the clipboard (with the picture as text/html for apps outside Roam), and a toast offers "Insert on today's page",
// "Insert below" (snips taken from a picture in a block) and "Undo".
import { boxFromCorners, nextSnipNumber, snipCaption, snipHtml, snipString } from "../model/snip.js";
import { findByHead, regionHead } from "../model/keep-region.js";

export const SNIP_TOAST_MS = 10000;
export const RICH_COPY_MS = 4000;
const REFS_QUERY = "[:find ?u :in $ ?t :where [?r :block/uid ?t] [?b :block/refs ?r] [?b :block/uid ?u]]";

const blobToDataUrl = (blob, win) => new Promise((resolve) => {
  try {
    const Reader = win?.FileReader ?? globalThis.FileReader;
    if (!Reader || !blob) { resolve(null); return; }
    const reader = new Reader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  } catch { resolve(null); }
});

// A toast with several actions. Each action runs once and closes the toast. Returns { close }.
export function showActionToast({ doc, message, actions = [], ms = SNIP_TOAST_MS, setTimeout: setT = (...a) => globalThis.setTimeout(...a), clearTimeout: clearT = (...a) => globalThis.clearTimeout(...a) }) {
  if (!doc?.createElement || !doc.body) return { close: () => {}, element: null };
  const el = doc.createElement("div");
  el.className = "plexus-portal plexus-toast plexus-toast-info plexus-snip-toast";
  el.setAttribute("role", "status");
  const text = doc.createElement("span");
  text.className = "plexus-snip-toast-text";
  text.textContent = message;
  el.append(text);
  let timer = null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (timer != null) clearT(timer);
    timer = null;
    el.remove();
  };
  for (const action of actions) {
    if (!action || typeof action.run !== "function") continue;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "plexus-toast-action";
    button.textContent = action.label;
    button.addEventListener("mousedown", (e) => e.preventDefault?.());
    button.addEventListener("click", (e) => {
      e.preventDefault?.();
      e.stopPropagation?.();
      if (closed) return;
      close();
      Promise.resolve().then(action.run).catch((error) => console.warn("[plexus] snip action failed", error));
    });
    el.append(button);
  }
  doc.body.append(el);
  timer = setT(close, ms);
  return { close, element: el };
}

// deps: host (regionsOf, createRegion, createBlock, deleteBlock), api (roamAlphaAPI), doc, win, toast(message, opts)
// for errors, thumbnail(uid) -> Blob | null (the region's picture), now().
export function createSnipFlow({ host, api, doc, win = doc?.defaultView ?? null, toast = () => {}, thumbnail = null, now = () => Date.now(), setTimeout: setT, clearTimeout: clearT } = {}) {
  let current = null;

  const timers = setT && clearT ? { setTimeout: setT, clearTimeout: clearT } : {};
  const clipboard = () => win?.navigator?.clipboard ?? globalThis.navigator?.clipboard ?? null;

  const refsTo = (uid) => {
    try {
      const rows = api?.data?.q?.(REFS_QUERY, uid) ?? [];
      return rows.map((r) => (Array.isArray(r) ? r[0] : r)).filter(Boolean);
    } catch { return []; }
  };

  async function copyRef(uid, caption) {
    const ref = `((${uid}))`;
    const cb = clipboard();
    const at = now();
    try {
      await cb?.writeText?.(ref);
    } catch (error) {
      console.warn("[plexus] snip copy failed", error);
      return false;
    }
    // The picture follows as text/html when it can be drawn soon; a later copy by the user is never overwritten.
    if (typeof thumbnail === "function" && typeof cb?.write === "function") {
      Promise.resolve()
        .then(() => thumbnail(uid))
        .then(async (blob) => {
          if (!blob || now() - at > RICH_COPY_MS) return;
          const dataUrl = await blobToDataUrl(blob, win);
          if (!dataUrl || now() - at > RICH_COPY_MS) return;
          const Item = win?.ClipboardItem ?? globalThis.ClipboardItem;
          const BlobCtor = win?.Blob ?? globalThis.Blob;
          if (!Item || !BlobCtor) return;
          await cb.write([new Item({
            "text/plain": new BlobCtor([ref], { type: "text/plain" }),
            "text/html": new BlobCtor([snipHtml(uid, dataUrl, { caption })], { type: "text/html" }),
          })]);
        })
        .catch((error) => console.warn("[plexus] snip picture copy failed", error));
    }
    return true;
  }

  async function insertToday(uid, made) {
    const date = new Date(now());
    let pageUid;
    let title;
    try {
      pageUid = api.util.dateToPageUid(date);
      title = api.util.dateToPageTitle(date);
    } catch (error) {
      console.warn("[plexus] today lookup failed", error);
      toast("Could not find today's page", { kind: "error" });
      return null;
    }
    try {
      const exists = !!api.data.pull("[:node/title]", [":block/uid", pageUid])?.[":node/title"];
      if (!exists) await api.data.page.create({ page: { title, uid: pageUid } });
      const blockUid = await host.createBlock({ parentUid: pageUid, order: "last", string: `((${uid}))` });
      made.push(blockUid);
      return blockUid;
    } catch (error) {
      console.warn("[plexus] insert on today's page failed", error);
      toast("Could not add it to today's page", { kind: "error" });
      return null;
    }
  }

  async function insertBelow(uid, blockUid, made) {
    try {
      const raw = api.data.pull("[:block/order {:block/_children [:block/uid]}]", [":block/uid", blockUid]);
      const parents = raw?.[":block/_children"];
      const parent = Array.isArray(parents) ? parents[0] : parents;
      const parentUid = parent?.[":block/uid"];
      if (!parentUid) throw new Error("no parent");
      const order = (Number(raw[":block/order"]) || 0) + 1;
      const made1 = await host.createBlock({ parentUid, order, string: `((${uid}))` });
      made.push(made1);
      return made1;
    } catch (error) {
      console.warn("[plexus] insert below failed", error);
      toast("Could not add the block", { kind: "error" });
      return null;
    }
  }

  async function undo(state) {
    for (const blockUid of state.made.splice(0)) {
      try { await host.deleteBlock(blockUid); } catch (error) { console.warn("[plexus] snip undo failed", error); }
    }
    if (!state.created) return true;
    const used = refsTo(state.uid);
    if (used.length) {
      toast(`Kept the snip: ${used.length} block${used.length === 1 ? "" : "s"} use it`);
      return false;
    }
    try {
      await host.deleteBlock(state.uid);
      return true;
    } catch (error) {
      console.warn("[plexus] snip undo failed", error);
      toast("Could not undo the snip", { kind: "error" });
      return false;
    }
  }

  // Writes (or finds) the snip of rect on the drawing and offers the follow-ups. belowOf: the block holding the picture the
  // snip was taken from, for "Insert below". quiet (a scripted run): no clipboard, no toast. Resolves { uid, created } or null.
  async function snip({ drawingUid, rect, elements = [], belowOf = null, quiet = false } = {}) {
    const box = rect ? boxFromCorners({ x: rect.x1, y: rect.y1 }, { x: rect.x2, y: rect.y2 }) : null;
    if (!box) { toast("Drag a bigger box to snip"); return null; }
    let regions = [];
    try { regions = host.regionsOf(drawingUid) ?? []; } catch { regions = []; }
    const head = regionHead(snipString({ drawingUid, box, caption: "" }));
    if (!head) { toast("Could not snip this drawing", { kind: "error" }); return null; }
    let uid = findByHead(regions.map((r) => ({ uid: r.uid, string: r.string ?? "" })), head)?.uid ?? null;
    let caption = "";
    const created = !uid;
    if (!uid) {
      caption = snipCaption(elements, [box[0], box[1], box[0] + box[2], box[1] + box[3]], nextSnipNumber(regions));
      const string = snipString({ drawingUid, box, caption });
      try {
        uid = await host.createRegion(drawingUid, string);
      } catch (error) {
        console.warn("[plexus] snip write failed", error);
        toast("Could not save the snip, try again", { kind: "error" });
        return null;
      }
    } else {
      caption = regions.find((r) => r.uid === uid)?.region?.caption ?? "";
    }
    const state = { uid, created, made: [] };
    if (quiet) return { uid, created, state, actions: [] };
    const copied = await copyRef(uid, caption);
    const message = copied
      ? (created ? "Snipped. Paste it in any block." : "Same snip as before. Paste it in any block.")
      : "Snipped, but the clipboard was blocked.";
    const actions = offer(state, message, { belowOf });
    return { uid, created, state, actions };
  }

  // The toast after a snip, and again after an insert (so Undo stays one click away).
  function offer(state, message, { belowOf = null, inserted = false } = {}) {
    current?.close?.();
    const actions = [];
    if (!inserted) {
      actions.push({ label: "Insert on today's page", run: async () => { if (await insertToday(state.uid, state.made)) offer(state, "Added to today's page.", { inserted: true }); } });
      if (belowOf) actions.push({ label: "Insert below", run: async () => { if (await insertBelow(state.uid, belowOf, state.made)) offer(state, "Added below.", { inserted: true }); } });
    }
    if (state.created || state.made.length) actions.push({ label: "Undo", run: () => undo(state) });
    current = showActionToast({ doc, message, actions, ...timers });
    return actions;
  }

  return {
    snip,
    undo,
    dispose() { current?.close?.(); current = null; },
  };
}
