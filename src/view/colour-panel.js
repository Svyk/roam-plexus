import { canvasPalette, canvasSwapMapping, colourInventory, normHex, previewSvg } from "../model/colour-remap.js";

// The Colours tab of the side panel: every colour the selection (or the whole drawing) uses, with its use count and a
// picker, a before/after mini preview, the drawing's own palette and a dark-canvas proposal.
//
// createColoursTab(deps) -> tab spec for registerPanelTab. deps:
//   doc, editor() -> ed | null, scope(ed) -> { elements, selected: bool } (selection, or the whole drawing),
//   all(ed) -> every live element, files(ed) -> the drawing's files, canvas(ed) -> canvas colour,
//   onScene(ed, cb) -> off | null, apply(mapping: Map) -> { ok, elements, pictures } | false, toast(message),
//   schedule(cb) -> cancel (optional).

const USES = [["stroke", "stroke"], ["background", "fill"], ["text", "text"], ["svg", "picture"]];

export function createColoursTab(deps) {
  const doc = deps.doc;
  let ui = null;
  return {
    id: "colours",
    title: "Colours",
    render: (pane, ctx) => { ui?.dispose(); ui = build(pane, ctx); },
    onShow: () => ui?.refresh(),
    refresh: () => ui?.refresh(),
    dispose: () => { ui?.dispose(); ui = null; },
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

    let dead = false;
    let rows = [];
    let sig = "";
    let scope = { elements: [], selected: false };
    let pending = new Map();
    let armed = null;
    let showPalette = false;
    let cancelFrame = null;
    let subEd = null;
    let off = null;

    pane.className = `${pane.className ?? ""} plexus-cp`.trim();
    const head = mk("div", "plexus-cp-head");
    const scopeLabel = mk("span", "plexus-cp-scope");
    head.append(scopeLabel);
    const previews = mk("div", "plexus-cp-previews");
    const before = mk("figure", "plexus-cp-fig");
    const after = mk("figure", "plexus-cp-fig");
    const beforeBox = mk("div", "plexus-cp-view");
    const afterBox = mk("div", "plexus-cp-view");
    before.append(beforeBox, mk("figcaption", "plexus-cp-cap", "Before"));
    after.append(afterBox, mk("figcaption", "plexus-cp-cap", "After"));
    previews.append(before, after);
    const actions = mk("div", "plexus-cp-actions");
    const button = (cls, label, title) => {
      const b = mk("button", `plexus-cp-btn ${cls}`, label);
      b.type = "button";
      b.title = title;
      actions.append(b);
      return b;
    };
    const paletteBtn = button("plexus-cp-palette-btn", "Use canvas palette", "Pick a colour from the drawing's own colours");
    const swapBtn = button("plexus-cp-swap", "Swap for dark canvas", "Propose canvas-foreground colours for inks that do not read on the canvas");
    const applyBtn = button("plexus-cp-apply", "Apply", "Apply the proposed colours");
    const resetBtn = button("plexus-cp-reset", "Reset", "Drop the proposed colours");
    paletteBtn.setAttribute("aria-pressed", "false");
    const palette = mk("div", "plexus-cp-palette");
    palette.setAttribute("role", "listbox");
    palette.setAttribute("aria-label", "Canvas palette");
    const list = mk("div", "plexus-cp-list");
    list.setAttribute("role", "list");
    const empty = mk("div", "plexus-cp-empty", "No colours here yet");
    pane.append(head, previews, actions, palette, list, empty);

    const edit = () => { try { return deps.editor?.() ?? null; } catch { return null; } };
    const visible = () => {
      if (dead) return false;
      try { if (typeof ctx?.isActive === "function" && !ctx.isActive()) return false; } catch { /* assume visible */ }
      return true;
    };
    const canvasOf = (ed) => { try { return normHex(deps.canvas?.(ed)) ?? "#ffffff"; } catch { return "#ffffff"; } };

    const pendingNow = () => new Map([...pending].filter(([from, to]) => from !== to));

    const drawPreview = (ed) => {
      const canvas = canvasOf(ed);
      beforeBox.innerHTML = previewSvg(scope.elements, new Map(), { canvas });
      afterBox.innerHTML = previewSvg(scope.elements, pendingNow(), { canvas });
    };

    const draw = () => {
      const ed = edit();
      list.replaceChildren();
      palette.replaceChildren();
      if (!ed) { rows = []; empty.hidden = false; empty.textContent = "Open a drawing first"; scopeLabel.textContent = ""; return; }
      let files = {};
      try { files = deps.files?.(ed) ?? {}; } catch { files = {}; }
      try { scope = deps.scope(ed) ?? { elements: [], selected: false }; } catch { scope = { elements: [], selected: false }; }
      rows = colourInventory(scope.elements, files);
      scopeLabel.textContent = `${scope.selected ? "Selection" : "Whole drawing"}: ${rows.length} ${rows.length === 1 ? "colour" : "colours"}`;
      empty.hidden = rows.length > 0;
      empty.textContent = scope.selected ? "The selection has no colours" : "No colours here yet";
      for (const row of rows) list.append(makeRow(row));
      applyBtn.hidden = resetBtn.hidden = pendingNow().size === 0;
      paletteBtn.setAttribute("aria-pressed", showPalette ? "true" : "false");
      palette.hidden = !showPalette;
      if (showPalette) {
        let all = [];
        try { all = deps.all?.(ed) ?? []; } catch { all = []; }
        for (const c of canvasPalette(all, files)) {
          const sw = mk("button", "plexus-cp-chip");
          sw.type = "button";
          sw.title = c;
          sw.setAttribute("aria-label", `Use ${c}`);
          sw.setAttribute("data-colour", c);
          sw.style.setProperty("--plexus-cp-colour", c);
          palette.append(sw);
        }
      }
      drawPreview(ed);
    };

    const makeRow = (row) => {
      const proposed = pending.get(row.color);
      const el = mk("div", `plexus-cp-row${armed === row.color ? " is-armed" : ""}`);
      el.setAttribute("role", "listitem");
      el.setAttribute("data-colour", row.color);
      const sw = mk("button", "plexus-cp-swatch");
      sw.type = "button";
      sw.title = armed === row.color ? "Chosen: click a palette colour to use it" : "Choose this colour, then click a palette colour";
      sw.setAttribute("aria-label", `Colour ${row.color}`);
      sw.setAttribute("aria-pressed", armed === row.color ? "true" : "false");
      sw.style.setProperty("--plexus-cp-colour", row.color);
      const hex = mk("span", "plexus-cp-hex", proposed ? `${row.color} to ${proposed}` : row.color);
      const parts = USES.filter(([key]) => row.uses[key]).map(([key, word]) => `${row.uses[key]} ${word}`);
      const count = mk("span", "plexus-cp-count", `${row.count}`);
      count.title = parts.join(", ");
      const picker = mk("input", "plexus-cp-picker");
      picker.type = "color";
      picker.value = proposed ?? row.color;
      picker.setAttribute("aria-label", `New colour for ${row.color}`);
      on(sw, "click", () => { armed = armed === row.color ? null : row.color; draw(); });
      on(picker, "input", () => {
        const v = normHex(picker.value);
        if (v) pending.set(row.color, v);
        const ed = edit();
        if (ed) drawPreview(ed);
      });
      on(picker, "change", () => { const v = normHex(picker.value); if (v) pending.set(row.color, v); commit(); });
      el.append(sw, hex, count, picker);
      return el;
    };

    const commit = () => {
      const mapping = pendingNow();
      if (!mapping.size) return;
      const out = deps.apply(mapping);
      pending = new Map();
      armed = null;
      if (out === false || (out && out.ok === false)) deps.toast?.("Could not change the colours");
      else if (out && !out.elements && !out.pictures) deps.toast?.("Nothing to change");
      draw();
    };

    on(paletteBtn, "click", () => { showPalette = !showPalette; draw(); });
    on(swapBtn, "click", () => {
      const ed = edit();
      if (!ed) return;
      const proposal = canvasSwapMapping(rows, canvasOf(ed));
      if (!proposal.size) { deps.toast?.("Every colour reads on this canvas"); return; }
      pending = proposal;
      draw();
    });
    on(applyBtn, "click", () => commit());
    on(resetBtn, "click", () => { pending = new Map(); draw(); });
    on(palette, "click", (e) => {
      const chip = e.target?.getAttribute ? e.target : null;
      const colour = chip?.getAttribute?.("data-colour");
      if (!colour) return;
      if (!armed) { deps.toast?.("Choose a colour in the list first"); return; }
      pending.set(armed, colour);
      commit();
    });

    const refresh = () => {
      if (!visible()) return;
      const ed = edit();
      let next = "";
      if (ed) {
        try {
          const s = deps.scope(ed);
          next = `${s.selected ? "s" : "a"}:${s.elements.map((x) => `${x.id}.${x.version}`).join(",")}`;
        } catch { next = ""; }
      }
      if (next === sig && !pending.size) return;
      sig = next;
      draw();
    };
    const queue = () => {
      if (cancelFrame || dead) return;
      cancelFrame = schedule(() => { cancelFrame = null; refresh(); });
    };
    const subscribe = () => {
      const ed = edit();
      if (ed === subEd) return;
      try { off?.(); } catch { /* already gone */ }
      off = null;
      subEd = ed;
      if (ed) { try { off = deps.onScene?.(ed, queue) ?? null; } catch { off = null; } }
    };

    subscribe();
    sig = "";
    draw();
    return {
      refresh: () => { subscribe(); sig = ""; refresh(); },
      state: () => ({ rows: rows.map((r) => ({ ...r })), pending: [...pending], armed, showPalette }),
      dispose: () => {
        dead = true;
        try { cancelFrame?.(); } catch { /* already gone */ }
        cancelFrame = null;
        try { off?.(); } catch { /* already gone */ }
        off = null;
        for (const [node, type, fn, opts] of listeners) node.removeEventListener(type, fn, opts);
        listeners.length = 0;
        pane.replaceChildren();
      },
    };
  }
}
