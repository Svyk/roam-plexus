// The Layers tab of the side panel: a windowed tree of the drawing (front on top) with select, hide, lock, rename,
// drag to reorder and a filter. All reading and writing goes through deps, so the tab never touches the host
// directly; the pure logic is src/model/layer-tools.js. It subscribes to scene changes only while it is showing.
import { layerTargets, planDelete, planGroup, planMoveToLayer, planOrder, planUngroup, topNodes } from "../model/layer-ops.js";
import {
  ROW_H, ancestorKeys, applyChangedTo, buildTree, containerKeys, dropAt, flatten, frameOfSelection, planMove, planStep,
  rangeIds, renameChanged, rowSelected, sceneSignature, scrollToRow, selectionSignature, toggleHidden, toggleIds, toggleLocked,
  windowRange, zoomPatch,
} from "../model/layer-tools.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const DRAG_SLOP = 4;
const EDGE = 24;
const FALLBACK_HEIGHT = 400;
const EYE = ["M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z", "M8 6.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z"];
const EYE_OFF = [...EYE, "M2.5 13.5l11-11"];
const LOCK = ["M4 7.5h8v6H4z", "M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2"];
const LOCK_OPEN = ["M4 7.5h8v6H4z", "M5.5 7.5V5.5a2.5 2.5 0 0 1 4.6-1.3"];

const ACTIONS = [
  { id: "group", label: "Group", hint: "Group  (G)" },
  { id: "ungroup", label: "Ungroup", hint: "Ungroup  (U)" },
  { id: "forward", label: "Forward", hint: "Bring forward  (F)" },
  { id: "backward", label: "Back", hint: "Send backward  (B)" },
  { id: "front", label: "To front", hint: "Bring to front  (Shift+F)" },
  { id: "back", label: "To back", hint: "Send to back  (Shift+B)" },
  { id: "lock", label: "Lock", hint: "Lock or unlock  (L)" },
  { id: "delete", label: "Delete", hint: "Delete  (Delete)" },
];
const KEY_ACTIONS = { g: "group", u: "ungroup", f: "forward", b: "backward", F: "front", B: "back", l: "lock", Delete: "delete", Backspace: "delete" };
const MORE = ["M3.5 8h.01", "M8 8h.01", "M12.5 8h.01"];

const hasClass = (node, c) => { try { return !!node?.classList?.contains(c); } catch { return false; } };
const setOn = (node, c, on) => { try { if (on) node.classList.add(c); else node.classList.remove(c); } catch { /* detached */ } };

function svgIcon(doc, paths) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

