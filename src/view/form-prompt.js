// Small modal form for command packs. Same keyboard isolation as the name prompt: typing never reaches Roam or
// Excalidraw. Enter submits (not from a button or a textarea), Escape and Cancel close, one prompt is open at a time.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];

const MAX_SWATCHES = 6;
const SWATCH = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|transparent)$/i;

let current = null;

const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

// buttons: [{ label, onClick }] sit left of the submit and Cancel buttons; a click runs onClick and leaves the form open.
// onSubmit(values) may throw or reject to show the message in the prompt; otherwise the prompt closes.
// A "page" field is a text field that lists matching pages as you type: searchPages(query) returns titles (or a promise of them).
// Arrow keys move through the list, Enter picks the highlighted row, and any typed title is still a valid answer.
// rememberKey (VIEWB-35) adds a "Remember my choice" checkbox under the fields; onSubmit then gets a second argument
// { remember } saying whether it was ticked. The form itself stores nothing.
// A form opens above the tools dock (100002) and below toasts (100010), whatever layer asked for it.
export const FORM_MIN_Z_INDEX = 100003;

export function openFormPrompt({ doc, zIndex = 1000, title = "Options", fields = [], buttons = [], submitLabel = "Apply", onSubmit = () => {}, onClose = () => {}, searchPages = null, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id), rememberKey = null, rememberLabel = "Remember my choice" } = {}) {
  if (current) current.close();
  const handle = { done: false, listeners: [], busy: false };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); handle.listeners.push([node, type, fn]); };

  const root = mk("div", "plexus-portal plexus-form-prompt");
  root.style.zIndex = String(Math.max(Number(zIndex) || 0, FORM_MIN_Z_INDEX));
  root.setAttribute?.("role", "dialog");
  const error = mk("div", "plexus-form-error", "");
  const controls = [];
  const radios = [];
  const swatchHolders = new Map();
  const swatchRow = (f, value) => {
    const list = f.swatches?.[value];
    if (!Array.isArray(list)) return null;
    const colours = list.filter((c) => typeof c === "string" && SWATCH.test(c)).slice(0, MAX_SWATCHES);
    if (!colours.length) return null;
    const wrap = mk("span", "plexus-form-swatches");
    for (const c of colours) {
      const chip = mk("span", "plexus-form-swatch");
      chip.style.backgroundColor = c;
      wrap.append(chip);
    }
    return wrap;
  };

  const PAGE_DEBOUNCE_MS = 120;
  const PAGE_ROWS = 8;
  // Suggestion list under a page field. Returns { list, handleKey } and wires typing and clicks.
  const pageSuggest = (input) => {
    const list = mk("div", "plexus-form-suggest");
    let titles = [];
    let active = -1;
    let seq = 0;
    let timer = null;
    const shown = () => titles.length > 0;
    const paint = () => {
      list.replaceChildren?.();
      if (!list.replaceChildren) list.children = [];
      titles.forEach((t, k) => {
        const row = mk("div", `plexus-form-suggest-row${k === active ? " is-active" : ""}`, t);
        row.addEventListener("mousedown", (e) => { e.preventDefault?.(); e.stopPropagation?.(); choose(k); });
        list.append(row);
      });
    };
    const clear = () => { titles = []; active = -1; seq++; paint(); };
    const choose = (k) => {
      if (!titles[k]) return;
      input.value = titles[k];
      clear();
    };
    const refresh = () => {
      if (timer != null) { clearTimer(timer); timer = null; }
      const q = String(input.value ?? "").trim();
      const mine = ++seq;
      if (!q || typeof searchPages !== "function") { titles = []; active = -1; paint(); return; }
      timer = setTimer(async () => {
        timer = null;
        try {
          const found = await searchPages(q);
          if (mine !== seq || handle.done) return;
          titles = (Array.isArray(found) ? found : []).map(String).filter(Boolean).slice(0, PAGE_ROWS);
          active = -1;
          paint();
        } catch (e) {
          console.warn("[plexus] form page search failed", e);
          if (mine === seq) clear();
        }
      }, PAGE_DEBOUNCE_MS);
    };
    on(input, "input", refresh);
    // True when the key was used by the list.
    const handleKey = (e) => {
      if (!shown()) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault?.();
        active = e.key === "ArrowDown" ? Math.min(active + 1, titles.length - 1) : Math.max(active - 1, -1);
        paint();
        return true;
      }
      if (e.key === "Enter" && active >= 0) { e.preventDefault?.(); choose(active); return true; }
      if (e.key === "Escape") { e.preventDefault?.(); clear(); return true; }
      return false;
    };
    return { list, handleKey, stop: () => { if (timer != null) clearTimer(timer); timer = null; seq++; } };
  };

  const build = (f) => {
    const type = f.type ?? "text";
    const row = mk("div", "plexus-form-row");
    const label = mk("label", "plexus-form-label", f.label ?? f.key);
    let input;
    let suggest = null;
    if (type === "textarea") {
      input = mk("textarea", "plexus-form-input");
      input.value = String(f.value ?? "");
    } else if (type === "radio") {
      input = mk("div", "plexus-form-radios");
      const name = `plexus-radio-${f.key}`;
      const chosen = String(f.value ?? f.options?.[0]?.value ?? "");
      for (const o of f.options ?? []) {
        const item = mk("label", "plexus-form-radio");
        const dot = mk("input", "plexus-form-input");
        dot.type = "radio";
        dot.name = name;
        dot.value = String(o.value);
        dot.checked = String(o.value) === chosen;
        item.append(dot, mk("span", "", o.label ?? o.value));
        const chips = swatchRow(f, o.value);
        if (chips) item.append(chips);
        input.append(item);
        radios.push({ key: f.key, dot });
      }
    } else if (type === "select") {
      input = mk("select", "plexus-form-input");
      for (const o of f.options ?? []) {
        const opt = mk("option", "", o.label ?? o.value);
        opt.value = String(o.value);
        input.append(opt);
      }
      input.value = String(f.value ?? f.options?.[0]?.value ?? "");
      if (f.swatches) {
        const holder = mk("span", "plexus-form-swatch-holder");
        let shown = null;
        const show = () => {
          shown?.remove?.();
          shown = swatchRow(f, input.value);
          if (shown) holder.append(shown);
        };
        show();
        on(input, "change", show);
        swatchHolders.set(f.key, holder);
      }
    } else {
      input = mk("input", "plexus-form-input");
      if (type === "page" && typeof searchPages === "function") {
        suggest = pageSuggest(input);
        input.setAttribute?.("autocomplete", "off");
      }
      input.type = type === "number" || type === "checkbox" || type === "color" || type === "date" ? type : "text";
      if (type === "checkbox") input.checked = !!f.value;
      else input.value = f.value == null ? (type === "color" ? "#000000" : "") : String(f.value);
      if (type === "number") {
        if (f.min != null) input.min = String(f.min);
        if (f.max != null) input.max = String(f.max);
        if (f.step != null) input.step = String(f.step);
      }
    }
    if (f.placeholder) input.placeholder = String(f.placeholder);
    if (type === "checkbox") {
      row.append(input, label);
    } else {
      row.append(label, input);
    }
    if (suggest) row.append(suggest.list);
    if (swatchHolders.has(f.key)) row.append(swatchHolders.get(f.key));
    if (f.hint) row.append(mk("div", "plexus-form-hint", f.hint));
    controls.push({ f, type, input, suggest });
    return row;
  };

  const readValues = () => {
    const values = {};
    for (const { f, type, input } of controls) {
      if (type === "checkbox") { values[f.key] = !!input.checked; continue; }
      if (type === "radio") { values[f.key] = String(radios.find((r) => r.key === f.key && r.dot.checked)?.dot.value ?? ""); continue; }
      if (type === "number") {
        const raw = String(input.value ?? "").trim();
        const n = raw === "" ? NaN : Number(raw);
        if (!Number.isFinite(n)) throw new Error(`${f.label ?? f.key} needs a number`);
        let v = n;
        if (f.min != null && v < f.min) v = Number(f.min);
        if (f.max != null && v > f.max) v = Number(f.max);
        values[f.key] = v;
        continue;
      }
      values[f.key] = String(input.value ?? "");
    }
    return values;
  };

  const save = mk("button", "plexus-toolbar-button", submitLabel);
  save.type = "button";
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  const actions = mk("div", "plexus-form-actions");
  const extras = (Array.isArray(buttons) ? buttons : [])
    .filter((b) => b && typeof b.label === "string" && b.label && typeof b.onClick === "function")
    .map((b) => {
      const node = mk("button", "plexus-toolbar-button plexus-form-extra", b.label);
      node.type = "button";
      return { node, onClick: b.onClick };
    });
  actions.append(...extras.map((x) => x.node), save, cancel);
  root.append(mk("div", "plexus-form-title", title));
  for (const f of fields) root.append(build(f));
  let rememberBox = null;
  if (typeof rememberKey === "string" && rememberKey) {
    const row = mk("div", "plexus-form-row plexus-form-remember");
    rememberBox = mk("input", "plexus-form-input plexus-form-remember-box");
    rememberBox.type = "checkbox";
    rememberBox.checked = false;
    row.append(rememberBox, mk("label", "plexus-form-label", rememberLabel));
    root.append(row);
  }
  root.append(error, actions);

  const close = () => {
    if (handle.done) return;
    handle.done = true;
    for (const c of controls) c.suggest?.stop();
    for (const [node, type, fn] of handle.listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch (e) { console.warn("[plexus] form prompt remove failed", e); }
    if (current === handle) current = null;
    try { onClose(); } catch (e) { console.warn("[plexus] form prompt onClose failed", e); }
  };
  handle.close = close;

  const submit = async () => {
    if (handle.done || handle.busy) return;
    handle.busy = true;
    error.textContent = "";
    try {
      await onSubmit(readValues(), { remember: !!rememberBox?.checked });
      handle.busy = false;
      close();
    } catch (e) {
      handle.busy = false;
      if (!handle.done) error.textContent = String(e?.message || e);
    }
  };

  const keydown = (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    const own = controls.find((c) => c.suggest && c.input === e.target);
    if (own?.suggest.handleKey(e)) return;
    if (e.key === "Enter") {
      const t = tagOf(e.target);
      if (t === "button" || t === "textarea") return;
      e.preventDefault?.();
      submit();
    } else if (e.key === "Escape") { e.preventDefault?.(); close(); }
  };
  for (const node of [root, ...controls.map((c) => c.input), ...(rememberBox ? [rememberBox] : [])]) {
    on(node, "keydown", keydown);
    for (const type of ISOLATED) on(node, type, (e) => e.stopPropagation?.());
  }
  on(save, "click", (e) => { e.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e.stopPropagation?.(); close(); });
  for (const { node, onClick } of extras) {
    on(node, "click", async (e) => {
      e.stopPropagation?.();
      try { await onClick(); } catch (err) { if (!handle.done) error.textContent = String(err?.message || err); }
    });
  }

  try {
    doc.body.append(root);
    const first = controls[0]?.input;
    first?.focus?.();
    first?.select?.();
  } catch (e) {
    console.warn("[plexus] form prompt failed", e);
    close();
    return null;
  }
  current = handle;
  return { el: root, close, isOpen: () => !handle.done };
}
