// The same drill list inside Roam's own block editor. When Roam's (( list is open and one of its results is a drawing,
// a "Frames and regions" row joins the list; Alt+Right (Right, when the highlighted result is a drawing) or a click on
// it lists that drawing's frames and saved regions. Picking one writes ((regionUid)) into the block being edited.
import { parseInputId } from "../model/browse-anywhere.js";
import { applyPick, findTrigger } from "../model/suggest.js";
import { DRILL_LABEL, isDrawingString } from "../model/suggest-drill.js";
import { createDrillSession } from "./suggest-drill.js";

export const NATIVE_SELECTOR = "textarea.rm-block-input";
const POPUP = ".rm-autocomplete__results:not(.plexus-portal)";
const HINT_CLASS = "plexus-drill-hintrow";
const FIND_MS = 150;
const POPUP_MS = 60;
const POPUP_TRIES = 4;
const warn = (what, error) => console.warn(`[plexus] block drill ${what} failed`, error);

function setValue(el, v) {
  for (let p = Object.getPrototypeOf(el); p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, "value");
    if (d?.set) { d.set.call(el, v); return; }
  }
  el.value = v;
}

// The highlighted result of Roam's list: a row marked active or selected, else the one with its own background.
function activeResult(popup) {
  const rows = Array.from(popup.querySelectorAll?.(".rm-autocomplete-result") ?? []);
  for (const r of rows) {
    const holder = r.parentElement ?? r;
    const cls = String(holder.className ?? "");
    if (holder.getAttribute?.("aria-selected") === "true" || /active|selected|highlight/i.test(cls)) return holder;
    if (holder.style?.backgroundColor) return holder;
  }
  return null;
}