// createLayersTab(deps) -> tab spec for registerPanelTab. deps:
//   doc, editor() -> ed | null, elements(ed) -> every element, selected(ed) -> Set of selected ids,
//   onScene(ed, cb) -> off | null, write(label, next, { select }) -> bool, select(ids), setView(patch),
//   state(ed) -> appState, focusCanvas(), schedule(cb) -> cancel (optional).
export function createLayersTab(deps) {
  const doc = deps.doc;
  let ui = null;

  const render = (pane, ctx) => { ui?.dispose(); ui = build(pane, ctx); };
  return {
    id: "layers",
    title: "Layers",
    render,
    onShow: () => ui?.shown(),
    refresh: () => ui?.refresh(),
    dispose: () => { ui?.dispose(); ui = null; },
    focusFilter: () => ui?.focusFilter(),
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

    // ---- state
    let tree = null;
    let rows = [];
    let sig = "";
    let selected = new Set();
    let selSig = "";
    let ownSel = null;
    let collapsed = new Set();
    let filterText = "";
    let onlyFrame = false;
    let hideLocked = false;
    let focusKey = null;
    let anchorKey = null;
    let hover = false;
    let dead = false;
    let dirty = false;
    let off = null;
    let subEd = null;
    let cancelFrame = null;
    let drag = null;
    let rename = null;
    let renameOff = null;
    let lastRange = null;
    let version = 0;
    let drawnVersion = -1;
    let suppressClick = false;

    // ---- nodes
    const root = pane;
    root.className = `${root.className ?? ""} plexus-lp`.trim();
    const bar = mk("div", "plexus-lp-bar");
    const filter = mk("input", "plexus-lp-filter");
    filter.type = "search";
    filter.placeholder = "Filter layers";
    filter.setAttribute("aria-label", "Filter layers");
    filter.setAttribute("autocomplete", "off");
    bar.append(filter);
    const toggles = mk("div", "plexus-lp-toggles");
    const toggle = (cls, label, title) => {
      const b = mk("button", `plexus-lp-toggle ${cls}`, label);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-pressed", "false");
      toggles.append(b);
      return b;
    };
    const frameBtn = toggle("plexus-lp-frame", "Only this frame", "Show only the frame that holds the selection");
    const lockedBtn = toggle("plexus-lp-locked", "Hide locked", "Hide locked layers from the list");
    const collapseBtn = toggle("plexus-lp-collapse", "Collapse all", "Collapse every group and frame");
    const actionBar = mk("div", "plexus-lp-actions");
    actionBar.setAttribute("role", "toolbar");
    actionBar.setAttribute("aria-label", "Layer actions");
    const actionBtns = new Map();
    for (const a of ACTIONS) {
      const b = mk("button", `plexus-lp-action plexus-lp-action--${a.id}`, a.label);
      b.type = "button";
      b.title = a.hint;
      b.setAttribute("aria-label", a.hint);
      actionBar.append(b);
      actionBtns.set(a.id, b);
    }
    const moveSelect = mk("select", "plexus-lp-move");
    moveSelect.title = "Move the selection to another layer  (M)";
    moveSelect.setAttribute("aria-label", "Move to layer");
    actionBar.append(moveSelect);
    const list = mk("div", "plexus-lp-list");
    list.setAttribute("role", "tree");
    list.setAttribute("aria-label", "Layers");
    list.setAttribute("tabindex", "0");
    const sizer = mk("div", "plexus-lp-sizer");
    const dropLine = mk("div", "plexus-lp-drop");
    dropLine.setAttribute("hidden", "");
    list.append(sizer, dropLine);
    const empty = mk("div", "plexus-lp-empty", "Nothing here yet");
    empty.setAttribute("hidden", "");
    const menu = mk("div", "plexus-lp-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("hidden", "");
    list.append(menu);
    root.append(bar, toggles, actionBar, list, empty);

    // ---- reading
    const edit = () => { try { return deps.editor?.() ?? null; } catch { return null; } };
    const sceneNow = (ed) => { try { return deps.elements(ed) ?? []; } catch { return []; } };
    const selectionNow = (ed) => { try { return new Set(deps.selected(ed) ?? []); } catch { return new Set(); } };
    const visible = () => {
      if (dead) return false;
      try { if (typeof ctx?.isActive === "function" && !ctx.isActive()) return false; } catch { /* assume visible */ }
      return !hasClass(root, "plexus-sp-pane--off") && !root.hidden;
    };
    const viewHeight = () => Number(list.clientHeight) || FALLBACK_HEIGHT;

    const computeRows = () => {
      if (!tree) { rows = []; return; }
      const frameId = onlyFrame ? frameOfSelection(tree, selected) : null;
      rows = flatten(tree, collapsed, { text: filterText, hideLocked, frameId });
      version += 1;
    };

    const rowIndex = (key) => rows.findIndex((r) => r.key === key);

    // ---- drawing the window
    const makeRow = (row, index) => {
      const n = row.node;
      const el = mk("div", "plexus-lp-row");
      el.setAttribute("role", "treeitem");
      el.setAttribute("data-key", row.key);
      el.setAttribute("id", `plexus-lp-${row.key}`);
      el.setAttribute("aria-level", String(row.depth + 1));
      if (row.hasChildren) el.setAttribute("aria-expanded", row.collapsed ? "false" : "true");
      el.style.top = `${index * ROW_H}px`;
      el.style.height = `${ROW_H}px`;
      el.style.paddingLeft = `${6 + row.depth * 14}px`;
      if (n.kind === "frame") el.className += " is-frame";
      if (n.kind === "group") el.className += " is-group";
      const twist = mk("button", "plexus-lp-twist", row.hasChildren ? (row.collapsed ? "▸" : "▾") : "");
      twist.type = "button";
      twist.setAttribute("tabindex", "-1");
      twist.setAttribute("aria-label", row.collapsed ? "Expand" : "Collapse");
      if (!row.hasChildren) twist.setAttribute("hidden", "");
      const glyph = mk("span", "plexus-lp-glyph");
      glyph.setAttribute("data-type", n.type);
      glyph.setAttribute("aria-hidden", "true");
      let name;
      if (rename?.key === row.key) {
        name = mk("input", "plexus-lp-rename");
        name.type = "text";
        name.value = rename.draft;
        name.setAttribute("aria-label", "Layer name");
        bindRename(name);
      } else {
        name = mk("span", "plexus-lp-name", n.name);
        name.title = n.name;
      }
      const eye = mk("button", "plexus-lp-act plexus-lp-eye");
      eye.type = "button";
      eye.setAttribute("tabindex", "-1");
      eye.setAttribute("aria-label", n.hidden ? "Show" : "Hide");
      eye.title = n.hidden ? "Show" : "Hide";
      eye.append(svgIcon(doc, n.hidden ? EYE_OFF : EYE));
      const lock = mk("button", "plexus-lp-act plexus-lp-lock");
      lock.type = "button";
      lock.setAttribute("tabindex", "-1");
      lock.setAttribute("aria-label", n.locked ? "Unlock" : "Lock");
      lock.title = n.locked ? "Unlock" : "Lock";
      lock.append(svgIcon(doc, n.locked ? LOCK : LOCK_OPEN));
      const more = mk("button", "plexus-lp-act plexus-lp-more");
      more.type = "button";
      more.setAttribute("tabindex", "-1");
      more.setAttribute("aria-label", "Layer actions");
      more.setAttribute("aria-haspopup", "menu");
      more.title = "Layer actions";
      more.append(svgIcon(doc, MORE));
      el.append(twist, glyph, name, eye, lock, more);
      stateClasses(el, row);
      return el;
    };

    const stateClasses = (el, row) => {
      const n = row.node;
      const sel = rowSelected(n, selected);
      setOn(el, "is-selected", sel);
      setOn(el, "is-hidden", n.hidden);
      setOn(el, "is-locked", n.locked);
      setOn(el, "is-focus", row.key === focusKey);
      setOn(el.children?.[3] ?? el, "is-on", n.hidden);
      setOn(el.children?.[4] ?? el, "is-on", n.locked);
      el.setAttribute("aria-selected", sel ? "true" : "false");
    };

    const draw = (force = false) => {
      if (dead) return;
      const none = !tree || tree.size === 0;
      if (none) { empty.removeAttribute("hidden"); empty.textContent = "Nothing here yet"; list.setAttribute("hidden", ""); sizer.replaceChildren(); lastRange = null; syncActions(); return; }
      list.removeAttribute("hidden");
      if (!rows.length) { empty.removeAttribute("hidden"); empty.textContent = "No layers match"; sizer.replaceChildren(); sizer.style.height = "0px"; lastRange = null; syncActions(); return; }
      empty.setAttribute("hidden", "");
      sizer.style.height = `${rows.length * ROW_H}px`;
      const range = windowRange({ scrollTop: list.scrollTop || 0, viewHeight: viewHeight(), total: rows.length });
      const same = lastRange && lastRange.start === range.start && lastRange.end === range.end && drawnVersion === version;
      if (same && !force) { syncStates(); return; }
      lastRange = range;
      drawnVersion = version;
      const nodes = [];
      for (let i = range.start; i < range.end; i += 1) nodes.push(makeRow(rows[i], i));
      sizer.replaceChildren(...nodes);
      if (rename) { const input = sizer.findAll?.("plexus-lp-rename")?.[0] ?? sizer.querySelector?.(".plexus-lp-rename"); if (input && !input.focused && doc.activeElement !== input) { try { input.focus(); input.select?.(); } catch { /* detached */ } } }
      list.setAttribute("aria-activedescendant", focusKey && rowIndex(focusKey) >= 0 ? `plexus-lp-${focusKey}` : "");
      syncToggles();
      syncActions();
    };

    const syncStates = () => {
      const byKey = new Map(rows.map((r) => [r.key, r]));
      for (const el of sizer.children) {
        const row = byKey.get(el.getAttribute("data-key"));
        if (row) stateClasses(el, row);
      }
      list.setAttribute("aria-activedescendant", focusKey && rowIndex(focusKey) >= 0 ? `plexus-lp-${focusKey}` : "");
    };

    const syncToggles = () => {
      frameBtn.setAttribute("aria-pressed", onlyFrame ? "true" : "false");
      setOn(frameBtn, "is-on", onlyFrame);
      lockedBtn.setAttribute("aria-pressed", hideLocked ? "true" : "false");
      setOn(lockedBtn, "is-on", hideLocked);
      const all = tree ? containerKeys(tree) : new Set();
      const allCollapsed = all.size > 0 && [...all].every((k) => collapsed.has(k));
      collapseBtn.setAttribute("aria-pressed", allCollapsed ? "true" : "false");
      setOn(collapseBtn, "is-on", allCollapsed);
      collapseBtn.textContent = allCollapsed ? "Expand all" : "Collapse all";
    };

    // ---- layer actions: group, order, delete, lock, quick move
    const actionNodes = () => {
      if (!tree) return [];
      const picked = topSelected();
      if (picked.length) return picked;
      const focus = focusKey ? tree.byKey.get(focusKey) : null;
      return focus ? [focus] : [];
    };
    const enabledFor = (id, nodes) => {
      const top = topNodes(nodes);
      if (!top.length) return false;
      const level = top.every((n) => n.parent === top[0].parent);
      switch (id) {
        case "group": return top.length >= 2 && level && !top.some((n) => n.kind === "frame");
        case "ungroup": return top.some((n) => n.kind === "group");
        case "forward": case "backward": case "front": case "back": return level;
        default: return true;
      }
    };
    const lockWord = (nodes) => (nodes.length && nodes.every((n) => n.locked) ? "Unlock" : "Lock");
    let moveSig = "";
    const syncActions = () => {
      const nodes = actionNodes();
      for (const [id, b] of actionBtns) {
        const on = enabledFor(id, nodes);
        if (on) b.removeAttribute("disabled"); else b.setAttribute("disabled", "");
        b.disabled = !on;
        if (id === "lock") b.textContent = lockWord(nodes);
      }
      const targets = nodes.length && tree ? layerTargets(tree, nodes) : [];
      const sig = targets.map((t) => t.key + t.label).join("|") + (nodes.length ? "+" : "-");
      if (sig === moveSig) return;
      moveSig = sig;
      const head = mk("option", "", "Move to…");
      head.value = "";
      const opts = [head];
      for (const t of targets) { const o = mk("option", "", t.label); o.value = t.key; opts.push(o); }
      moveSelect.replaceChildren(...opts);
      moveSelect.value = "";
      moveSelect.disabled = !nodes.length || targets.length < 2;
      if (moveSelect.disabled) moveSelect.setAttribute("disabled", ""); else moveSelect.removeAttribute("disabled");
    };
    const planAction = (id, elements, keys, targetKey) => {
      const t = buildTree(elements);
      const nodes = keys.map((k) => t.byKey.get(k)).filter(Boolean);
      if (!nodes.length) return { error: "That layer is gone" };
      switch (id) {
        case "group": return planGroup(elements, nodes, deps.newId);
        case "ungroup": return planUngroup(elements, nodes);
        case "delete": return planDelete(elements, nodes);
        case "move": return planMoveToLayer(elements, t, nodes, targetKey);
        case "lock": {
          const ids = [...new Set(nodes.flatMap((n) => n.ids))];
          const { changed, locking } = toggleLocked(elements, ids);
          return changed.size ? { elements: applyChangedTo(elements, changed), moved: changed.size, select: null, label: locking ? "Lock layers" : "Unlock layers" } : { elements, moved: 0 };
        }
        default: return planOrder(elements, t, nodes, id);
      }
    };
    const doAction = (id, keys, targetKey = null) => {
      const ed = edit();
      if (!ed || !tree || !keys.length) return false;
      const probe = planAction(id, sceneNow(ed), keys, targetKey);
      if (probe.error) { try { deps.toast?.(probe.error); } catch { /* no toaster */ } return false; }
      if (!probe.moved) return false;
      return write(probe.label, (cur) => { const r = planAction(id, cur, keys, targetKey); return r.error || !r.moved ? null : r.elements; }, probe.select);
    };
    const closeMenu = (refocus = false) => {
      if (menu.hidden) return;
      menu.setAttribute("hidden", "");
      menu.replaceChildren();
      if (refocus) { try { list.focus(); } catch { /* detached */ } }
    };
    const openMenu = (key) => {
      const nodes = mine(key);
      if (!nodes.length) return;
      const keys = nodes.map((n) => n.key);
      closeMenu();
      const items = [];
      for (const a of ACTIONS) {
        const label = a.id === "lock" ? lockWord(nodes) : a.label;
        const b = mk("button", "plexus-lp-menu-item", label);
        b.type = "button";
        b.setAttribute("role", "menuitem");
        b.title = a.hint;
        const on = enabledFor(a.id, nodes);
        b.disabled = !on;
        if (!on) b.setAttribute("disabled", "");
        b.addEventListener("click", (e) => { e.stopPropagation?.(); closeMenu(true); doAction(a.id, keys); });
        items.push(b);
      }
      const targets = layerTargets(tree, nodes);
      if (targets.length > 1) {
        const sel = mk("select", "plexus-lp-menu-move");
        sel.setAttribute("aria-label", "Move to layer");
        const head = mk("option", "", "Move to…");
        head.value = "";
        sel.append(head);
        for (const t of targets) { const o = mk("option", "", t.label); o.value = t.key; sel.append(o); }
        sel.addEventListener("change", () => { const v = sel.value; closeMenu(true); if (v) doAction("move", keys, v); });
        items.push(sel);
      }
      menu.replaceChildren(...items);
      const at = rowIndex(key);
      menu.style.top = `${Math.max(0, at) * ROW_H + ROW_H}px`;
      menu.removeAttribute("hidden");
      try { items.find((i) => !i.disabled)?.focus(); } catch { /* detached */ }
    };
    for (const a of ACTIONS) on(actionBtns.get(a.id), "click", () => { const keys = actionNodes().map((n) => n.key); doAction(a.id, keys); try { list.focus(); } catch { /* detached */ } });
    on(moveSelect, "change", () => { const v = moveSelect.value; moveSelect.value = ""; if (v) doAction("move", actionNodes().map((n) => n.key), v); try { list.focus(); } catch { /* detached */ } });
    on(menu, "keydown", (e) => {
      e.stopPropagation?.();
      if (e.key === "Escape") { e.preventDefault?.(); closeMenu(true); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = Array.from(menu.children).filter((i) => !i.disabled);
      if (!items.length) return;
      const at = items.indexOf(doc.activeElement);
      e.preventDefault?.();
      items[(Math.max(at, 0) + (e.key === "ArrowDown" ? 1 : items.length - 1) + (at < 0 ? -1 : 0)) % items.length]?.focus?.();
    });
    on(menu, "focusout", (e) => { if (!menu.hidden && !menu.contains?.(e.relatedTarget)) closeMenu(); });

    // ---- rebuilding
    const rebuild = () => {
      const ed = edit();
      if (!ed) { tree = null; rows = []; sig = ""; selected = new Set(); version += 1; draw(true); return; }
      const els = sceneNow(ed);
      sig = sceneSignature(els);
      tree = buildTree(els);
      selected = selectionNow(ed);
      selSig = selectionSignature(selected);
      for (const k of [...collapsed]) if (!tree.byKey.has(k)) collapsed.delete(k);
      if (focusKey && !tree.byKey.has(focusKey)) focusKey = null;
      if (anchorKey && !tree.byKey.has(anchorKey)) anchorKey = null;
      if (rename && !tree.byKey.has(rename.key)) endRename(false);
      computeRows();
      draw(true);
    };

    const reveal = (key) => {
      const node = tree?.byKey.get(key);
      if (!node) return;
      let changed = false;
      for (const k of ancestorKeys(node)) if (collapsed.delete(k)) changed = true;
      if (changed) computeRows();
      const i = rowIndex(key);
      if (i < 0) return;
      const next = scrollToRow({ index: i, scrollTop: list.scrollTop || 0, viewHeight: viewHeight() });
      if (next !== (list.scrollTop || 0)) list.scrollTop = next;
    };

    const onScene = () => {
      if (cancelFrame || dead) return;
      cancelFrame = schedule(() => { cancelFrame = null; tick(); });
    };

    const tick = () => {
      if (dead) return;
      if (!visible()) { dirty = true; unsubscribe(); return; }
      const ed = edit();
      if (!ed) { if (tree) rebuild(); return; }
      const els = sceneNow(ed);
      const s = sceneSignature(els);
      const sel = selectionNow(ed);
      const sSig = selectionSignature(sel);
      const sceneChanged = s !== sig;
      const selChanged = sSig !== selSig;
      if (sceneChanged) { rebuild(); return; }
      if (!selChanged) return;
      selected = sel;
      selSig = sSig;
      if (onlyFrame) computeRows();
      const fromCanvas = ownSel === null || sSig !== ownSel;
      if (fromCanvas && !hover && selected.size && tree) {
        const first = rows.find((r) => rowSelected(r.node, selected)) ?? firstSelectedNode();
        if (first) reveal(first.key ?? first.node?.key);
      }
      draw(true);
    };

    const firstSelectedNode = () => {
      if (!tree) return null;
      for (const id of selected) { const n = tree.byKey.get(`e:${id}`); if (n) return n; }
      return null;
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

    // ---- writes
    const mine = (key) => {
      const node = tree?.byKey.get(key);
      if (!node) return [];
      if (rowSelected(node, selected) && selected.size > node.selectIds.length) return topSelected();
      return [node];
    };

    const topSelected = () => {
      const picked = rows.map((r) => r.node).filter((n) => rowSelected(n, selected));
      const set = new Set(picked);
      return picked.filter((n) => { for (let p = n.parent; p; p = p.parent) if (set.has(p)) return false; return true; });
    };

    const doSelect = (ids) => {
      ownSel = selectionSignature(ids);
      selected = new Set(ids);
      selSig = ownSel;
      try { deps.select?.([...ids]); } catch { /* canvas gone */ }
      if (onlyFrame) computeRows();
      draw(true);
    };

    const write = (label, change, keepSelection) => {
      const ed = edit();
      if (!ed) return false;
      const probe = change(sceneNow(ed));
      if (!probe) return false;
      const ok = deps.write(label, (current) => change(current) ?? current, keepSelection ? { select: keepSelection } : {});
      if (ok) { dirty = false; onScene(); }
      return ok;
    };

    const toggleEye = (key) => {
      const nodes = mine(key);
      if (!nodes.length) return;
      const ids = [...new Set(nodes.flatMap((n) => n.ids))];
      const label = nodes.every((n) => n.hidden) ? "Show layers" : "Hide layers";
      const hiding = label === "Hide layers";
      const hiddenSet = new Set(ids);
      const keep = hiding ? [...selected].filter((id) => !hiddenSet.has(id)) : null;
      write(label, (current) => {
        const { changed } = toggleHidden(current, ids);
        return changed.size ? applyChangedTo(current, changed) : null;
      }, keep);
    };

    const toggleLock = (key) => {
      const nodes = mine(key);
      if (!nodes.length) return;
      const ids = [...new Set(nodes.flatMap((n) => n.ids))];
      write("Lock layers", (current) => {
        const { changed } = toggleLocked(current, ids);
        return changed.size ? applyChangedTo(current, changed) : null;
      }, null);
    };

    const moveKeysFor = (key) => {
      const node = tree?.byKey.get(key);
      if (!node) return [];
      if (rowSelected(node, selected)) return topSelected().map((n) => n.key);
      return [key];
    };

    const dropOn = (moveKeys, targetKey, place) => {
      const ed = edit();
      if (!ed || !tree) return;
      const plan = planMove(sceneNow(ed), tree, moveKeys, targetKey, place);
      if (!plan.moved) return;
      const ids = [...new Set(moveKeys.flatMap((k) => tree.byKey.get(k)?.selectIds ?? []))];
      deps.write("Move layers", (current) => {
        const fresh = planMove(current, buildTree(current), moveKeys, targetKey, place);
        return fresh.moved ? fresh.elements : current;
      }, { select: ids });
    };

    const step = (dir) => {
      const key = focusKey ?? [...(tree?.byKey.keys() ?? [])][0];
      const keys = moveKeysFor(key);
      const ed = edit();
      if (!ed || !tree || !keys.length) return;
      const plan = planStep(sceneNow(ed), tree, keys, dir);
      if (!plan.moved) return;
      const ids = [...new Set(keys.flatMap((k) => tree.byKey.get(k)?.selectIds ?? []))];
      deps.write(dir < 0 ? "Move layers forward" : "Move layers back", (current) => {
        const fresh = planStep(current, buildTree(current), keys, dir);
        return fresh.moved ? fresh.elements : current;
      }, { select: ids });
    };

    const zoomTo = (key) => {
      const node = tree?.byKey.get(key);
      const ed = edit();
      if (!node || !ed) return;
      const want = new Set(node.selectIds);
      const els = sceneNow(ed).filter((e) => !e.isDeleted && want.has(e.id));
      const patch = zoomPatch(deps.state?.(ed), els);
      if (patch) deps.setView?.(patch);
    };

    // ---- rename
    const startRename = (key) => {
      const node = tree?.byKey.get(key);
      if (!node || rename) return;
      reveal(key);
      rename = { key, draft: node.name, done: false };
      focusKey = key;
      on(doc, "keydown", (e) => { if (rename && e.key === "Escape") endRename(false); }, true);
      renameOff = true;
      draw(true);
    };
    function bindRename(input) {
      on(input, "input", () => { if (rename) rename.draft = input.value; });
      on(input, "keydown", (e) => {
        e.stopPropagation?.();
        if (e.key === "Enter") { e.preventDefault?.(); rename && (rename.draft = input.value); endRename(true); }
        else if (e.key === "Escape") { e.preventDefault?.(); endRename(false); }
      });
      on(input, "blur", () => { if (rename && !rename.done) endRename(false); });
      on(input, "pointerdown", (e) => e.stopPropagation?.());
      on(input, "click", (e) => e.stopPropagation?.());
      on(input, "dblclick", (e) => e.stopPropagation?.());
    }
    function endRename(save) {
      if (!rename || rename.done) return;
      const { key, draft } = rename;
      rename.done = true;
      rename = null;
      if (renameOff !== null) { dropListener(doc, "keydown"); renameOff = null; }
      const node = tree?.byKey.get(key);
      if (save && node && draft.trim() !== node.name) {
        write("Name layer", (current) => {
          const changed = renameChanged(current, node, draft);
          return changed.size ? applyChangedTo(current, changed) : null;
        }, [...selected]);
      }
      draw(true);
      try { list.focus(); } catch { /* detached */ }
    }
    const dropListener = (node, type) => {
      for (let i = listeners.length - 1; i >= 0; i -= 1) {
        const [n, t, fn, o] = listeners[i];
        if (n === node && t === type && o === true) { n.removeEventListener(t, fn, o); listeners.splice(i, 1); return; }
      }
    };

    // ---- finding things in an event
    const rowKeyOf = (target) => {
      for (let n = target; n && n !== list; n = n.parentNode) {
        const k = n.getAttribute?.("data-key");
        if (k) return k;
      }
      return null;
    };
    const actionOf = (target) => {
      for (let n = target; n && n !== list; n = n.parentNode) {
        if (hasClass(n, "plexus-lp-eye")) return "eye";
        if (hasClass(n, "plexus-lp-lock")) return "lock";
        if (hasClass(n, "plexus-lp-more")) return "more";
        if (hasClass(n, "plexus-lp-twist")) return "twist";
        if (hasClass(n, "plexus-lp-name") || hasClass(n, "plexus-lp-rename")) return hasClass(n, "plexus-lp-rename") ? "rename" : "name";
      }
      return null;
    };

    const setCollapsedKey = (key, value) => {
      if (value) collapsed.add(key); else collapsed.delete(key);
      computeRows();
      draw(true);
    };

    const focusRow = (key, { select = false, extend = false } = {}) => {
      if (!key) return;
      focusKey = key;
      reveal(key);
      if (select) {
        const node = tree.byKey.get(key);
        if (extend) { doSelect(rangeIds(rows, anchorKey ?? key, key)); }
        else { anchorKey = key; doSelect(node.selectIds); }
      } else draw(true);
    };

    // ---- clicks
    on(list, "click", (e) => {
      if (suppressClick) { suppressClick = false; return; }
      const key = rowKeyOf(e.target);
      if (!key || !tree) return;
      const act = actionOf(e.target);
      if (act === "rename") return;
      focusKey = key;
      if (act === "eye") { toggleEye(key); return; }
      if (act === "lock") { toggleLock(key); return; }
      if (act === "more") { openMenu(key); return; }
      closeMenu();
      if (act === "twist") { const r = rows[rowIndex(key)]; if (r) setCollapsedKey(key, !r.collapsed); return; }
      const node = tree.byKey.get(key);
      if (!node) return;
      if (e.shiftKey) doSelect(rangeIds(rows, anchorKey ?? key, key));
      else if (e.metaKey || e.ctrlKey) { anchorKey = key; doSelect(toggleIds(selected, node)); }
      else { anchorKey = key; doSelect(node.selectIds); }
      try { list.focus(); } catch { /* detached */ }
    });
    on(list, "dblclick", (e) => {
      const key = rowKeyOf(e.target);
      if (key && actionOf(e.target) === "name") { e.preventDefault?.(); startRename(key); }
    });
    on(list, "scroll", () => { draw(false); }, { passive: true });
    on(list, "pointerenter", () => { hover = true; });
    on(list, "pointerleave", () => { hover = false; });

    // ---- drag to reorder
    const endDrag = () => {
      for (const [type, fn] of drag?.listeners ?? []) doc.removeEventListener(type, fn, true);
      setOn(list, "plexus-lp-dragging", false);
      dropLine.setAttribute("hidden", "");
      for (const el of sizer.children) setOn(el, "is-drop-into", false);
      drag = null;
    };
    on(list, "pointerdown", (e) => {
      if (e.button != null && e.button !== 0) return;
      const key = rowKeyOf(e.target);
      const act = actionOf(e.target);
      suppressClick = false;
      if (!key || act === "eye" || act === "lock" || act === "more" || act === "twist" || act === "rename") return;
      endDrag();
      drag = { key, x: Number(e.clientX) || 0, y: Number(e.clientY) || 0, active: false, target: null, listeners: [] };
      const move = (ev) => {
        if (!drag) return;
        const dx = (Number(ev.clientX) || 0) - drag.x;
        const dy = (Number(ev.clientY) || 0) - drag.y;
        if (!drag.active) {
          if (Math.hypot(dx, dy) < DRAG_SLOP) return;
          drag.active = true;
          drag.keys = moveKeysFor(drag.key);
          if (!rowSelected(tree.byKey.get(drag.key), selected)) { anchorKey = drag.key; doSelect(tree.byKey.get(drag.key).selectIds); drag.keys = [drag.key]; }
          setOn(list, "plexus-lp-dragging", true);
        }
        const rect = list.getBoundingClientRect?.() ?? { top: 0, height: viewHeight() };
        const local = (Number(ev.clientY) || 0) - (rect.top || 0);
        const h = rect.height || viewHeight();
        if (local < EDGE) list.scrollTop = Math.max(0, (list.scrollTop || 0) - 12);
        else if (local > h - EDGE) list.scrollTop = (list.scrollTop || 0) + 12;
        const at = dropAt(rows, local + (list.scrollTop || 0), { movingKeys: new Set(drag.keys) });
        drag.target = at;
        for (const el of sizer.children) setOn(el, "is-drop-into", !!at && at.place === "inside" && el.getAttribute("data-key") === at.key);
        if (at && at.place !== "inside") { dropLine.style.top = `${at.line}px`; dropLine.removeAttribute("hidden"); }
        else dropLine.setAttribute("hidden", "");
      };
      const up = () => {
        const was = drag;
        const wasActive = !!was?.active;
        endDrag();
        if (!wasActive || !was.target) return;
        suppressClick = true;
        dropOn(was.keys, was.target.key, was.target.place);
      };
      for (const [type, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", () => endDrag()]]) {
        doc.addEventListener(type, fn, true);
        drag.listeners.push([type, fn]);
      }
    });

    // ---- keys
    on(list, "keydown", (e) => {
      if (e.target !== list && actionOf(e.target) === "rename") return;
      if (!tree || !rows.length) { if (e.key === "Escape") deps.focusCanvas?.(); return; }
      const idx = focusKey ? rowIndex(focusKey) : -1;
      const cur = idx >= 0 ? rows[idx] : null;
      const go = (to, extend) => { const r = rows[Math.min(rows.length - 1, Math.max(0, to))]; focusRow(r.key, { select: true, extend }); };
      const action = !e.ctrlKey && !e.metaKey && !e.altKey ? KEY_ACTIONS[e.key] : null;
      if (action) {
        e.preventDefault?.();
        doAction(action, actionNodes().map((n) => n.key));
        return;
      }
      switch (e.key) {
        case "ArrowDown":
        case "ArrowUp": {
          e.preventDefault?.();
          if (e.altKey) { step(e.key === "ArrowUp" ? -1 : 1); return; }
          go(idx < 0 ? 0 : idx + (e.key === "ArrowDown" ? 1 : -1), e.shiftKey);
          return;
        }
        case "Home": e.preventDefault?.(); go(0, e.shiftKey); return;
        case "End": e.preventDefault?.(); go(rows.length - 1, e.shiftKey); return;
        case "ArrowRight":
          e.preventDefault?.();
          if (cur?.hasChildren) { if (cur.collapsed) setCollapsedKey(cur.key, false); else go(idx + 1, false); }
          return;
        case "ArrowLeft":
          e.preventDefault?.();
          if (!cur) return;
          if (cur.hasChildren && !cur.collapsed) setCollapsedKey(cur.key, true);
          else if (cur.node.parent && rowIndex(cur.node.parent.key) >= 0) go(rowIndex(cur.node.parent.key), false);
          return;
        case " ":
        case "Spacebar":
          e.preventDefault?.();
          if (cur) toggleEye(cur.key);
          return;
        case "Enter":
          e.preventDefault?.();
          if (cur) zoomTo(cur.key);
          return;
        case "F2":
          e.preventDefault?.();
          if (cur) startRename(cur.key);
          return;
        case "m":
        case "M":
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          e.preventDefault?.();
          try { moveSelect.focus(); } catch { /* detached */ }
          return;
        case "ContextMenu":
          e.preventDefault?.();
          if (cur) openMenu(cur.key);
          return;
        case "Escape":
          e.preventDefault?.();
          deps.focusCanvas?.();
          return;
        default:
      }
    });
    on(list, "focus", () => {
      if (!focusKey && rows.length) { focusKey = rows.find((r) => rowSelected(r.node, selected))?.key ?? rows[0].key; draw(true); }
    });

    // ---- filter and toggles
    on(filter, "input", () => {
      filterText = filter.value;
      list.scrollTop = 0;
      computeRows();
      draw(true);
    });
    on(filter, "keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault?.(); try { list.focus(); } catch { /* detached */ } if (rows.length && !focusKey) { focusKey = rows[0].key; draw(true); } }
      else if (e.key === "Escape") {
        if (filter.value) { e.preventDefault?.(); filter.value = ""; filterText = ""; computeRows(); draw(true); }
        else deps.focusCanvas?.();
      }
    });
    on(frameBtn, "click", () => { onlyFrame = !onlyFrame; computeRows(); draw(true); });
    on(lockedBtn, "click", () => { hideLocked = !hideLocked; computeRows(); draw(true); });
    on(collapseBtn, "click", () => {
      const all = tree ? containerKeys(tree) : new Set();
      const allCollapsed = all.size > 0 && [...all].every((k) => collapsed.has(k));
      collapsed = allCollapsed ? new Set() : new Set(all);
      computeRows();
      draw(true);
    });

    // ---- visibility: the scene is watched only while this tab is showing
    let observer = null;
    const Observer = view?.MutationObserver;
    const shown = () => {
      if (dead || !visible()) return;
      subscribe();
      if (dirty || !tree) { dirty = false; rebuild(); } else tick();
    };
    const hidden = () => { unsubscribe(); if (cancelFrame) { cancelFrame(); cancelFrame = null; } dirty = true; };
    if (typeof Observer === "function") {
      try {
        observer = new Observer(() => { if (visible()) shown(); else hidden(); });
        observer.observe(root, { attributes: true, attributeFilter: ["hidden", "class"] });
      } catch { observer = null; }
    }

    rebuild();
    if (visible()) subscribe();

    return {
      shown,
      hidden,
      refresh() { if (dead) return; if (visible()) { unsubscribe(); subscribe(); rebuild(); } else { hidden(); } },
      focusFilter() { try { filter.focus(); filter.select?.(); } catch { /* detached */ } },
      state: () => ({ rows: rows.map((r) => r.key), selected: [...selected], focusKey, collapsed: [...collapsed], subscribed: !!off, renaming: rename?.key ?? null, filter: filterText }),
      dispose() {
        if (dead) return;
        dead = true;
        closeMenu();
        unsubscribe();
        try { observer?.disconnect(); } catch { /* gone */ }
        if (cancelFrame) { cancelFrame(); cancelFrame = null; }
        endDrag();
        for (const [node, type, fn, opts] of listeners.splice(0)) node.removeEventListener?.(type, fn, opts);
        try { root.className = String(root.className).replace(/\bplexus-lp\b/g, "").trim(); } catch { /* detached */ }
      },
    };
  }
}
