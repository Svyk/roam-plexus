// The Inspect tab of the side panel: x, y, width, height, angle, stroke width, opacity, corners and font size of the
// selection, live while shapes are dragged, edited by typing (Enter or leaving the field commits one undo step), the
// arrow keys (1, Shift 10) or by dragging a field label. Below: the hidden tags and notes of the selection and the
// pages, blocks and addresses it points at. All reading and writing goes through deps; the maths is in
// src/model/inspect-tools.js. The scene is watched only while this tab is showing, one update per animation frame.
import { FIELDS, linksOfSelection, readFields, readSignature, scrubValue, stepOf, tagsOfSelection } from "../model/inspect-tools.js";

const hasClass = (node, c) => { try { return !!node?.classList?.contains(c); } catch { return false; } };

// createInspectorTab(deps) -> tab spec for registerPanelTab. deps:
//   doc, editor() -> ed | null, elements(ed) -> every element, selected(ed) -> ids, onScene(ed, cb) -> off | null,
//   edit(key, text) -> bool (one undo step), scrubBegin() -> snapshot, scrubPreview(key, text), scrubEnd(snapshot, key, text),
//   scrubCancel(snapshot), tagShapes(), selectTag(tag), open(link, { sidebar }), focusCanvas(), schedule(cb) -> cancel (optional).
export function createInspectorTab(deps) {
  const doc = deps.doc;
  let ui = null;
  return {
    id: "inspect",
    title: "Inspect",
    render: (pane, ctx) => { ui?.dispose(); ui = build(pane, ctx); },
    onShow: () => ui?.shown(),
    refresh: () => ui?.refresh(),
    dispose: () => { ui?.dispose(); ui = null; },
    focusField: (key) => ui?.focusField(key),
    state: () => ui?.state() ?? null,
  };

  function build(pane, ctx) {
    const listeners = [];
    const mk = (tag, className, text) => {
      const n = doc.createElement(tag);
      if (className) n.className = className;
      if (text != null) n.textContent = String(text);
      return n;
    };
    const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push([node, type, fn, opts]); };
    const view = doc.defaultView ?? null;
    const schedule = deps.schedule ?? ((cb) => {
      if (typeof view?.requestAnimationFrame === "function") {
        const h = view.requestAnimationFrame(cb);
        return () => view.cancelAnimationFrame?.(h);
      }
      const h = setTimeout(cb, 16);
      return () => clearTimeout(h);
    });

    let read = null;
    let sig = "";
    let tagSig = "";
    let linkSig = "";
    let off = null;
    let subEd = null;
    let cancelFrame = null;
    let dead = false;
    let dirty = false;
    let scrub = null;

    const root = pane;
    root.className = `${root.className ?? ""} plexus-ins`.trim();
    const head = mk("div", "plexus-ins-head");
    const empty = mk("div", "plexus-ins-empty", "Select a shape to see its size, position and style");
    const grid = mk("div", "plexus-ins-grid");
    const rows = new Map();
    for (const f of FIELDS) {
      const row = mk("div", "plexus-ins-row");
      row.setAttribute("data-field", f.key);
      const label = mk("label", "plexus-ins-label", f.label);
      label.title = f.select ? f.label : `${f.label}. Drag sideways to change, Shift for bigger steps`;
      let input;
      if (f.select) {
        input = mk("select", "plexus-ins-input plexus-ins-select");
        const blank = mk("option", "", "Mixed");
        blank.value = "";
        input.append(blank);
        for (const o of f.select) { const opt = mk("option", "", o.label); opt.value = o.value; input.append(opt); }
      } else {
        input = mk("input", "plexus-ins-input");
        input.type = "text";
        input.setAttribute("inputmode", "decimal");
        input.setAttribute("autocomplete", "off");
        input.setAttribute("spellcheck", "false");
        input.title = "Type a number and press Enter. +20 or -20 changes every selected shape by that much. Up and Down step by 1, with Shift by 10";
      }
      input.setAttribute("aria-label", f.label);
      const unit = mk("span", "plexus-ins-unit", f.unit ?? "");
      row.append(label, input, unit);
      grid.append(row);
      rows.set(f.key, { row, label, input, unit, field: f });
    }
    const tagsBox = mk("div", "plexus-ins-box plexus-ins-tags");
    const tagsHead = mk("div", "plexus-ins-box-head");
    tagsHead.append(mk("span", "plexus-ins-box-title", "Hidden tags"));
    const tagBtn = mk("button", "plexus-ins-small", "Tag shapes…");
    tagBtn.type = "button";
    tagBtn.title = "Add hidden tags and a note to the selected shapes";
    tagsHead.append(tagBtn);
    const chips = mk("div", "plexus-ins-chips");
    const notes = mk("div", "plexus-ins-notes");
    tagsBox.append(tagsHead, chips, notes);
    const linksBox = mk("div", "plexus-ins-box plexus-ins-links");
    linksBox.append(mk("div", "plexus-ins-box-title", "Links"));
    const linkList = mk("div", "plexus-ins-linklist");
    linksBox.append(linkList);
    root.append(head, empty, grid, tagsBox, linksBox);

    // ---- reading
    const edit = () => { try { return deps.editor?.() ?? null; } catch { return null; } };
    const visible = () => {
      if (dead) return false;
      try { if (typeof ctx?.isActive === "function" && !ctx.isActive()) return false; } catch { /* assume visible */ }
      return !hasClass(root, "plexus-sp-pane--off") && !root.hidden;
    };
    const pending = new Map();
    const shownText = (r) => (r.mixed ? "" : r.value == null ? "" : String(r.value));

    const paintField = (key, r) => {
      const slot = rows.get(key);
      if (!slot) return;
      if (!r.applies) { slot.row.setAttribute("hidden", ""); return; }
      slot.row.removeAttribute("hidden");
      const text = shownText(r);
      if (slot.field.select) { slot.input.value = r.mixed ? "" : text; return; }
      slot.input.placeholder = r.mixed ? "Mixed" : "";
      if (pending.has(key) || doc.activeElement === slot.input) return;
      slot.input.value = text;
    };

    const paintLists = (ed, ids) => {
      const els = (() => { try { return deps.elements(ed) ?? []; } catch { return []; } })();
      const t = tagsOfSelection(els, ids);
      const tSig = JSON.stringify([t.tags.map((x) => [x.tag, x.count]), t.notes]);
      if (tSig !== tagSig) {
        tagSig = tSig;
        const nodes = t.tags.map((x) => {
          const chip = mk("button", `plexus-ins-chip${x.page ? " is-page" : ""}`, x.tag);
          chip.type = "button";
          chip.setAttribute("data-tag", x.tag);
          chip.title = x.page ? `Open page ${x.page}  (Shift: in the sidebar). Alt-click selects every shape with this tag` : "Select every shape with this tag";
          return chip;
        });
        chips.replaceChildren(...nodes);
        notes.replaceChildren(...t.notes.map((n) => mk("div", "plexus-ins-note", n)));
        if (!t.tags.length && !t.notes.length) chips.replaceChildren(mk("span", "plexus-ins-none", "None"));
      }
      const links = linksOfSelection(els, ids);
      const lSig = JSON.stringify(links);
      if (lSig !== linkSig) {
        linkSig = lSig;
        const nodes = links.map((l) => {
          const b = mk("button", `plexus-ins-link is-${l.kind}`, l.label);
          b.type = "button";
          b.setAttribute("data-kind", l.kind);
          if (l.kind === "page") b.setAttribute("data-title", l.title);
          if (l.kind === "block") b.setAttribute("data-uid", l.uid);
          if (l.kind === "url") b.setAttribute("data-url", l.url);
          b.title = l.kind === "url" ? `Open ${l.url}` : `Open ${l.label}  (Shift: in the sidebar)`;
          return b;
        });
        linkList.replaceChildren(...(nodes.length ? nodes : [mk("span", "plexus-ins-none", "None")]));
      }
    };

    const paint = (force = false) => {
      if (dead) return;
      const ed = edit();
      if (!ed) {
        read = null; sig = ""; head.textContent = "No drawing open";
        empty.removeAttribute("hidden"); grid.setAttribute("hidden", ""); tagsBox.setAttribute("hidden", ""); linksBox.setAttribute("hidden", "");
        return;
      }
      let els = [];
      let ids = [];
      try { els = deps.elements(ed) ?? []; ids = deps.selected(ed) ?? []; } catch { /* canvas gone */ }
      const next = readFields(els, ids);
      const nextSig = readSignature(next);
      if (!force && nextSig === sig) return;
      sig = nextSig;
      read = next;
      if (!next.count) {
        head.textContent = "Nothing selected";
        empty.removeAttribute("hidden"); grid.setAttribute("hidden", ""); tagsBox.setAttribute("hidden", ""); linksBox.setAttribute("hidden", "");
        return;
      }
      head.textContent = next.count === 1 ? "1 shape" : `${next.count} shapes`;
      empty.setAttribute("hidden", "");
      grid.removeAttribute("hidden"); tagsBox.removeAttribute("hidden"); linksBox.removeAttribute("hidden");
      for (const f of FIELDS) paintField(f.key, next.fields[f.key]);
      paintLists(ed, ids);
    };

    const onScene = () => {
      if (cancelFrame || dead) return;
      cancelFrame = schedule(() => { cancelFrame = null; tick(); });
    };
    const tick = () => {
      if (dead) return;
      if (!visible()) { dirty = true; unsubscribe(); return; }
      paint(false);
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

    // ---- committing
    const returnFocus = () => { try { deps.focusCanvas?.(); } catch { /* canvas gone */ } };
    const commit = (key) => {
      const slot = rows.get(key);
      if (!slot) return;
      const text = String(slot.input.value ?? "");
      pending.delete(key);
      const r = read?.fields?.[key];
      const same = slot.field.select ? (r && !r.mixed && text === String(r.value)) || (r?.mixed && text === "") : r && !r.mixed && text.trim() === String(r.value);
      if (same || (!slot.field.select && !text.trim())) { paint(true); return; }
      let ok = false;
      try { ok = deps.edit(key, text) !== false; } catch { ok = false; }
      paint(true);
      if (!ok) { const rr = read?.fields?.[key]; if (rr) { slot.input.value = shownText(rr); } }
    };

    const bindRow = (key, slot) => {
      const { input, label } = slot;
      if (slot.field.select) {
        on(input, "change", () => { if (input.value) commit(key); });
        on(input, "keydown", (e) => { if (e.key === "Escape") { e.preventDefault?.(); returnFocus(); } });
        return;
      }
      on(input, "input", () => { pending.set(key, true); });
      on(input, "keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault?.(); commit(key); returnFocus(); return; }
        if (e.key === "Escape") { e.preventDefault?.(); pending.delete(key); paint(true); returnFocus(); return; }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault?.();
        const r = read?.fields?.[key];
        const step = stepOf(key, { shift: !!e.shiftKey }) * (e.key === "ArrowUp" ? 1 : -1);
        const typed = String(input.value ?? "").trim();
        const base = typed !== "" && pending.has(key) ? Number(typed.replace(",", ".")) : r && !r.mixed && r.value != null ? r.value : null;
        input.value = Number.isFinite(base) ? String(Math.round((base + step) * 100) / 100) : `${step > 0 ? "+" : "-"}${Math.abs(step)}`;
        pending.set(key, true);
        commit(key);
      });
      on(input, "blur", () => { if (pending.has(key)) commit(key); });
      on(input, "focus", () => { try { input.select?.(); } catch { /* detached */ } });

      // Dragging the label scrubs the value; the canvas follows, one undo step when the pointer is released.
      on(label, "pointerdown", (e) => {
        if (e.button != null && e.button !== 0) return;
        const r = read?.fields?.[key];
        if (!r || !r.applies || r.mixed || !Number.isFinite(Number(r.value))) return;
        e.preventDefault?.();
        endScrub(false);
        scrub = { key, x: Number(e.clientX) || 0, start: Number(r.value), text: null, frame: null, snapshot: null, listeners: [] };
        const flush = () => {
          if (!scrub) return;
          scrub.frame = null;
          if (scrub.text != null) { try { deps.scrubPreview?.(key, scrub.text); } catch { /* canvas gone */ } }
        };
        const move = (ev) => {
          if (!scrub) return;
          const v = scrubValue(scrub.start, (Number(ev.clientX) || 0) - scrub.x, key, { shift: !!ev.shiftKey });
          if (v === null) return;
          if (!scrub.snapshot) { try { scrub.snapshot = deps.scrubBegin?.() ?? null; } catch { scrub.snapshot = null; } }
          scrub.text = String(v);
          input.value = scrub.text;
          if (!scrub.frame) scrub.frame = schedule(flush);
        };
        const up = () => endScrub(true);
        const cancel = () => endScrub(false);
        for (const [type, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", cancel]]) {
          doc.addEventListener(type, fn, true);
          scrub.listeners.push([type, fn]);
        }
      });
    };
    function endScrub(apply) {
      const s = scrub;
      if (!s) return;
      scrub = null;
      for (const [type, fn] of s.listeners) doc.removeEventListener(type, fn, true);
      if (s.frame) { s.frame(); s.frame = null; }
      if (s.snapshot && s.text != null) {
        try { if (apply) deps.scrubEnd?.(s.snapshot, s.key, s.text); else deps.scrubCancel?.(s.snapshot); } catch { /* canvas gone */ }
      }
      paint(true);
    }
    for (const [key, slot] of rows) bindRow(key, slot);

    // ---- tags and links
    on(tagBtn, "click", () => { try { deps.tagShapes?.(); } catch { /* command failed */ } });
    on(chips, "click", (e) => {
      const chip = (() => { for (let n = e.target; n && n !== chips; n = n.parentNode) if (hasClass(n, "plexus-ins-chip")) return n; return null; })();
      if (!chip) return;
      const tag = chip.getAttribute("data-tag");
      if (!tag) return;
      if (hasClass(chip, "is-page") && !e.altKey) { deps.open?.({ kind: "page", title: pageOf(tag) }, { sidebar: !!e.shiftKey }); return; }
      deps.selectTag?.(tag);
    });
    on(linkList, "click", (e) => {
      for (let n = e.target; n && n !== linkList; n = n.parentNode) {
        if (!hasClass(n, "plexus-ins-link")) continue;
        const kind = n.getAttribute("data-kind");
        const link = kind === "page" ? { kind, title: n.getAttribute("data-title") } : kind === "block" ? { kind, uid: n.getAttribute("data-uid") } : { kind, url: n.getAttribute("data-url") };
        deps.open?.(link, { sidebar: !!e.shiftKey });
        return;
      }
    });
    const pageOf = (tag) => { const m = /^#?\[\[([^[\]]+)\]\]$/.exec(tag) ?? /^#(\S+)$/.exec(tag); return m ? m[1] : tag; };

    // ---- visibility: the scene is watched only while this tab is showing
    let observer = null;
    const Observer = view?.MutationObserver;
    const shown = () => {
      if (dead || !visible()) return;
      subscribe();
      if (dirty) dirty = false;
      paint(true);
    };
    const hidden = () => { unsubscribe(); if (cancelFrame) { cancelFrame(); cancelFrame = null; } dirty = true; };
    if (typeof Observer === "function") {
      try {
        observer = new Observer(() => { if (visible()) shown(); else hidden(); });
        observer.observe(root, { attributes: true, attributeFilter: ["hidden", "class"] });
      } catch { observer = null; }
    }

    paint(true);
    if (visible()) subscribe();

    return {
      shown,
      hidden,
      refresh() { if (dead) return; if (visible()) { unsubscribe(); subscribe(); paint(true); } else hidden(); },
      focusField(key) { try { const i = rows.get(key)?.input; i?.focus(); i?.select?.(); } catch { /* detached */ } },
      state: () => ({ sig, subscribed: !!off, count: read?.count ?? 0, scrubbing: !!scrub, pending: [...pending.keys()] }),
      dispose() {
        if (dead) return;
        dead = true;
        endScrub(false);
        unsubscribe();
        try { observer?.disconnect(); } catch { /* gone */ }
        if (cancelFrame) { cancelFrame(); cancelFrame = null; }
        for (const [node, type, fn, opts] of listeners.splice(0)) node.removeEventListener?.(type, fn, opts);
        try { root.className = String(root.className).replace(/\bplexus-ins\b/g, "").trim(); } catch { /* detached */ }
      },
    };
  }
}
