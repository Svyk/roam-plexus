// The Slides tab of the side panel: two columns of live slide thumbnails in deck order, drag or Alt+Up/Down to reorder,
// the build count of each slide, an inline speaker-notes field, a deck list (several named decks on one drawing), a
// button that fits a slide frame to the screen shape, and Present buttons (click: from the start, Alt+click: from this
// slide). While a presentation runs the slide on screen is highlighted. All reading and writing goes through deps, so the
// tab never touches the host directly. The pure logic is src/model/slide-decks.js and src/model/slide-steps.js.
// Thumbnails come from deps.thumb and are cached per slide version: a drag on the canvas redraws nothing, and a slide is
// drawn again only after an edit that changed it, once the scene has been quiet for a moment.
import { uiIconSvg } from "../model/ui-icons.js";
import { ASPECTS, DEFAULT_ASPECT, deckFrames, frameChoices, stepCounts } from "../model/slide-decks.js";
import { sorterRows } from "../model/slide-steps.js";

const DRAG_TYPE = "text/plexus-slide-panel";
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const PAGE = 60;
const QUIET_MS = 450;
const COLUMNS = 2;
const FALLBACK_MARKS = Object.freeze({ play: "▶", plus: "+", trash: "Delete", maximize: "Fit", x: "×" });

const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Rows of the slides shown: slide order of the whole drawing, or the order of a named deck.
export function panelRows(elements, deck) {
  const all = sorterRows(elements);
  const counts = stepCounts(elements);
  let list = all;
  if (deck) {
    const byId = new Map(all.map((r) => [r.id, r]));
    list = (deck.ids ?? []).map((id) => byId.get(id)).filter(Boolean);
  }
  return list.map((r, i) => ({ ...r, index: i, steps: counts.get(r.id) ?? 0 }));
}

// One string that changes when anything the cards show changes.
export const rowsSignature = (rows, deckKey = "") => `${deckKey}\n${rows.map((r) => `${r.id}:${r.key}:${r.name}:${r.skip ? 1 : 0}:${r.steps}`).join("|")}`;

