import {
  applies, formatHotkey, hitRanges, noSelection, prepare, queryTokens, search, sections as buildSections, whyNot,
} from "../model/command-rank.js";
import { DEFAULT_ACTIONS, kindOf } from "../model/selection-bar-tools.js";
import { fillCommandIcon } from "./icon-node.js";

const MIN_Z = 100003;
const WINDOW = 60;
const NEAR_END = 200;
const PAGE = 8;
const PIN_CAP = 12;

const warn = (what, ...rest) => console.warn(`[plexus] ${what}`, ...rest);
const open = new WeakMap();
let uniq = 0;

const RECENT_KEY = "plexus-recent-commands";
const RECENT_CAP = 12;
const memory = new WeakMap();

export function filterCommands(commands, query) {
  const tokens = queryTokens(query);
  if (!tokens.length) return [...commands];
  return search(prepare(commands), query).rows.map((r) => r.cmd);
}

// The single Plexus palette entry opens this list, so Roam's keydown handler pays for two palette commands instead of 23.
export function openCommandList({
  doc, commands = [], ctx = {}, zIndex = 0, onClose, storage, recents = true, title, mac = false,
  selection, pinned, onPin, sections: wantSections, groupOrder = [], match = null,
  setTimeout: setT = (...a) => globalThis.setTimeout(...a),
} = {}) {
  const existing = open.get(doc);
  if (existing) { existing.focus(); return existing.handle; }

  const sel = selection ?? noSelection();
  const prepared = prepare(commands);
  const grouped = prepared.some((r) => r.cmd.group);
  const useSections = wantSections ?? recents !== false;
  const pinning = typeof onPin === "function";
  const pins = Array.isArray(pinned) ? pinned.filter((id) => typeof id === "string") : [];
  const id = `plexus-cmdlist-${++uniq}`;

  let dead = false;
  let active = 0;
  let entries = [];
  let rowCount = 0;
  let builtE = 0;
  let builtRows = 0;
  const rowEntries = [];
  let fallback = false;
  let note = "";
  let lastMouse = null;
  let recentList = [];

  const store = () => {
    if (storage) return storage;
    try { return doc.defaultView?.localStorage ?? null; } catch { return null; }
  };
  const readRecents = () => {
    try {
      const raw = store()?.getItem(RECENT_KEY);
      if (raw == null) return memory.get(doc) ?? [];
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list.filter((x) => typeof x === "string" && x) : [];
    } catch { return memory.get(doc) ?? []; }
  };
  const recordRecent = (cid) => {
    if (!cid || !recents) return;
    const next = [cid, ...readRecents().filter((x) => x !== cid)].slice(0, RECENT_CAP);
    memory.set(doc, next);
    try { store()?.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* storage is best effort */ }
  };
  if (recents) recentList = readRecents();

  const root = doc.createElement("div");
  root.className = "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-picker plexus-cmdlist";
  root.style.zIndex = String(Math.max(zIndex || 0, MIN_Z));
  const inputRow = doc.createElement("div");
  inputRow.className = "plexus-cmdlist-inputrow";
  const input = doc.createElement("input");
  input.className = "plexus-portal plexus-picker-input";
  input.setAttribute("type", "text");
  input.setAttribute("placeholder", title ?? "Search commands");
  input.setAttribute("spellcheck", "false");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", `${id}-list`);
  input.setAttribute("aria-expanded", "true");
  const countEl = doc.createElement("span");
  countEl.className = "plexus-cmdlist-count";
  inputRow.append(input, countEl);
  const main = doc.createElement("div");
  main.className = "rm-autocomplete__results-main";
  const scroll = doc.createElement("div");
  scroll.className = "rm-autocomplete__results-scroll";
  scroll.setAttribute("role", "listbox");
  scroll.setAttribute("id", `${id}-list`);
  const footer = doc.createElement("div");
  footer.className = "rm-autocomplete-footer";
  const footerTitle = doc.createElement("div");
  footerTitle.className = "rm-autocomplete-footer__title";
  const footerKeys = doc.createElement("div");
  footerKeys.className = "plexus-cmdlist-keys";
  footerKeys.textContent = mac
    ? `↵ run${pinning ? "   ⌥↵ pin" : ""}   esc`
    : `Enter run${pinning ? "   Alt+Enter pin" : ""}   Esc`;
  footer.append(footerTitle, footerKeys);
  main.append(scroll, footer);
  root.append(inputRow, main);

  const stop = (e) => e.stopPropagation();
  root.addEventListener("pointerdown", stop);
  root.addEventListener("mousedown", (e) => { if (e.target !== input) e.preventDefault(); e.stopPropagation(); });
  root.addEventListener("click", stop);

  const onDocPointer = (e) => { if (!(e?.target && root.contains?.(e.target))) close(); };

  function close() {
    if (dead) return;
    dead = true;
    doc.removeEventListener?.("pointerdown", onDocPointer, true);
    root.remove();
    if (open.get(doc)?.handle === handle) open.delete(doc);
    try { onClose?.(); } catch (error) { warn("command list close callback failed", error); }
  }
  const focus = () => { try { input.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ } };
  const handle = { close, focus };

  const query = () => String(input.value ?? "");
  const entryOfRow = (k) => entries[rowEntries[k]];

  function metaOf(en, filtering) {
    if (en.a === "no") return en.reason;
    if (en.section === "Pinned") return "Pinned";
    const c = en.row.cmd;
    if (c.detail) return c.detail;
    if (filtering && c.group) return c.group;
    return "";
  }

  function computeEntries() {
    const q = query().trim();
    entries = [];
    rowEntries.length = 0;
    fallback = false;
    const push = (row, section) => {
      const a = applies(row.cmd.when, sel);
      entries.push({ row, a, reason: a === "no" ? whyNot(row.cmd.when, sel) : "", section, k: rowEntries.length, node: null });
      rowEntries.push(entries.length - 1);
    };
    const filtering = q !== "";
    let starts = [];
    if (filtering) {
      if (typeof match === "function") {
        const scored = [];
        for (const row of prepared) {
          const score = match(q, row.cmd.label);
          if (typeof score === "number" && Number.isFinite(score)) scored.push({ row, score });
        }
        scored.sort((x, y) => y.score - x.score || x.row.idx - y.row.idx);
        for (const s of scored) push(s.row, "");
      } else {
        const out = search(prepared, q, { sel, recentIds: recentList });
        fallback = out.fallback;
        for (const row of out.rows) push(row, "");
      }
    } else if (useSections || grouped) {
      const list = buildSections(prepared, {
        sel: useSections ? sel : undefined, pinnedIds: useSections ? pins : [], recentIds: useSections ? recentList : [], groupOrder,
        leadIds: useSections ? (DEFAULT_ACTIONS[kindOf(sel)] ?? []) : [],
      });
      for (const s of list) {
        entries.push({ header: true, title: s.title, count: s.rows.length, node: null });
        starts.push(rowEntries.length);
        for (const row of s.rows) push(row, s.title);
      }
    } else {
      for (const row of prepared) push(row, "");
    }
    rowCount = rowEntries.length;
    return { filtering, starts, q };
  }

  let sectionStarts = [];
  let filteringNow = false;
  let tokens = [];

  function makeHeader(en) {
    const node = doc.createElement("div");
    node.className = "plexus-cmd-header";
    node.setAttribute("role", "presentation");
    const t = doc.createElement("span");
    t.className = "plexus-cmd-header-title";
    t.textContent = en.title;
    const n = doc.createElement("span");
    n.className = "plexus-cmd-header-count";
    n.textContent = String(en.count);
    node.append(t, n);
    return node;
  }

  function fillLabel(span, label) {
    const ranges = filteringNow ? hitRanges(label, tokens) : [];
    if (!ranges.length || typeof doc.createTextNode !== "function") { span.textContent = label; return; }
    let at = 0;
    const text = (from, to) => { if (to > from) span.append(doc.createTextNode(label.slice(from, to))); };
    for (const [from, to] of ranges) {
      text(at, from);
      const mark = doc.createElement("mark");
      mark.className = "plexus-cmd-hit";
      mark.textContent = label.slice(from, to);
      span.append(mark);
      at = to;
    }
    text(at, label.length);
  }

  function makeRow(en) {
    const cmd = en.row.cmd;
    const node = doc.createElement("div");
    node.setAttribute("title", cmd.label);
    node.setAttribute("role", "option");
    node.setAttribute("id", `${id}-o${en.k}`);
    node.setAttribute("data-k", String(en.k));
    node.setAttribute("aria-selected", "false");
    node.className = `dont-unfocus-block plexus-cmd-row${en.a === "no" ? " plexus-cmd-dim" : ""}`;
    const inner = doc.createElement("div");
    inner.className = "rm-autocomplete-result";
    // A fixed 16 px slot, empty when the command has no icon, so labels line up.
    const mark = doc.createElement("span");
    mark.className = "plexus-cmd-icon";
    fillCommandIcon(mark, cmd.id, cmd.group);
    const label = doc.createElement("span");
    label.className = "plexus-cmd-label";
    fillLabel(label, String(cmd.label ?? ""));
    inner.append(mark, label);
    const meta = metaOf(en, filteringNow);
    if (meta) {
      const m = doc.createElement("span");
      m.className = "plexus-cmd-group";
      m.textContent = meta;
      inner.append(m);
    }
    if (cmd.hotkey) {
      const kbd = doc.createElement("kbd");
      kbd.className = "plexus-cmdlist-kbd";
      kbd.textContent = formatHotkey(cmd.hotkey, mac);
      inner.append(kbd);
    }
    node.append(inner);
    return node;
  }

  function buildMore(limit = WINDOW) {
    const target = builtRows + limit;
    const batch = [];
    while (builtE < entries.length && builtRows < target) {
      const en = entries[builtE++];
      if (en.header) en.node = makeHeader(en);
      else { en.node = makeRow(en); builtRows++; }
      batch.push(en.node);
    }
    if (batch.length) scroll.append(...batch);
  }

  const hasMore = () => builtE < entries.length;

  function footerLeft() {
    const en = rowCount ? entryOfRow(active) : null;
    let text = note;
    if (!text && en) text = en.a === "no" ? en.reason : (en.row.cmd.hint ?? "");
    if (!text && fallback) text = "Closest matches";
    footerTitle.textContent = text || (title ?? "Plexus commands");
  }

  function setActive(k, scrollTo) {
    if (!rowCount) { active = 0; footerLeft(); return; }
    const next = Math.max(0, Math.min(k, rowCount - 1));
    while (next >= builtRows && hasMore()) buildMore(WINDOW);
    const prev = entryOfRow(active)?.node;
    if (prev && active !== next) { prev.className = prev.className.replace(" plexus-cmd-active", ""); prev.setAttribute("aria-selected", "false"); }
    active = next;
    note = "";
    const en = entryOfRow(active);
    const node = en?.node;
    if (node) {
      if (!/ plexus-cmd-active/.test(node.className)) node.className += " plexus-cmd-active";
      node.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", node.attrs?.id ?? `${id}-o${active}`);
      if (scrollTo) {
        const head = entries[rowEntries[active] - 1];
        if (head?.header) head.node?.scrollIntoView?.({ block: "nearest" });
        node.scrollIntoView?.({ block: "nearest" });
      }
    }
    footerLeft();
  }

  function render() {
    if (dead) return;
    const state = computeEntries();
    filteringNow = state.filtering;
    sectionStarts = state.starts;
    tokens = queryTokens(state.q);
    scroll.replaceChildren?.();
    builtE = 0;
    builtRows = 0;
    active = 0;
    note = "";
    countEl.textContent = state.filtering ? `${rowCount} of ${commands.length}` : String(commands.length);
    if (!rowCount) {
      const row = doc.createElement("div");
      row.className = "dont-unfocus-block plexus-cmdlist-empty";
      const inner = doc.createElement("div");
      inner.className = "rm-autocomplete-result";
      inner.textContent = "No matching command";
      row.append(inner);
      scroll.append(row);
      input.setAttribute("aria-activedescendant", "");
      footerLeft();
      return;
    }
    buildMore(WINDOW);
    setActive(0, false);
    if (scroll.scrollTop) scroll.scrollTop = 0;
  }

  function run(cmd) {
    if (dead || !cmd) return;
    close();
    recordRecent(cmd.id);
    setT(() => {
      try {
        const out = cmd.run(ctx);
        if (out && typeof out.catch === "function") out.catch((error) => warn("command failed", cmd.id, error));
      } catch (error) { warn("command failed", cmd.id, error); }
    }, 0);
  }

  function togglePin() {
    const en = rowCount ? entryOfRow(active) : null;
    const cid = en?.row.cmd.id;
    if (!pinning || !cid) return;
    const at = pins.indexOf(cid);
    const now = at === -1;
    if (now) { pins.push(cid); while (pins.length > PIN_CAP) pins.shift(); } else pins.splice(at, 1);
    try { onPin(cid, now); } catch (error) { warn("pin failed", cid, error); }
    note = now ? "Pinned" : "Unpinned";
    footerLeft();
  }

  const rowOf = (target) => {
    for (let n = target; n && n !== scroll; n = n.parentNode) {
      const k = n.getAttribute?.("data-k");
      if (k != null) return Number(k);
    }
    return -1;
  };

  scroll.addEventListener("mousemove", (e) => {
    if (lastMouse && lastMouse[0] === e.clientX && lastMouse[1] === e.clientY) return;
    lastMouse = [e.clientX, e.clientY];
    const k = rowOf(e.target);
    if (k >= 0 && k !== active) setActive(k, false);
  });
  scroll.addEventListener("click", (e) => {
    e.stopPropagation();
    const k = rowOf(e.target);
    if (k >= 0) run(entryOfRow(k)?.row.cmd);
  });
  scroll.addEventListener("scroll", () => {
    if (dead || !hasMore()) return;
    if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - NEAR_END) buildMore(WINDOW);
  });

  function onInput() {
    if (dead) return;
    render();
  }

  function sectionStartOf(k) {
    let s = 0;
    for (const st of sectionStarts) { if (st <= k) s = st; else break; }
    return s;
  }

  function onKeydown(e) {
    e.stopPropagation();
    if (dead || e.isComposing || e.keyCode === 229) return;
    const ctrlOnly = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const bare = plain && !e.shiftKey;
    const altOnly = e.altKey && !e.metaKey && !e.ctrlKey;
    let target = null;
    if (bare && e.key === "ArrowDown") target = rowCount ? (active + 1) % rowCount : 0;
    else if (bare && e.key === "ArrowUp") target = rowCount ? (active - 1 + rowCount) % rowCount : 0;
    else if (ctrlOnly && e.key === "n") target = rowCount ? (active + 1) % rowCount : 0;
    else if (ctrlOnly && e.key === "p") target = rowCount ? (active - 1 + rowCount) % rowCount : 0;
    else if (bare && e.key === "PageDown") target = Math.min(active + PAGE, Math.max(rowCount - 1, 0));
    else if (bare && e.key === "PageUp") target = Math.max(active - PAGE, 0);
    else if (plain && e.key === "Tab") {
      e.preventDefault();
      if (!filteringNow && sectionStarts.length > 1) {
        const s = sectionStartOf(active);
        const at = sectionStarts.indexOf(s);
        const to = e.shiftKey ? (at - 1 + sectionStarts.length) % sectionStarts.length : (at + 1) % sectionStarts.length;
        setActive(sectionStarts[to], true);
      }
      return;
    } else if (plain && e.key === "Enter") { e.preventDefault(); if (rowCount) run(entryOfRow(active)?.row.cmd); return; }
    else if (altOnly && e.key === "Enter") { e.preventDefault(); togglePin(); return; }
    else if (e.key === "Escape") { e.preventDefault(); close(); return; }
    else return;
    e.preventDefault();
    if (rowCount) setActive(target, true);
  }

  function onBlur() {
    if (dead) return;
    setT(() => {
      if (dead) return;
      const a = doc.activeElement;
      if (!a || !root.contains?.(a)) close();
    }, 0);
  }

  input.addEventListener("input", onInput);
  input.addEventListener("keydown", onKeydown);
  input.addEventListener("keyup", stop);
  input.addEventListener("keypress", stop);
  input.addEventListener("blur", onBlur);

  open.set(doc, { handle, focus });
  try {
    doc.body.append(root);
    doc.addEventListener?.("pointerdown", onDocPointer, true);
    render();
    setT(() => { if (!dead) focus(); }, 0);
  } catch (error) { warn("command list open failed", error); close(); }
  return handle;
}