export function createNativeDrill({ doc, api, data, place, setTimeout: setT = (...a) => globalThis.setTimeout(...a), clearTimeout: clearT = (...a) => globalThis.clearTimeout(...a), zIndex = 1010 } = {}) {
  const view = doc.defaultView;
  const attached = new Set();

  function attach(el) {
    let timer = null;
    let tries = 0;
    let seq = 0;
    let drawings = [];
    let hint = null;
    let session = null;
    let hidden = null;
    let dead = false;

    const connected = () => el.isConnected !== false;
    const popup = () => { try { return doc.querySelector?.(POPUP) ?? null; } catch { return null; } };
    const clearTimer = () => { if (timer != null) { clearT(timer); timer = null; } };

    function removeHint() {
      if (hint) { try { hint.remove(); } catch { /* already gone */ } hint = null; }
    }

    function showPopup() {
      if (hidden) { try { hidden.style.display = ""; } catch { /* already gone */ } hidden = null; }
    }

    function endSession() {
      if (!session) return;
      const s = session;
      session = null;
      s.destroy();
      showPopup();
    }

    function reset() {
      seq++;
      clearTimer();
      drawings = [];
      removeHint();
    }

    function decorate() {
      timer = null;
      if (dead || session || !drawings.length || !connected()) return;
      const list = popup();
      if (!list) {
        if (++tries < POPUP_TRIES) timer = setT(decorate, POPUP_MS);
        return;
      }
      removeHint();
      const row = doc.createElement("div");
      row.className = `dont-unfocus-block ${HINT_CLASS}`;
      row.setAttribute("role", "button");
      row.setAttribute("aria-label", `${DRILL_LABEL}: list the frames and saved regions of the drawing. Alt+Right arrow.`);
      row.setAttribute("title", "Alt+Right arrow");
      const inner = doc.createElement("div");
      inner.className = "rm-autocomplete-result plexus-drill-hintrow-inner";
      const label = doc.createElement("span");
      label.textContent = DRILL_LABEL;
      const keys = doc.createElement("span");
      keys.className = "plexus-drill-keys";
      keys.setAttribute("aria-hidden", "true");
      keys.textContent = "Alt →";
      inner.append(label, keys);
      row.append(inner);
      row.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      row.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); enter(); });
      (list.querySelector?.(".rm-autocomplete__results-scroll") ?? list).append(row);
      hint = row;
    }

    // What the person typed after (( decides which drawings the list may hold.
    function find(query, mine) {
      const run = async () => {
        let found = [];
        try {
          const res = await api.data.async.search({ "search-str": query, "search-pages": false, "search-blocks": true, "hide-code-blocks": true, limit: 12 });
          for (const r of res || []) {
            const uid = r?.[":block/uid"] ?? r?.uid;
            if (typeof uid === "string" && uid && isDrawingString(r?.[":block/string"] ?? r?.string)) found.push({ uid, title: "" });
          }
        } catch (error) { warn("search", error); found = []; }
        if (mine !== seq || dead || session) return;
        for (const d of found.slice(0, 3)) {
          try {
            const pulled = await api.data.pull("[{:block/page [:node/title]}]", [":block/uid", d.uid]);
            d.title = pulled?.[":block/page"]?.[":node/title"] ?? "";
          } catch { /* the title is decoration */ }
        }
        if (mine !== seq || dead || session) return;
        drawings = found.slice(0, 6);
        tries = 0;
        if (drawings.length) decorate();
        else removeHint();
      };
      return run();
    }

    function onInput() {
      if (dead) return;
      const trig = findTrigger(el.value ?? "", el.selectionStart);
      if (session) {
        if (!trig || trig.kind !== "block" || trig.start !== session.start) { endSession(); reset(); return; }
        session.setQuery(trig.query);
        return;
      }
      reset();
      if (!trig || trig.kind !== "block" || !trig.query.trim()) return;
      const mine = seq;
      const q = trig.query.trim();
      timer = setT(() => { timer = null; find(q, mine); }, FIND_MS);
    }

    function enter() {
      if (session || dead || !drawings.length) return false;
      const trig = findTrigger(el.value ?? "", el.selectionStart);
      if (!trig || trig.kind !== "block") return false;
      let s;
      try {
        s = createDrillSession({
          doc, view, data, targets: drawings, base: trig.query, zIndex,
          place: (target) => place?.({ doc, view, el, target }),
          toast: (message) => console.warn(`[plexus] ${message}`),
          onPick: (ref) => pickRef(ref),
          onBack: () => { endSession(); drawings = []; onInput(); },
          onClose: () => { endSession(); },
          onGone: () => { endSession(); reset(); },
        });
      } catch (error) { warn("open", error); return false; }
      s.start = trig.start;
      removeHint();
      const list = popup();
      if (list) { hidden = list; list.style.display = "none"; }
      session = s;
      return true;
    }

    async function pickRef(ref) {
      const text = el.value ?? "";
      const caret = el.selectionStart ?? text.length;
      const trig = findTrigger(text, caret);
      const uid = /^\(\(([^()]+)\)\)$/.exec(ref)?.[1];
      endSession();
      reset();
      if (!trig || !uid) return;
      const out = applyPick(text, caret, trig, { kind: "block", uid }, "");
      const parsed = parseInputId(el.id);
      try {
        if (parsed && api.data?.block?.update) {
          await api.data.block.update({ block: { uid: parsed.uid, string: out.text } });
          api.ui?.setBlockFocusAndSelection?.({ location: { "block-uid": parsed.uid, "window-id": parsed.windowId }, selection: { start: out.caret } });
          return;
        }
      } catch (error) { warn("write", error); }
      setValue(el, out.text);
      el.setSelectionRange?.(out.caret, out.caret);
      el.dispatchEvent?.(new view.Event("input", { bubbles: true }));
    }

    const onKey = (e) => {
      if (dead || e.target !== el || e.isComposing || e.keyCode === 229) return;
      if (session) {
        if (session.key(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
        return;
      }
      if (!hint || e.key !== "ArrowRight" || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (el.selectionStart !== el.selectionEnd) return;
      let ok = e.altKey;
      if (!ok) {
        const list = popup();
        const row = list ? activeResult(list) : null;
        ok = !!row && isDrawingString(String(row.textContent ?? "").trim());
      }
      if (ok && enter()) { e.preventDefault(); e.stopImmediatePropagation(); }
    };

    const onOut = () => {
      setT(() => { if (!dead && doc.activeElement !== el) { endSession(); reset(); } }, 0);
    };

    el.addEventListener("input", onInput);
    el.addEventListener("focusout", onOut);
    view.addEventListener("keydown", onKey, true);

    function detach() {
      if (dead) return;
      endSession();
      reset();
      dead = true;
      el.removeEventListener("input", onInput);
      el.removeEventListener("focusout", onOut);
      view.removeEventListener("keydown", onKey, true);
      attached.delete(detach);
    }
    attached.add(detach);
    return detach;
  }

  return {
    attach,
    dispose() { for (const d of [...attached]) d(); },
  };
}
