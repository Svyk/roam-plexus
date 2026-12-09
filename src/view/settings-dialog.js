import { DEFAULT_DRAWING_NAME, HOTKEYS, SETTING_IDS, drawingNameOf, formatHotkey, laserColorOf } from "../settings.js";

const STOP_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut", "mousedown", "pointerdown", "wheel", "click"];
const open = new WeakMap();

const clampInt = (value, fallback, min, max) => {
  const n = Number(value);
  const base = value === "" || value == null || !Number.isFinite(n) ? fallback : n;
  return Math.min(max, Math.max(min, Math.round(base)));
};

// A select stores one of its option values as a string; anything else shows the default option (first unless defaultIndex).
const selectValue = (f, v) => {
  const s = v == null ? "" : String(v);
  return f.options.some(([value]) => value === s) ? s : f.options[f.defaultIndex ?? 0][0];
};

const SECTIONS = ["Canvas", "Links", "Embeds", "Presenting", "New drawings", "Advanced"];

// section: heading the row sits under. help: one plain line, only where the label is not enough.
const FIELDS = [
  { section: "Canvas", id: SETTING_IDS.dblclickText, label: "Double-click empty canvas adds text", type: "checkbox", fallback: true },
  { section: "Canvas", id: SETTING_IDS.canvasMenu, label: "Show the canvas right-click menu", type: "checkbox", fallback: true, help: "Plexus commands stay in the command list." },
  { section: "Canvas", id: SETTING_IDS.wheelInvert, label: "Reverse zoom direction", type: "checkbox", fallback: false, help: "Applies to Ctrl or Cmd plus wheel, and to pinch." },
  { section: "Canvas", id: SETTING_IDS.fitOnOpen, label: "Fit drawing when it opens", type: "checkbox", fallback: false },
  { section: "Canvas", id: SETTING_IDS.fitOnResize, label: "Fit drawing when the window resizes", type: "checkbox", fallback: false, help: "Stops once you pan or zoom." },
  { section: "Canvas", id: SETTING_IDS.zoomMin, label: "Smallest zoom (%)", type: "number", fallback: 10, min: 10, max: 100 },
  { section: "Canvas", id: SETTING_IDS.zoomMax, label: "Largest zoom (%)", type: "number", fallback: 3000, min: 100, max: 3000 },
  { section: "Canvas", id: SETTING_IDS.dynamicStyle, label: "Tint the toolbar from the canvas colour", type: "select", options: [["none", "Off"], ["colourful", "Colourful"], ["grey", "Grey"]] },
  { section: "Canvas", id: SETTING_IDS.selectionBar, label: "Show the selection bar", type: "checkbox", fallback: true },
  { section: "Canvas", id: SETTING_IDS.autoShape, label: "Turn rough shapes into clean ones", type: "checkbox", fallback: false },
  { section: "Canvas", id: SETTING_IDS.animation, label: "Animation", type: "select", options: [["system", "Follow system"], ["on", "On"], ["off", "Off"]] },
  { section: "Canvas", id: SETTING_IDS.minimap, label: "Minimap", type: "checkbox", fallback: true },
  { section: "Canvas", id: SETTING_IDS.compass, label: "Compass", type: "checkbox", fallback: true },
  { section: "Links", id: SETTING_IDS.openInSidebar, label: "Open regions in sidebar", type: "checkbox", fallback: false },
  { section: "Links", id: SETTING_IDS.regionLanding, label: "Open region links in the drawing", type: "checkbox", fallback: false },
  { section: "Links", id: SETTING_IDS.zoomCap, label: "Zoom limit", type: "select", options: [["100", "100%"], ["150", "150%"], ["200", "200%"]], help: "Highest zoom when Plexus jumps to a region." },
  { section: "Links", id: SETTING_IDS.linkCtrlClick, label: "Ctrl/Cmd-click opens a link", type: "checkbox", fallback: true },
  { section: "Links", id: SETTING_IDS.linkDblClick, label: "Double-click opens a link", type: "checkbox", fallback: true },
  { section: "Links", id: SETTING_IDS.linkLongPress, label: "Long press opens a link", type: "checkbox", fallback: true },
  { section: "Links", id: SETTING_IDS.linkTarget, label: "Open links in", type: "select", options: [["main", "Main window"], ["sidebar", "Right sidebar"]] },
  { section: "Links", id: SETTING_IDS.previewModifier, label: "Preview links only while holding Ctrl/Cmd", type: "checkbox", fallback: false },
  { section: "Links", id: SETTING_IDS.pasteRefs, label: "Paste refs as", type: "select", options: [["text", "Text"], ["embed", "Embed"], ["link", "Link"]] },
  { section: "Links", id: SETTING_IDS.pasteMultiline, label: "Paste several lines", type: "select", options: [["ask", "Ask"], ["one", "As one text"], ["each", "One per line"]] },
  { section: "Embeds", id: SETTING_IDS.inlineDisplay, label: "Region refs inside text", type: "select", options: [["thumbnail", "Thumbnail"], ["link", "Link"]] },
  { section: "Embeds", id: SETTING_IDS.figureHeight, label: "Image height (px)", type: "number", fallback: 280, min: 80, max: 1200 },
  { section: "Embeds", id: SETTING_IDS.thumbHeight, label: "Thumbnail height (px)", type: "number", fallback: 72, min: 24, max: 400 },
  { section: "Embeds", id: SETTING_IDS.darkCrops, label: "Match dark theme", type: "checkbox", fallback: true },
  { section: "Embeds", id: SETTING_IDS.showBacklinks, label: "Show backlinks on canvas", type: "checkbox", fallback: true },
  { section: "Embeds", id: SETTING_IDS.captionDisplay, label: "Caption under crops", type: "select", options: [["written", "When written"], ["always", "Always"], ["never", "Never"]] },
  { section: "Embeds", id: SETTING_IDS.captionMode, label: "Caption mode", type: "select", options: [["auto", "Auto"], ["ask", "Ask"], ["none", "None"]] },
  { section: "Embeds", id: SETTING_IDS.pinSize, label: "Pin size", type: "select", defaultIndex: 1, options: [["4", "4%"], ["8", "8%"], ["12", "12%"]] },
  { section: "Embeds", id: SETTING_IDS.numberPins, label: "Number pins", type: "checkbox", fallback: false },
  { section: "Embeds", id: SETTING_IDS.embedWrap, label: "Wrap embedded text at (characters)", type: "number", fallback: 0, min: 0, max: 500, help: "0 keeps each line as written." },
  { section: "Embeds", id: SETTING_IDS.embedLimit, label: "Page embed length (characters)", type: "number", fallback: 200, min: 1, max: 2000 },
  { section: "Embeds", id: SETTING_IDS.embedStripQuote, label: "Remove leading > from embedded text", type: "checkbox", fallback: false },
  { section: "Embeds", id: SETTING_IDS.thumbRename, label: "Renaming a thumbnail frame", type: "select", options: [["always", "Rename the thumbnail too"], ["ask", "Ask first"], ["never", "Keep the old thumbnail"]] },
  { section: "Presenting", id: SETTING_IDS.printSize, label: "Print page size", type: "select", options: [["letter", "Letter"], ["a4", "A4"], ["16:9", "16:9 slide"]] },
  { section: "Presenting", id: SETTING_IDS.printMargin, label: "Print margin (mm)", type: "number", fallback: 10, min: 0, max: 30 },
  { section: "Presenting", id: SETTING_IDS.laserColor, label: "Laser pointer color", type: "color" },
  { section: "Presenting", id: SETTING_IDS.laserDecay, label: "Laser fade (ms)", type: "number", fallback: 1000, min: 300, max: 3000 },
  { section: "Presenting", id: SETTING_IDS.laserLength, label: "Laser trail length", type: "select", defaultIndex: 1, options: [["short", "Short"], ["medium", "Medium"], ["long", "Long"]] },
  { section: "New drawings", id: SETTING_IDS.drawingName, label: "New drawing page name", type: "text", fallback: DEFAULT_DRAWING_NAME },
  { section: "New drawings", id: SETTING_IDS.openMode, label: "Open drawings in", type: "select", options: [["edit", "Edit"], ["view", "View only"], ["zen", "Zen"]] },
  { section: "New drawings", id: SETTING_IDS.cardHome, label: "New note cards go", type: "select", options: [["drawing", "Under the drawing"], ["page", "On the drawing's page"], ["daily", "On today's page"]] },
  { section: "Advanced", id: SETTING_IDS.mmTagColors, label: "Mind map tag colors", type: "freetext", fallback: "", placeholder: "urgent=#ffc9c9, done=#b2f2bb" },
  { section: "Advanced", id: SETTING_IDS.cardAltArrows, label: "Card Alt+arrows", type: "checkbox", fallback: true },
  { section: "Advanced", id: SETTING_IDS.cardParent, label: "Card Shift+Tab", type: "checkbox", fallback: true },
  { section: "Advanced", id: SETTING_IDS.cardCopy, label: "Card copy link", type: "checkbox", fallback: true },
  { section: "Advanced", id: SETTING_IDS.cardSidebar, label: "Card open in sidebar", type: "checkbox", fallback: true },
  { section: "Advanced", id: SETTING_IDS.cardQuickLook, label: "Card quick look", type: "checkbox", fallback: true },
];

