const num = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

import { displayScale, exportOutputSize, normalizeBoxRect, readChoice } from "../model/export-tools.js";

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

  // The full form: every field of `fields` (see exportFields), live output pixel size + display scale, "Match screen"
  // scale button, area/frame/box support, and one button per output. Keys never reach Roam or Excalidraw; Escape closes.
  function openExtended({ fields, hasSelection, frames = [], box = null, dpr, sceneSizeFor, onDrawBox, onSubmit }) {
    const mk = (tag, className, text) => {
      const n = doc.createElement(tag);
      if (className) n.className = className;
      if (text != null) n.textContent = String(text);
      return n;
    };
    returnTo = doc.activeElement ?? null;
    const deviceScale = displayScale(dpr ?? doc?.defaultView?.devicePixelRatio ?? 1);
    const activeBox = normalizeBoxRect(box);
    const dialog = mk("dialog", "plexus-portal plexus-export plexus-export-extended");
    dialog.setAttribute?.("aria-label", "Export drawing");
    const listeners = [];
    const on = (target, type, fn) => { target.addEventListener?.(type, fn); listeners.push([target, type, fn]); };
    const controls = [];
    const rowByKey = new Map();
    const inputByKey = new Map();
    dialog.append?.(mk("div", "plexus-form-title", "Export drawing"));

    let matchBtn = null;
    let drawBoxBtn = null;
    let boxRow = null;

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
      else if (f.key === "scale") {
        matchBtn = mk("button", "plexus-toolbar-button plexus-export-match-screen", `Match screen (${deviceScale}×)`);
        matchBtn.type = "button";
        row.append?.(label, input, matchBtn);
      } else {
        row.append?.(label, input);
      }
      dialog.append?.(row);
      controls.push({ f, input });
      rowByKey.set(f.key, row);
      inputByKey.set(f.key, input);

      if (f.key === "area" && typeof onDrawBox === "function") {
        boxRow = mk("div", "plexus-form-row plexus-export-box-row");
        drawBoxBtn = mk("button", "plexus-toolbar-button plexus-export-draw-box", activeBox ? "Redraw box…" : "Draw box…");
        drawBoxBtn.type = "button";
        const boxInfo = mk("span", "plexus-export-box-info", activeBox ? `${Math.round(activeBox.width)} × ${Math.round(activeBox.height)} scene units` : "No box chosen yet");
        boxRow.append?.(boxInfo, drawBoxBtn);
        dialog.append?.(boxRow);
      }
    }

    const sizeReadout = mk("div", "plexus-export-size", "");
    dialog.append?.(sizeReadout);
    const error = mk("div", "plexus-form-error", "");
    dialog.append?.(error);

    const readRaw = () => {
      const values = {};
      for (const { f, input } of controls) values[f.key] = f.type === "checkbox" ? !!input.checked : String(input.value ?? "");
      if (activeBox) values.box = activeBox;
      return values;
    };

    const updateMeta = () => {
      const raw = readRaw();
      const area = raw.area ?? raw.scope ?? "all";
      const frameRow = rowByKey.get("frameId");
      if (frameRow) frameRow.hidden = area !== "frame";
      if (boxRow) boxRow.hidden = area !== "box";
      const scaleRow = rowByKey.get("scale");
      if (scaleRow) scaleRow.hidden = raw.format === "svg";

      const sceneSize = typeof sceneSizeFor === "function"
        ? sceneSizeFor({ area, frameId: raw.frameId, box: activeBox })
        : null;
      const out = exportOutputSize({
        sceneSize,
        padding: raw.padding,
        scale: raw.scale,
        format: raw.format,
        dpr: deviceScale,
      });
      if (out) {
        if (raw.format === "svg") {
          sizeReadout.textContent = `Output: ${out.w} × ${out.h} px (SVG) · Display scale: ${deviceScale}×`;
        } else {
          sizeReadout.textContent = `Output: ${out.w} × ${out.h} px (${out.scale}×${out.capped ? ", capped" : ""}) · Display scale: ${deviceScale}×`;
        }
      } else if (area === "box" && !activeBox) {
        sizeReadout.textContent = `Draw a box on the canvas · Display scale: ${deviceScale}×`;
      } else {
        sizeReadout.textContent = `Display scale: ${deviceScale}×`;
      }
    };

    if (matchBtn) {
      on(matchBtn, "click", (e) => {
        e?.stopPropagation?.();
        const scaleInput = inputByKey.get("scale");
        if (scaleInput) scaleInput.value = String(deviceScale);
        updateMeta();
      });
    }

    const triggerDrawBox = (extra = {}) => {
      if (typeof onDrawBox !== "function") return;
      const draft = { ...readRaw(), ...extra, area: "box" };
      close();
      try { onDrawBox(draft); } catch (err) { console.warn("[plexus] export box draw failed", err); }
    };

    if (drawBoxBtn) {
      on(drawBoxBtn, "click", (e) => {
        e?.stopPropagation?.();
        triggerDrawBox();
      });
    }

    const areaInput = inputByKey.get("area");
    if (areaInput) {
      on(areaInput, "change", () => {
        updateMeta();
        if (areaInput.value === "box" && !activeBox && typeof onDrawBox === "function") {
          triggerDrawBox();
        }
      });
    }

    for (const key of ["frameId", "format", "padding", "scale"]) {
      const ctrl = inputByKey.get(key);
      if (!ctrl) continue;
      on(ctrl, "input", updateMeta);
      on(ctrl, "change", updateMeta);
    }

    const submit = (output) => {
      const values = readRaw();
      values.output = output;
      if (values.area === "box" && !activeBox && typeof onDrawBox === "function") {
        triggerDrawBox({ output });
        return;
      }
      const got = readChoice(values, { hasSelection, frames, box: activeBox, dpr: deviceScale });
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
    updateMeta();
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
    open({ hasSelection = false, frames = [], box = null, dpr, sceneSizeFor, onDrawBox, onSubmit, fields, initial } = {}) {
      close();
      if (Array.isArray(fields)) return openExtended({ fields, hasSelection, frames, box, dpr, sceneSizeFor, onDrawBox, onSubmit });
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
