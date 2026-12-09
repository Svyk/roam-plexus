const num = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

import { readChoice } from "../model/export-tools.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];

export function createExportDialog({ doc } = {}) {
  let node = null;
  let teardown = null;
  let returnTo = null;
  const close = () => {
    const cur = node;
    node = null;
    if (!cur) return;
    try { teardown?.(); } catch { /* listeners already gone */ }
    teardown = null;
    try { if (cur.open) cur.close?.(); } catch { /* already closed */ }
    cur.remove?.();
    const back = returnTo;
    returnTo = null;
    try { back?.focus?.(); } catch { /* the canvas may be gone */ }
  };

  // The full form: every field of `fields` (see exportFields) and one button per output. onSubmit gets the clean
  // choice from readChoice, with `output` set by the button. Keys never reach Roam or Excalidraw; Escape closes.
  function openExtended({ fields, hasSelection, onSubmit }) {
    const mk = (tag, className, text) => {
      const n = doc.createElement(tag);
      if (className) n.className = className;
      if (text != null) n.textContent = String(text);
      return n;
    };
    returnTo = doc.activeElement ?? null;
    const dialog = mk("dialog", "plexus-portal plexus-export plexus-export-extended");
    dialog.setAttribute?.("aria-label", "Export drawing");
    const listeners = [];
    const on = (target, type, fn) => { target.addEventListener?.(type, fn); listeners.push([target, type, fn]); };
    const controls = [];
    dialog.append?.(mk("div", "plexus-form-title", "Export drawing"));
    for (const f of fields) {
      if (f.key === "output") continue;
      const row = mk("div", "plexus-form-row");
      const label = mk("label", "plexus-form-label", f.label);
      let input;
      if (f.type === "select") {
        input = mk("select", "plexus-form-input");
        for (const o of f.options ?? []) {
          const option = mk("option", "", o.label);
          option.value = String(o.value);
          input.append?.(option);
        }
        input.value = String(f.value);
      } else if (f.type === "checkbox") {
        input = mk("input", "plexus-form-input");
        input.type = "checkbox";
        input.checked = !!f.value;
      } else {
        input = mk("input", "plexus-form-input");
        input.type = "number";
        if (f.min != null) input.min = String(f.min);
        if (f.max != null) input.max = String(f.max);
        if (f.step != null) input.step = String(f.step);
        input.value = String(f.value ?? "");
      }
      if (f.type === "checkbox") row.append?.(input, label);
      else row.append?.(label, input);
      dialog.append?.(row);
      controls.push({ f, input });
    }
    const error = mk("div", "plexus-form-error", "");
    dialog.append?.(error);
    const submit = (output) => {
      const values = {};
      for (const { f, input } of controls) values[f.key] = f.type === "checkbox" ? !!input.checked : String(input.value ?? "");
      values.output = output;
      const got = readChoice(values, { hasSelection });
      if (got.error) { error.textContent = got.error; return; }
      close();
      try { onSubmit?.(got.choice); } catch (e) { console.warn("[plexus] export choice failed", e); }
    };
    const button = (label, className, output) => {
      const b = mk("button", `plexus-toolbar-button ${className}`, label);
      b.type = "button";
      on(b, "click", (e) => { e?.stopPropagation?.(); submit(output); });
      return b;
    };
    const actions = mk("div", "plexus-form-actions");
    const cancel = mk("button", "plexus-toolbar-button plexus-export-cancel", "Cancel");
    cancel.type = "button";
    on(cancel, "click", (e) => { e?.stopPropagation?.(); close(); });
    actions.append?.(
      cancel,
      button("Copy", "plexus-export-copy", "copy"),
      button("Insert", "plexus-export-insert", "insert"),
      button("Download", "plexus-export-download", "download"),
    );
    dialog.append?.(actions);
    const keydown = (e) => {
      e.stopPropagation?.();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault?.(); close(); return; }
      if (e.key === "Enter") {
        const tag = String(e.target?.tagName ?? e.target?.tag ?? "").toLowerCase();
        if (tag === "button") return;
        e.preventDefault?.();
        submit("download");
      }
    };
    for (const target of [dialog, ...controls.map((c) => c.input)]) {
      on(target, "keydown", keydown);
      for (const type of ISOLATED) on(target, type, (e) => e.stopPropagation?.());
    }
    on(dialog, "cancel", (e) => { e?.preventDefault?.(); close(); });
    teardown = () => { for (const [target, type, fn] of listeners.splice(0)) target.removeEventListener?.(type, fn); };
    doc.body?.append?.(dialog);
    node = dialog;
    try { dialog.showModal?.(); } catch { /* a non-modal open still works */ }
    try { controls[0]?.input?.focus?.(); } catch { /* focus is best effort */ }
    return dialog;
  }

  return {
    isOpen: () => !!node,
    close,
    // `fields` switches to the full form (src/model/export-tools.js exportFields); without it the small
    // Copy / Download / Insert dialog opens.
    open({ hasSelection = false, onSubmit, fields, initial } = {}) {
      close();
      if (Array.isArray(fields)) return openExtended({ fields, hasSelection, onSubmit });
      const dialog = doc.createElement("dialog");
      dialog.className = "plexus-portal plexus-export";
      dialog.setAttribute?.("aria-label", "Export drawing");
      const scope = doc.createElement("select");
      scope.className = "plexus-export-scope";
      const all = doc.createElement("option");
      all.value = "all";
      all.textContent = "Whole drawing";
      const sel = doc.createElement("option");
      sel.value = "selection";
      sel.textContent = "Selection";
      sel.disabled = !hasSelection;
      scope.append?.(all, sel);
      scope.value = "all";
      const scale = doc.createElement("input");
      scale.className = "plexus-export-scale";
      scale.value = String(initial?.scale ?? 2);
      const padding = doc.createElement("input");
      padding.className = "plexus-export-padding";
      padding.value = String(initial?.padding ?? 10);
      const theme = doc.createElement("select");
      theme.className = "plexus-export-theme";
      const light = doc.createElement("option");
      light.value = "light";
      light.textContent = "Light";
      const dark = doc.createElement("option");
      dark.value = "dark";
      dark.textContent = "Dark";
      theme.append?.(light, dark);
      theme.value = initial?.theme === "dark" ? "dark" : "light";
      const read = (output) => ({
        scope: scope.value === "selection" && hasSelection ? "selection" : "all",
        scale: num(scale.value, 2, 1, 4),
        padding: num(padding.value, 10, 0, 80),
        theme: theme.value === "dark" ? "dark" : "light",
        output,
      });
      const button = (label, className, output) => {
        const b = doc.createElement("button");
        b.type = "button";
        b.className = className;
        b.textContent = label;
        b.addEventListener?.("click", () => {
          const choice = read(output);
          close();
          try { onSubmit?.(choice); } catch (error) { console.warn("[plexus] export choice failed", error); }
        });
        return b;
      };
      dialog.append?.(
        scope, scale, padding, theme,
        button("Copy", "plexus-export-copy", "clipboard"),
        button("Download", "plexus-export-download", "download"),
        button("Insert", "plexus-export-insert", "insert"),
      );
      dialog.addEventListener?.("cancel", (e) => { e?.preventDefault?.(); close(); });
      doc.body?.append?.(dialog);
      node = dialog;
      try { dialog.showModal?.(); } catch { /* a non-modal open still works */ }
      return dialog;
    },
  };
}
