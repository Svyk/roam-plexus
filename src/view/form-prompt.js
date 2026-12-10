// Small modal form for command packs. Same keyboard isolation as the name prompt: typing never reaches Roam or
// Excalidraw. Enter submits (not from a button or a textarea), Escape and Cancel close, one prompt is open at a time.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];

const MAX_SWATCHES = 6;
const SWATCH = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|transparent)$/i;

let current = null;

const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

// buttons: [{ label, onClick }] sit left of the submit and Cancel buttons; a click runs onClick and leaves the form open.
// onSubmit(values) may throw or reject to show the message in the prompt; otherwise the prompt closes.
export function openFormPrompt({ doc, zIndex = 1000, title = "Options", fields = [], buttons = [], submitLabel = "Apply", onSubmit = () => {}, onClose = () => {} } = {}) {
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
  root.style.zIndex = String(zIndex);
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

  const build = (f) => {
    const type = f.type ?? "text";
    const row = mk("div", "plexus-form-row");
    const label = mk("label", "plexus-form-label", f.label ?? f.key);
    let input;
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
      input.type = type === "number" || type === "checkbox" || type === "color" ? type : "text";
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
    if (swatchHolders.has(f.key)) row.append(swatchHolders.get(f.key));
    if (f.hint) row.append(mk("div", "plexus-form-hint", f.hint));
    controls.push({ f, type, input });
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
  root.append(error, actions);

  const close = () => {
    if (handle.done) return;
    handle.done = true;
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
      await onSubmit(readValues());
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
    if (e.key === "Enter") {
      const t = tagOf(e.target);
      if (t === "button" || t === "textarea") return;
      e.preventDefault?.();
      submit();
    } else if (e.key === "Escape") { e.preventDefault?.(); close(); }
  };
  for (const node of [root, ...controls.map((c) => c.input)]) {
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