// createSlidesTab(deps) -> tab spec for registerPanelTab. deps:
//   doc, editor() -> ed | null, elements(ed) -> every element, onScene(ed, cb) -> off | null,
//   decks() -> [{ uid, name, aspect, ids }], saveDeck(deck | null, name) -> Promise<bool>,
//   write(label, next, { select }) -> bool, select(ids), reveal(ids), thumb(row) -> Promise<Blob|null>,
//   notes: { read(frameId) -> { children } | null, write(frameId, text) -> Promise<bool> },
//   present({ deck, from }) (from is a frame id or null), ask(title, label, value) -> Promise<string | null>,
//   fit(frameId, aspect) -> bool, move(deckName, frameId, to) -> bool, focusCanvas(), later(fn, ms) -> cancel (optional).
export function createSlidesTab(deps) {
  const doc = deps.doc;
  let ui = null;

  const render = (pane, ctx) => { ui?.dispose(); ui = build(pane, ctx); };
  return {
    id: "slides",
    title: "Slides",
    render,
    onShow: () => ui?.shown(),
    refresh: () => ui?.refresh(true),
    dispose: () => { ui?.dispose(); ui = null; },
    setPresenting: (frameId) => ui?.setPresenting(frameId),
    state: () => ui?.state() ?? null,
  };

  function build(pane, ctx) {
    const listeners = [];
    const cardListeners = [];
    const mk = (tag, className, text) => {
      const n = doc.createElement(tag);
      if (className) n.className = className;
      if (text != null) n.textContent = String(text);
      return n;
    };
    const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push([node, type, fn, opts]); };
    const onCard = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); cardListeners.push([node, type, fn, opts]); };
    const view = doc.defaultView ?? null;
    const later = deps.later ?? ((fn, ms) => {
      const h = setTimeout(fn, ms);
      return () => clearTimeout(h);
    });
    const icon = (name, size = 14) => {
      const span = mk("span", "plexus-slp-icon");
      const svg = uiIconSvg(name, { size, strokeWidth: 1.75 });
      // An icon the set does not draw yet shows a short text mark instead, so the button is never blank.
      if (svg) span.innerHTML = svg; else span.textContent = FALLBACK_MARKS[name] ?? "";
      span.setAttribute?.("aria-hidden", "true");
      return span;
    };

    // ---- state
    const state = { deck: "", focus: null, shown: PAGE, presenting: null, confirm: false, ask: false };
    let decks = [];
    let rows = [];
    let sig = "";
    let dead = false;
    let off = null;
    let subEd = null;
    let cancelQuiet = null;
    let observer = null;
    const cache = new Map();
    const pending = new Set();
    const queue = [];
    const cards = new Map();
    let pumping = false;
    let dragId = null;

    // ---- nodes
    const root = pane;
    root.className = `${root.className ?? ""} plexus-slp`.trim();
    const bar = mk("div", "plexus-slp-bar");
    const deckSel = mk("select", "plexus-slp-deck");
    deckSel.setAttribute("aria-label", "Deck");
    const aspectSel = mk("select", "plexus-slp-aspect");
    aspectSel.setAttribute("aria-label", "Screen shape of this deck");
    aspectSel.title = "Screen shape used by Fit to screen";
    for (const key of Object.keys(ASPECTS)) { const o = mk("option", null, key); o.value = key; aspectSel.append(o); }
    const mkBtn = (cls, label, title, name) => {
      const b = mk("button", `plexus-slp-btn ${cls}`);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-label", title);
      if (name) b.append(icon(name));
      if (label) b.append(mk("span", "plexus-slp-btn-text", label));
      return b;
    };
    const presentBtn = mkBtn("plexus-slp-present", "Present", "Present from the start. Alt+click: from the selected slide", "play");
    const newBtn = mkBtn("plexus-slp-new", "", "New deck", "plus");
    const renameBtn = mkBtn("plexus-slp-rename", "Rename", "Rename this deck");
    const delBtn = mkBtn("plexus-slp-delete", "", "Delete this deck (slides stay in the drawing)", "trash");
    bar.append(deckSel, newBtn, renameBtn, delBtn, aspectSel, presentBtn);
    const info = mk("div", "plexus-slp-info");
    info.setAttribute("role", "status");
    const list = mk("div", "plexus-slp-list");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Slides");
    const more = mk("button", "plexus-slp-more", "Show more");
    more.type = "button";
    more.hidden = true;
    const addRow = mk("div", "plexus-slp-add");
    const addSel = mk("select", "plexus-slp-add-select");
    addSel.setAttribute("aria-label", "Slide to add to this deck");
    const addBtn = mkBtn("plexus-slp-add-btn", "Add", "Add the chosen slide to this deck", "plus");
    addRow.append(addSel, addBtn);
    const empty = mk("div", "plexus-slp-empty", "No frames in this drawing yet");
    empty.hidden = true;
    root.append(bar, info, list, more, addRow, empty);

    // ---- reading
    const edit = () => { try { return deps.editor?.() ?? null; } catch { return null; } };
    const sceneNow = (ed) => { try { return deps.elements?.(ed) ?? []; } catch { return []; } };
    const currentDeck = () => (state.deck ? decks.find((d) => d.name === state.deck) ?? null : null);
    const readDecks = () => {
      try { decks = deps.decks?.() ?? []; } catch (error) { console.warn("[plexus] slides decks read failed", error); decks = []; }
      if (state.deck && !decks.some((d) => d.name === state.deck)) state.deck = "";
    };

    const paintDeckBar = () => {
      deckSel.replaceChildren?.();
      const all = mk("option", null, "All slides");
      all.value = "";
      deckSel.append(all);
      for (const d of decks) { const o = mk("option", null, d.name); o.value = d.name; deckSel.append(o); }
      deckSel.value = state.deck;
      const deck = currentDeck();
      aspectSel.hidden = !deck;
      renameBtn.hidden = !deck;
      delBtn.hidden = !deck;
      if (deck) aspectSel.value = deck.aspect ?? DEFAULT_ASPECT;
      delBtn.title = state.confirm ? "Click again to delete this deck" : "Delete this deck (slides stay in the drawing)";
      delBtn.setAttribute("aria-label", delBtn.title);
      if (state.confirm) delBtn.setAttribute("data-confirm", "1"); else delBtn.removeAttribute?.("data-confirm");
      addRow.hidden = !deck;
      if (deck) {
        addSel.replaceChildren?.();
        const choices = frameChoices(sceneNow(edit()), deck);
        const first = mk("option", null, choices.length ? "Add a slide…" : "Every slide is in this deck");
        first.value = "";
        addSel.append(first);
        for (const f of choices) { const o = mk("option", null, String(f.name ?? "").trim() || "Untitled frame"); o.value = f.id; addSel.append(o); }
        addSel.value = "";
        addSel.disabled = !choices.length;
        addBtn.disabled = !choices.length;
      }
    };

    // ---- thumbnails: one at a time, each drawn once per slide version
    const paint = (row, url) => {
      const entry = cards.get(row.id);
      if (!entry || entry.row.key !== row.key) return;
      if (url) {
        const img = mk("img", "plexus-slp-img");
        img.src = url;
        img.alt = "";
        img.draggable = false;
        entry.thumb.replaceChildren?.(img, ...entry.chrome);
        entry.thumb.setAttribute?.("data-state", "ready");
      } else {
        entry.thumb.setAttribute?.("data-state", "failed");
      }
    };
    const pump = async () => {
      if (pumping || dead) return;
      pumping = true;
      while (queue.length && !dead) {
        const row = queue.shift();
        if (!cards.has(row.id)) { pending.delete(row.key); continue; }
        if (cache.has(row.key)) { pending.delete(row.key); paint(row, cache.get(row.key)); continue; }
        let url = null;
        try {
          const blob = await deps.thumb?.(row);
          if (blob && !dead) url = view.URL.createObjectURL(blob);
        } catch (error) { console.warn("[plexus] slides thumbnail failed", error); }
        pending.delete(row.key);
        cache.set(row.key, url);
        paint(row, url);
      }
      pumping = false;
    };
    const wantThumb = (row) => {
      if (cache.has(row.key)) { paint(row, cache.get(row.key)); return; }
      if (pending.has(row.key)) return;
      pending.add(row.key);
      queue.push(row);
      pump();
    };
    const dropStale = (keep) => {
      for (const [key, url] of [...cache]) {
        if (keep.has(key)) continue;
        cache.delete(key);
        if (url) { try { view.URL.revokeObjectURL(url); } catch { /* already gone */ } }
      }
    };

    // ---- notes: read when a card comes into view, written when the field loses focus
    const loadNotes = (row, field) => {
      let read = null;
      try { read = deps.notes?.read?.(row.id) ?? null; } catch (error) { console.warn("[plexus] slide notes read failed", error); }
      const kids = read?.children ?? [];
      const text = kids.map((c) => String(c?.string ?? "")).join("\n");
      const nested = kids.some((c) => (Array.isArray(c?.children) && c.children.length) || c?.hasChildren);
      field.value = text;
      field.defaultValue = text;
      field.readOnly = nested;
      if (nested) field.title = "These notes have blocks under them. Edit them in the block";
      field.setAttribute?.("data-loaded", "1");
    };

    // ---- actions
    const act = (fn) => {
      try { return fn(); } catch (error) { console.warn("[plexus] slides action failed", error); return null; }
    };
    const focusCard = (id) => {
      state.focus = id;
      for (const [rid, e] of cards) e.card.setAttribute?.("tabindex", rid === id ? "0" : "-1");
      const entry = cards.get(id);
      entry?.card.focus?.();
      entry?.card.scrollIntoView?.({ block: "nearest" });
    };
    const paintPresenting = () => {
      for (const [id, e] of cards) {
        if (id === state.presenting) e.card.setAttribute?.("data-presenting", "1");
        else e.card.removeAttribute?.("data-presenting");
      }
    };
    const present = (from) => act(() => deps.present?.({ deck: state.deck, from }));
    const select = (id) => {
      state.focus = id;
      act(() => deps.select?.([id]));
      act(() => deps.reveal?.([id]));
    };
    const move = (id, to) => {
      const ok = act(() => deps.move?.(state.deck, id, to));
      if (ok === false) return;
      state.focus = id;
      // The write is one step; the cards follow as soon as the scene or the deck block reports it.
      refresh(true);
      focusCard(id);
    };
    const shift = (id, delta) => {
      const at = rows.findIndex((r) => r.id === id);
      if (at < 0) return;
      const to = Math.min(rows.length - 1, Math.max(0, at + delta));
      if (to !== at) move(id, to);
    };
    const fit = (id) => {
      const aspect = ASPECTS[currentDeck()?.aspect ?? DEFAULT_ASPECT];
      const ok = act(() => deps.fit?.(id, aspect));
      if (ok) refresh(true);
    };

    const startNameAsk = async (title, value, then) => {
      if (state.ask) return;
      state.ask = true;
      let name = null;
      try { name = await deps.ask?.(title, "Deck name", value); } catch (error) { console.warn("[plexus] deck name prompt failed", error); } finally { state.ask = false; }
      if (dead || name == null) return;
      await then(String(name));
    };
    const saveDeck = async (deck, name) => {
      let ok = false;
      try { ok = await deps.saveDeck?.(deck, name); } catch (error) { console.warn("[plexus] deck save failed", error); }
      if (dead) return ok;
      refresh(true);
      return ok;
    };

    // ---- drawing the cards
    function renderCards() {
      for (const [node, type, fn, opts] of cardListeners.splice(0)) node.removeEventListener?.(type, fn, opts);
      observer?.disconnect?.();
      observer = null;
      cards.clear();
      queue.length = 0;
      pending.clear();
      list.replaceChildren?.();
      const shown = rows.slice(0, state.shown);
      const Observer = view?.IntersectionObserver;
      if (Observer) {
        observer = new Observer((entries) => {
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            const entry = [...cards.values()].find((c) => c.card === en.target);
            observer?.unobserve?.(en.target);
            if (entry) { wantThumb(entry.row); if (!entry.field.getAttribute?.("data-loaded")) loadNotes(entry.row, entry.field); }
          }
        }, { root: list, rootMargin: "160px" });
      }
      const deck = currentDeck();
      shown.forEach((row, i) => {
        const card = mk("div", `plexus-slp-card${row.skip ? " plexus-slp-skip" : ""}`);
        card.setAttribute?.("role", "option");
        card.setAttribute?.("aria-selected", String(row.id === state.focus));
        card.setAttribute?.("aria-label", `${i + 1}. ${row.name.trim() || `Slide ${i + 1}`}${row.skip ? " (skipped)" : ""}${row.steps ? `, ${plural(row.steps, "step")}` : ""}`);
        card.setAttribute?.("tabindex", row.id === state.focus ? "0" : "-1");
        card.setAttribute?.("data-slide", row.id);
        card.draggable = true;
        const box = mk("div", "plexus-slp-thumb");
        box.style.aspectRatio = String(row.aspect > 0 ? row.aspect : 16 / 9);
        box.setAttribute?.("data-state", "loading");
        const num = mk("span", "plexus-slp-num", String(i + 1));
        const chrome = [num];
        if (row.steps) {
          const steps = mk("span", "plexus-slp-steps", plural(row.steps, "step"));
          steps.title = `${plural(row.steps, "build step")}: shapes come in or go away one step at a time`;
          chrome.push(steps);
        }
        const tools = mk("div", "plexus-slp-tools");
        const play = mkBtn("plexus-slp-play", "", "Present from the start. Alt+click: from this slide", "play");
        const fitBtn = mkBtn("plexus-slp-fit", "", `Fit this frame to the screen shape (${currentDeck()?.aspect ?? DEFAULT_ASPECT})`, "maximize");
        tools.append(play, fitBtn);
        chrome.push(tools);
        if (deck) {
          const rm = mkBtn("plexus-slp-remove", "", "Take this slide out of the deck", "x");
          tools.append(rm);
          onCard(rm, "click", (e) => {
            e.stopPropagation?.();
            const next = { ...deck, ids: deck.ids.filter((x) => x !== row.id) };
            saveDeck(next, deck.name);
          });
        }
        box.append(...chrome);
        const label = mk("div", "plexus-slp-label", row.name.trim() || `Slide ${i + 1}`);
        const field = mk("textarea", "plexus-slp-notes");
        field.rows = 2;
        field.placeholder = "Speaker notes";
        field.setAttribute?.("aria-label", `Speaker notes for ${row.name.trim() || `slide ${i + 1}`}`);
        field.draggable = false;
        card.append(box, label, field);
        list.append(card);
        cards.set(row.id, { card, thumb: box, chrome, row, field });

        onCard(card, "focus", () => { state.focus = row.id; });
        onCard(box, "click", (e) => { e.stopPropagation?.(); focusCard(row.id); select(row.id); });
        onCard(card, "dblclick", (e) => { if (["textarea", "button", "input"].includes(tagOf(e.target))) return; e.stopPropagation?.(); present(row.id); });
        onCard(play, "click", (e) => { e.stopPropagation?.(); present(e.altKey ? row.id : null); });
        onCard(fitBtn, "click", (e) => { e.stopPropagation?.(); fit(row.id); });
        const commit = async () => {
          if (field.readOnly || field.value === field.defaultValue) return;
          let ok = false;
          try { ok = await deps.notes?.write?.(row.id, field.value); } catch (error) { console.warn("[plexus] slide notes write failed", error); }
          if (dead) return;
          if (ok) { field.defaultValue = field.value; field.removeAttribute?.("data-error"); } else field.setAttribute?.("data-error", "1");
        };
        onCard(field, "blur", commit);
        onCard(field, "keydown", (e) => {
          e.stopPropagation?.();
          if (e.key === "Escape") { e.preventDefault?.(); field.value = field.defaultValue; focusCard(row.id); }
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault?.(); commit(); focusCard(row.id); }
        });
        onCard(card, "dragstart", (e) => {
          if (tagOf(e.target) === "textarea") { e.preventDefault?.(); return; }
          try { e.dataTransfer?.setData?.(DRAG_TYPE, row.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; } catch { /* drag data is optional */ }
          card.setAttribute?.("data-dragging", "1");
          dragId = row.id;
        });
        onCard(card, "dragend", () => { card.removeAttribute?.("data-dragging"); dragId = null; });
        onCard(card, "dragover", (e) => { if (dragId && dragId !== row.id) e.preventDefault?.(); });
        onCard(card, "drop", (e) => {
          const from = dragId;
          dragId = null;
          if (!from || from === row.id) return;
          e.preventDefault?.();
          e.stopPropagation?.();
          move(from, i);
        });
        if (observer) observer.observe(card);
      });
      more.hidden = rows.length <= shown.length;
      more.textContent = `Show more (${rows.length - shown.length} left)`;
      if (!observer) {
        for (const row of shown.slice(0, 12)) { wantThumb(row); const entry = cards.get(row.id); if (entry) loadNotes(row, entry.field); }
      }
      if (!state.focus || !cards.has(state.focus)) state.focus = shown[0]?.id ?? null;
      paintPresenting();
      dropStale(new Set(rows.map((r) => r.key)));
    }

    // ---- refresh: only when something a card shows has changed
    function refresh(force = false) {
      if (dead) return;
      const ed = edit();
      readDecks();
      const els = ed ? sceneNow(ed) : [];
      const deck = currentDeck();
      rows = panelRows(els, deck);
      const total = deckFrames(els, null).frames.length;
      const next = rowsSignature(rows, `${state.deck}|${decks.map((d) => `${d.name}:${d.aspect}`).join(",")}|${state.confirm ? 1 : 0}`);
      const missing = deck ? deckFrames(els, deck).missing : 0;
      if (!force && next === sig) return;
      sig = next;
      paintDeckBar();
      info.textContent = deck
        ? `${plural(rows.length, "slide")} in this deck${missing ? `, ${plural(missing, "slide")} no longer in the drawing` : ""}`
        : plural(rows.length, "slide");
      empty.hidden = total > 0 || !!deck;
      renderCards();
    }

    const onScene = () => {
      if (cancelQuiet || dead) return;
      cancelQuiet = later(() => {
        cancelQuiet = null;
        if (dead) return;
        if (!ctx?.isActive?.()) { unsubscribe(); return; }
        refresh(false);
      }, QUIET_MS);
    };
    const subscribe = () => {
      const ed = edit();
      if (!ed) return;
      if (off && subEd === ed) return;
      unsubscribe();
      try { off = deps.onScene?.(ed, onScene) ?? null; } catch { off = null; }
      subEd = ed;
    };
    function unsubscribe() {
      if (off) { try { off(); } catch { /* already gone */ } }
      off = null;
      subEd = null;
    }

    // ---- bar events
    on(deckSel, "change", () => { state.deck = deckSel.value; state.confirm = false; state.shown = PAGE; state.focus = null; refresh(true); });
    on(aspectSel, "change", () => {
      const deck = currentDeck();
      if (!deck) return;
      saveDeck({ ...deck, aspect: aspectSel.value }, deck.name);
    });
    on(newBtn, "click", (e) => {
      e.stopPropagation?.();
      startNameAsk("New deck", "", async (name) => {
        const ids = rows.map((r) => r.id);
        const ok = await saveDeck({ name, aspect: DEFAULT_ASPECT, ids }, name);
        if (ok) { readDecks(); const made = decks.find((d) => d.name.toLowerCase() === name.trim().toLowerCase()); if (made) { state.deck = made.name; refresh(true); } }
      });
    });
    on(renameBtn, "click", (e) => {
      e.stopPropagation?.();
      const deck = currentDeck();
      if (!deck) return;
      startNameAsk("Rename deck", deck.name, async (name) => {
        const cleaned = name.trim();
        if (!cleaned || cleaned === deck.name) return;
        const ok = await saveDeck({ ...deck, name: cleaned }, deck.name);
        if (ok) { readDecks(); state.deck = decks.find((d) => d.name.toLowerCase() === cleaned.toLowerCase())?.name ?? ""; refresh(true); }
      });
    });
    on(delBtn, "click", async (e) => {
      e.stopPropagation?.();
      const deck = currentDeck();
      if (!deck) return;
      if (!state.confirm) { state.confirm = true; refresh(true); return; }
      state.confirm = false;
      const ok = await saveDeck(null, deck.name);
      if (ok) { state.deck = ""; refresh(true); }
    });
    on(presentBtn, "click", (e) => { e.stopPropagation?.(); present(e.altKey ? state.focus : null); });
    on(addBtn, "click", (e) => {
      e.stopPropagation?.();
      const deck = currentDeck();
      const id = addSel.value;
      if (!deck || !id) return;
      saveDeck({ ...deck, ids: [...deck.ids, id] }, deck.name);
    });
    on(more, "click", (e) => { e.stopPropagation?.(); state.shown += PAGE; renderCards(); focusCard(state.focus); });

    const keydown = (e) => {
      e.stopPropagation?.();
      if (e.isComposing || e.keyCode === 229) return;
      const t = tagOf(e.target);
      if (t === "textarea" || t === "input" || t === "select") return;
      const ids = rows.map((r) => r.id);
      const at = ids.indexOf(state.focus);
      if (e.key === "Escape") { e.preventDefault?.(); act(() => deps.focusCanvas?.()); return; }
      if (t === "button" && (e.key === "Enter" || e.key === " ")) return;
      if (at < 0) return;
      const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" ? -COLUMNS : e.key === "ArrowDown" ? COLUMNS : 0;
      if (step) {
        e.preventDefault?.();
        if (e.altKey) {
          // Alt+Up and Alt+Down (and Alt+Left and Alt+Right) move the slide one place earlier or later.
          shift(state.focus, step < 0 ? -1 : 1);
        } else {
          const next = ids[Math.min(ids.length - 1, Math.max(0, at + step))];
          if (next) focusCard(next);
        }
        return;
      }
      if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault?.(); present(e.altKey ? null : state.focus); }
      else if (e.key === "Home") { e.preventDefault?.(); focusCard(ids[0]); }
      else if (e.key === "End") { e.preventDefault?.(); focusCard(ids[ids.length - 1]); }
    };
    on(root, "keydown", keydown);
    for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation?.());

    const dispose = () => {
      if (dead) return;
      dead = true;
      cancelQuiet?.();
      cancelQuiet = null;
      unsubscribe();
      observer?.disconnect?.();
      observer = null;
      queue.length = 0;
      for (const [node, type, fn, opts] of [...listeners.splice(0), ...cardListeners.splice(0)]) node.removeEventListener?.(type, fn, opts);
      for (const url of cache.values()) { if (url) { try { view.URL.revokeObjectURL(url); } catch { /* already gone */ } } }
      cache.clear();
      cards.clear();
    };

    refresh(true);
    return {
      shown() { if (dead) return; subscribe(); refresh(false); },
      refresh,
      dispose,
      setPresenting(frameId) {
        state.presenting = frameId ?? null;
        paintPresenting();
        const entry = state.presenting ? cards.get(state.presenting) : null;
        entry?.card.scrollIntoView?.({ block: "nearest" });
      },
      state: () => ({ deck: state.deck, focus: state.focus, presenting: state.presenting, ids: rows.map((r) => r.id), cards: cards.size }),
    };
  }
}