// Read-only. Native keys are listed only once measured (spec section 13); at present none are.
const NATIVE_SHORTCUTS = [["Back", "Alt+\u2190"], ["Edit embed", "F2"]];

export function openSettingsDialog({ doc, get = () => undefined, set = () => {}, onChanged = () => {}, zIndex = 100000, dark = false, mac } = {}) {
  const existing = open.get(doc);
  if (existing) {
    try { existing.focus(); } catch (error) { console.warn("[plexus] settings focus failed", error); }
    return existing.handle;
  }

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };

  const d = el("dialog", `plexus-portal plexus-settings${dark ? " plexus-settings--dark" : ""}`);
  const stop = (e) => e?.stopPropagation?.();
  for (const type of STOP_EVENTS) d.addEventListener(type, stop);

  const stored = (f) => {
    let v;
    try { v = get(f.id); } catch { v = undefined; }
    if (f.type === "number") return String(clampInt(v, f.fallback, f.min, f.max));
    if (f.type === "select") return selectValue(f, v);
    if (f.type === "text") return drawingNameOf(v);
    if (f.type === "freetext") return typeof v === "string" ? v : f.fallback;
    if (f.type === "color") return laserColorOf(v);
    return v == null ? f.fallback : !!v;
  };
  const current = (f, input) => {
    if (f.type === "number") return String(clampInt(input.value, f.fallback, f.min, f.max));
    if (f.type === "select") return selectValue(f, input.value);
    if (f.type === "text") return drawingNameOf(input.value);
    if (f.type === "freetext") return String(input.value ?? "");
    if (f.type === "color") return laserColorOf(input.value);
    return !!input.checked;
  };

  const inputs = [];
  const rows = [];
  const sections = [];
  d.append(el("div", "plexus-settings-title", "Plexus settings"));
  const filter = el("input", "plexus-settings-filter");
  filter.type = "search";
  filter.placeholder = "Filter settings";
  filter.setAttribute?.("aria-label", "Filter settings");
  d.append(filter);
  const body = el("div", "plexus-settings-body");
  d.append(body);

  const buildInput = (f) => {
    let input;
    if (f.type === "select") {
      input = el("select", "plexus-settings-input");
      for (const [value, text] of f.options) {
        const o = el("option", null, text);
        o.value = value;
        input.append(o);
      }
      input.value = stored(f);
    } else if (f.type === "text" || f.type === "freetext") {
      input = el("input", "plexus-settings-input");
      input.type = "text";
      if (f.placeholder) input.placeholder = f.placeholder;
      input.value = stored(f);
    } else if (f.type === "color") {
      input = el("input", "plexus-settings-input");
      input.type = "color";
      input.value = stored(f);
    } else if (f.type === "number") {
      input = el("input", "plexus-settings-input");
      input.type = "number";
      input.min = String(f.min);
      input.max = String(f.max);
      input.value = stored(f);
    } else {
      input = el("input", "plexus-settings-input");
      input.type = "checkbox";
      input.checked = stored(f);
    }
    input.setAttribute?.("data-setting", f.id);
    return input;
  };

  for (const name of SECTIONS) {
    const mine = FIELDS.filter((f) => f.section === name);
    if (!mine.length) continue;
    const head = el("div", "plexus-settings-section", name);
    body.append(head);
    const section = { head, rows: [] };
    sections.push(section);
    for (const f of mine) {
      const row = el("label", "plexus-settings-row");
      const text = el("span", "plexus-settings-text");
      text.append(el("span", "plexus-settings-label", f.label));
      if (f.help) text.append(el("span", "plexus-settings-help", f.help));
      const input = buildInput(f);
      row.append(text, input);
      body.append(row);
      inputs.push([f, input]);
      const entry = { row, haystack: `${name} ${f.label} ${f.help ?? ""}`.toLowerCase() };
      rows.push(entry);
      section.rows.push(entry);
    }
  }

  const isMac = mac ?? /mac|iphone|ipad/i.test(String(doc?.defaultView?.navigator?.platform ?? ""));
  const shortcutHead = el("div", "plexus-settings-section", "Shortcuts");
  body.append(shortcutHead);
  const shortcutRows = [];
  const shortcuts = [...HOTKEYS.map((h) => [h.label, formatHotkey(h.spec, { mac: isMac })]), ...NATIVE_SHORTCUTS];
  for (const [label, keys] of shortcuts) {
    const row = el("div", "plexus-settings-row plexus-settings-shortcut");
    row.append(el("span", "plexus-settings-label", label), el("kbd", "plexus-settings-kbd", keys));
    body.append(row);
    shortcutRows.push({ row, haystack: `shortcuts keys ${label} ${keys}`.toLowerCase() });
  }
  const shortcutNote = el("div", "plexus-settings-note", "Mind map is a Roam hotkey: change it in Roam Settings \u203a Hotkeys. The other keys work while a drawing is open.");
  body.append(shortcutNote);
  const empty = el("div", "plexus-settings-empty", "No settings match");
  empty.hidden = true;
  body.append(empty);

  // Narrows rows as you type; every word must appear in the section, label or help line.
  const applyFilter = () => {
    const words = String(filter.value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const show = (entry) => !words.length || words.every((w) => entry.haystack.includes(w));
    let any = false;
    for (const section of sections) {
      let count = 0;
      for (const entry of section.rows) {
        const ok = show(entry);
        entry.row.hidden = !ok;
        if (ok) count++;
      }
      section.head.hidden = count === 0;
      if (count) any = true;
    }
    let shortcutCount = 0;
    for (const entry of shortcutRows) {
      const ok = show(entry);
      entry.row.hidden = !ok;
      if (ok) shortcutCount++;
    }
    shortcutHead.hidden = shortcutCount === 0;
    shortcutNote.hidden = !!words.length;
    if (shortcutCount) any = true;
    empty.hidden = any;
  };
  filter.addEventListener("input", applyFilter);

  // Writes the fields that differ from the stored value; onChanged fires once after all writes settle.
  const commit = (only) => {
    const writes = [];
    for (const [f, input] of inputs) {
      if (only && only !== input) continue;
      try {
        const value = current(f, input);
        if (value === stored(f)) continue;
        writes.push(Promise.resolve(set(f.id, value)).catch((error) => console.warn("[plexus] settings write failed", f.id, error)));
      } catch (error) {
        console.warn("[plexus] settings write failed", f.id, error);
      }
    }
    if (!writes.length) return Promise.resolve();
    return Promise.all(writes).then(() => {
      try { onChanged(); } catch (error) { console.warn("[plexus] settings onChanged failed", error); }
    });
  };

  // A text or free-text field is committed on Close and Esc only, so a half-typed name is never saved.
  for (const [f, input] of inputs) if (f.type !== "text" && f.type !== "freetext") input.addEventListener("change", () => { if (f.type === "number") input.value = current(f, input); commit(input); });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    commit();
    open.delete(doc);
    for (const type of STOP_EVENTS) d.removeEventListener?.(type, stop);
    filter.removeEventListener?.("input", applyFilter);
    d.removeEventListener?.("cancel", close);
    d.removeEventListener?.("close", close);
    try { if (typeof d.close === "function") d.close(); } catch (error) { console.warn("[plexus] settings close failed", error); }
    d.remove?.();
  };

  const actions = el("div", "plexus-settings-actions");
  const closeButton = el("button", "plexus-toolbar-button", "Close");
  closeButton.type = "button";
  closeButton.addEventListener("click", close);
  actions.append(closeButton);
  d.append(actions);
  d.addEventListener("cancel", close);
  d.addEventListener("close", close);

  doc.body.append(d);
  if (typeof d.showModal === "function") d.showModal();
  else {
    d.setAttribute?.("open", "");
    if (d.style) d.style.zIndex = String(zIndex);
  }

  const handle = { close };
  const focusFilter = () => { try { filter.focus?.(); } catch (error) { console.warn("[plexus] settings focus failed", error); } };
  focusFilter();
  open.set(doc, { handle, focus: focusFilter });
  return handle;
}
