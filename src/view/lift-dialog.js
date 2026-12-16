// The lift dialog: the photo with the lifted marks drawn over it, three toggles, one Strength slider, the matched sheet,
// a sheet picker and corner handles when the sheet was not recognised, and the notes the core read (editable). Nothing is
// written from here: the pack writes only on Apply. Keys never reach Roam or Excalidraw; Enter applies, Escape cancels.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
let currentDialog = null;
// The change reasons that lift the photo again; a notes or toggles change only re-plans what is already lifted.
const RERUN = new Set(["strength", "sheet", "corners", "pending"]);
const COLOUR = /^#[0-9a-f]{6}$/i;
const colourOf = (c, fallback = "#1e1e1e") => (typeof c === "string" && COLOUR.test(c) ? c : fallback);
const n1 = (v) => Math.round(Number(v) * 10) / 10;
const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

// The SVG laid over the photo, in photo pixels: lifted strokes, highlighter bands and, when asked, the four corner handles.
export function overlayMarkup(overlay, size, corners = null) {
  const w = Math.max(1, Math.round(size?.width ?? 1));
  const h = Math.max(1, Math.round(size?.height ?? 1));
  const parts = [`<svg class="plexus-lift-svg" viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">`];
  for (const b of overlay?.bands ?? []) {
    parts.push(`<polygon class="plexus-lift-band" fill="${colourOf(b.color, "#ffd400")}" fill-opacity="0.4" points="${b.points.map((p) => `${n1(p[0])},${n1(p[1])}`).join(" ")}"/>`);
  }
  for (const s of overlay?.strokes ?? []) {
    parts.push(`<polyline class="plexus-lift-stroke" fill="none" stroke="${colourOf(s.color)}" stroke-width="${n1(s.width)}" stroke-linecap="round" stroke-linejoin="round" points="${s.points.map((p) => `${n1(p[0])},${n1(p[1])}`).join(" ")}"/>`);
  }
  if (Array.isArray(corners) && corners.length === 4) {
    parts.push(`<polygon class="plexus-lift-quad" fill="none" stroke="#2f6fde" stroke-width="${Math.max(2, Math.round(w / 400))}" points="${corners.map((p) => `${n1(p.x)},${n1(p.y)}`).join(" ")}"/>`);
    corners.forEach((p, i) => parts.push(`<circle class="plexus-lift-corner" data-corner="${i}" cx="${n1(p.x)}" cy="${n1(p.y)}" r="${Math.max(8, Math.round(w / 90))}" fill="#2f6fde" fill-opacity="0.55" stroke="#fff" stroke-width="2"/>`));
  }
  parts.push("</svg>");
  return parts.join("");
}

// photo: { url, width, height }. view (setView): { busy, message, label, warning, overlay, pick: { options, value } | null,
// corners, notes: [{ text, id, links: [{ mark, words, label, on }] }], linkHints: [[text]] (per note, per link: what Apply does
// with that link), canApply, open, hasOther }. checkLabel(label) -> "" or the reason a link label is refused; a refused label shows
// under its field and keeps Apply off. values().links: { [note id]: [{ mark, on, label }] }. onCancel() runs on every close the owner did not ask for: Cancel, Escape, a
// newer dialog replacing this one, handle.close(). onChange(values, reason) after a Strength, sheet, corner or note edit
// (debounced `delay` ms) and at once after a toggle; onApply(values), onCancel(), onOpen(uid) may throw to show a message.
export function openLiftDialog({
  doc, title = "Lift a photo", photo = null, onChange = () => {}, onApply = () => {}, onCancel = () => {}, onOpen = () => {},
  zIndex = 100003, delay = 250, strength = 50, toggles = { pen: true, highlighter: true, other: true }, checkLabel = () => "",
} = {}) {
  if (currentDialog) currentDialog.close();
  const view = doc.defaultView;
  const state = { done: false, busy: false, strength, toggles: { ...toggles }, sheet: "", corners: null, notes: [], links: [], hints: [], bad: 0, photo, model: {}, timer: null, reason: null };
  const listeners = [];
  const returnTo = doc.activeElement ?? null;
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };

  const root = mk("div", "plexus-portal plexus-lift-dialog");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", title);
  const stage = mk("div", "plexus-lift-stage");
  const img = mk("img", "plexus-lift-photo");
  if (photo?.url) img.src = photo.url;
  img.alt = "";
  img.draggable = false;
  const svgHolder = mk("div", "plexus-lift-overlay");
  const busyBadge = mk("div", "plexus-lift-busy", "Lifting…");
  busyBadge.hidden = true;
  stage.append(img, svgHolder, busyBadge);

  const label = mk("div", "plexus-lift-label", "");
  const message = mk("div", "plexus-lift-message", "");
  message.setAttribute?.("aria-live", "polite");
  const warning = mk("div", "plexus-lift-warning", "");

  const pickRow = mk("div", "plexus-form-row plexus-lift-pick");
  const pickLabel = mk("label", "plexus-form-label", "Sheet");
  const pickSelect = mk("select", "plexus-form-input");
  pickRow.append(pickLabel, pickSelect);
  pickRow.hidden = true;

  const togglesRow = mk("div", "plexus-lift-toggles");
  const toggleInputs = {};
  for (const [key, text] of [["pen", "Pen"], ["highlighter", "Highlighter"], ["other", "Other"]]) {
    const row = mk("label", "plexus-lift-toggle");
    const input = mk("input", "plexus-form-input");
    input.type = "checkbox";
    input.checked = state.toggles[key] !== false;
    row.append(input, mk("span", "", text));
    togglesRow.append(row);
    toggleInputs[key] = { input, row };
  }
  const strengthRow = mk("div", "plexus-form-row plexus-lift-strength");
  const strengthLabel = mk("label", "plexus-form-label", "Strength");
  const strengthInput = mk("input", "plexus-form-input");
  strengthInput.type = "range";
  strengthInput.min = "0";
  strengthInput.max = "100";
  strengthInput.step = "5";
  strengthInput.value = String(strength);
  strengthRow.append(strengthLabel, strengthInput);

  const notesBox = mk("div", "plexus-lift-notes");
  const error = mk("div", "plexus-form-error", "");
  const apply = mk("button", "plexus-toolbar-button", "Apply");
  apply.type = "button";
  apply.disabled = true;
  const openBtn = mk("button", "plexus-toolbar-button", "Open");
  openBtn.type = "button";
  openBtn.hidden = true;
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  const actions = mk("div", "plexus-form-actions");
  actions.append(apply, openBtn, cancel);
  root.append(mk("div", "plexus-form-title", title), stage, label, message, warning, pickRow, togglesRow, strengthRow, notesBox, error, actions);

  const values = () => ({
    toggles: { pen: !!toggleInputs.pen.input.checked, highlighter: !!toggleInputs.highlighter.input.checked, other: !!toggleInputs.other.input.checked },
    strength: Number(strengthInput.value),
    sheet: state.sheet,
    corners: state.corners ? state.corners.map((p) => ({ ...p })) : null,
    notes: [...state.notes],
    links: Object.fromEntries(state.links.filter((n) => n.id).map((n) => [n.id, n.rows.map((r) => ({ mark: r.mark, on: !!r.tick.checked, label: String(r.input.value ?? "") }))])),
  });
  // Re-checks every kept link's label; a refused one shows why under its field and keeps Apply off.
  const checkLinks = () => {
    let bad = 0;
    for (const n of state.links) {
      for (const r of n.rows) {
        const why = r.tick.checked ? String(checkLabel(String(r.input.value ?? "")) ?? "") : "";
        r.bad.textContent = why;
        r.bad.hidden = !why;
        r.input.disabled = !r.tick.checked;
        if (why) bad += 1;
      }
    }
    state.bad = bad;
  };
  const paint = () => {
    svgHolder.innerHTML = overlayMarkup(state.model.overlay, state.photo ?? state.model.size, state.model.corners ? state.corners : null);
  };
  const emit = (reason, now = false) => {
    const lifting = !!state.timer && RERUN.has(state.reason);
    clearTimeout(state.timer);
    state.timer = null;
    state.reason = lifting && !RERUN.has(reason) ? state.reason : reason;
    const fire = () => {
      state.timer = null;
      const why = state.reason;
      state.reason = null;
      if (!state.done) { try { onChange(values(), why); } catch (e) { console.warn("[plexus] lift dialog onChange failed", e); } }
    };
    if (now || !(delay > 0)) fire();
    else state.timer = (view?.setTimeout ?? setTimeout)(fire, delay);
  };

  const syncApply = () => { apply.disabled = !state.model.canApply || state.model.busy === true || state.bad > 0; };
  const setView = (model = {}) => {
    if (state.done) return;
    state.model = { ...state.model, ...model };
    const m = state.model;
    busyBadge.hidden = !m.busy;
    label.textContent = m.label ?? "";
    message.textContent = m.busy ? "Lifting…" : (m.message ?? "");
    warning.textContent = m.warning ?? "";
    if (model.corners !== undefined) state.corners = model.corners ? model.corners.map((p) => ({ x: p.x, y: p.y })) : null;
    if (model.notes !== undefined) {
      state.notes = (model.notes ?? []).map((n) => String(n?.text ?? ""));
      state.links = [];
      notesBox.replaceChildren?.();
      if (!notesBox.replaceChildren) notesBox.children = [];
      state.notes.forEach((text, i) => {
        const row = mk("div", "plexus-form-row plexus-lift-note");
        const input = mk("input", "plexus-form-input");
        input.type = "text";
        input.value = text;
        input.setAttribute?.("data-note", String(i));
        input.setAttribute?.("aria-label", `Note ${i + 1}`);
        on(input, "keydown", keydown);
        for (const type of ISOLATED) on(input, type, (e) => { e.stopPropagation?.(); if (type === "input") { state.notes[i] = String(input.value ?? ""); emit("notes"); } });
        row.append(mk("label", "plexus-form-label", `Note ${i + 1}`), input);
        notesBox.append(row);
        // The note's links: a keep tick, what it points at, the label, and what Apply writes for it.
        const spec = model.notes[i] ?? {};
        const rows = [];
        for (const [j, link] of (Array.isArray(spec.links) ? spec.links : []).entries()) {
          const line = mk("div", "plexus-lift-link");
          line.setAttribute?.("data-link", `${i}:${j}`);
          const tick = mk("input", "plexus-form-input plexus-lift-link-on");
          tick.type = "checkbox";
          tick.checked = link.on !== false;
          tick.setAttribute?.("aria-label", `Keep link ${j + 1} of note ${i + 1}`);
          const label = mk("input", "plexus-form-input plexus-lift-link-label");
          label.type = "text";
          label.value = String(link.label ?? "about");
          label.setAttribute?.("aria-label", `Label of link ${j + 1} of note ${i + 1}`);
          const hint = mk("div", "plexus-lift-link-hint", state.hints[i]?.[j] ?? "");
          const bad = mk("div", "plexus-form-error plexus-lift-link-bad", "");
          bad.hidden = true;
          on(label, "keydown", keydown);
          on(tick, "keydown", keydown);
          for (const type of ISOLATED) {
            on(label, type, (e) => { e.stopPropagation?.(); if (type === "input") { checkLinks(); syncApply(); emit("links"); } });
            on(tick, type, (e) => e.stopPropagation?.());
          }
          on(tick, "change", (e) => { e.stopPropagation?.(); checkLinks(); syncApply(); emit("links", true); });
          line.append(tick, mk("span", "plexus-lift-link-words", `→ ${link.words ?? "Highlight"}`), label, hint, bad);
          notesBox.append(line);
          rows.push({ mark: String(link.mark ?? ""), tick, input: label, hint, bad });
        }
        state.links[i] = { id: typeof spec.id === "string" ? spec.id : "", rows };
      });
      state.links.length = state.notes.length;
      checkLinks();
    }
    if (model.linkHints !== undefined) {
      state.hints = Array.isArray(model.linkHints) ? model.linkHints : [];
      state.links.forEach((n, i) => n?.rows.forEach((r, j) => { r.hint.textContent = String(state.hints[i]?.[j] ?? ""); }));
    }
    if (model.pick !== undefined) {
      const pick = model.pick;
      pickRow.hidden = !pick;
      pickRow.style.display = pick ? "" : "none";
      pickSelect.replaceChildren?.();
      if (!pickSelect.replaceChildren) pickSelect.children = [];
      for (const o of pick?.options ?? []) {
        const opt = mk("option", "", o.label);
        opt.value = String(o.value);
        pickSelect.append(opt);
      }
      state.sheet = String(pick?.value ?? pick?.options?.[0]?.value ?? "");
      pickSelect.value = state.sheet;
    }
    if (model.hasOther !== undefined) toggleInputs.other.row.style.display = model.hasOther ? "" : "none";
    openBtn.hidden = !m.open;
    syncApply();
    paint();
  };

  // Every close reports to the owner (onCancel), unless the owner itself asked for it by applying or opening a drawing.
  const close = ({ quiet = false } = {}) => {
    if (state.done) return;
    state.done = true;
    clearTimeout(state.timer);
    for (const [node, type, fn] of listeners.splice(0)) node.removeEventListener?.(type, fn);
    try { root.remove?.(); } catch (e) { console.warn("[plexus] lift dialog remove failed", e); }
    if (currentDialog === handle) currentDialog = null;
    try { if (returnTo?.isConnected !== false) returnTo?.focus?.(); } catch { /* the canvas went away */ }
    if (!quiet) { try { onCancel(); } catch (e) { console.warn("[plexus] lift dialog onCancel failed", e); } }
  };
  const handle = { close: () => close(), isOpen: () => !state.done, el: root, setView, values, moveCorner: null };

  const cancelNow = () => close();
  const submit = async () => {
    if (state.done || state.busy || apply.disabled) return;
    if (state.timer) {
      // The change that was waiting goes out with its own reason: a note edit only re-plans and Apply goes on, a Strength, sheet or
      // corner change lifts again first.
      const why = state.reason ?? "pending";
      emit(why, true);
      if (RERUN.has(why)) { error.textContent = "Lifting again, then Apply"; return; }
      if (state.done || apply.disabled) return;
    }
    state.busy = true;
    error.textContent = "";
    try {
      await onApply(values());
      state.busy = false;
      close({ quiet: true });
    } catch (e) {
      state.busy = false;
      if (!state.done) error.textContent = String(e?.message || e);
    }
  };
  function keydown(e) {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      if (tagOf(e.target) === "button") return;
      e.preventDefault?.();
      submit();
    } else if (e.key === "Escape") { e.preventDefault?.(); cancelNow(); }
  }

  // Corner handles: dragging one moves it in photo pixels; the lift runs again when it is let go.
  handle.moveCorner = (i, x, y, { commit = false } = {}) => {
    if (state.done || !state.corners || !state.corners[i]) return;
    state.corners[i] = { x, y };
    paint();
    if (commit) emit("corners", true);
  };
  let drag = -1;
  const photoPoint = (e) => {
    const box = svgHolder.getBoundingClientRect?.();
    const size = state.photo ?? state.model.size;
    if (!box || !(box.width > 0) || !(box.height > 0) || !size) return null;
    const k = Math.min(box.width / size.width, box.height / size.height);
    const offX = (box.width - size.width * k) / 2;
    const offY = (box.height - size.height * k) / 2;
    return { x: (e.clientX - box.left - offX) / k, y: (e.clientY - box.top - offY) / k };
  };
  on(svgHolder, "pointerdown", (e) => {
    e.stopPropagation?.();
    const target = e.target?.closest?.("[data-corner]") ?? e.target;
    const i = Number(target?.getAttribute?.("data-corner"));
    if (!Number.isInteger(i) || !state.corners) return;
    drag = i;
    e.preventDefault?.();
    try { svgHolder.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
  });
  on(svgHolder, "pointermove", (e) => {
    if (drag < 0) return;
    e.stopPropagation?.();
    const p = photoPoint(e);
    if (p) handle.moveCorner(drag, p.x, p.y);
  });
  const release = (e) => {
    if (drag < 0) return;
    e.stopPropagation?.();
    const p = photoPoint(e);
    const i = drag;
    drag = -1;
    if (p) handle.moveCorner(i, p.x, p.y, { commit: true });
    else emit("corners", true);
  };
  on(svgHolder, "pointerup", release);
  on(svgHolder, "pointercancel", release);

  for (const node of [root, strengthInput, pickSelect, ...Object.values(toggleInputs).map((t) => t.input)]) {
    on(node, "keydown", keydown);
    for (const type of ISOLATED) on(node, type, (e) => e.stopPropagation?.());
  }
  for (const [key, { input }] of Object.entries(toggleInputs)) {
    on(input, "change", (e) => { e.stopPropagation?.(); state.toggles[key] = !!input.checked; emit("toggles", true); });
  }
  on(strengthInput, "input", (e) => { e.stopPropagation?.(); state.strength = Number(strengthInput.value); emit("strength"); });
  on(strengthInput, "change", (e) => { e.stopPropagation?.(); state.strength = Number(strengthInput.value); emit("strength"); });
  on(pickSelect, "change", (e) => { e.stopPropagation?.(); state.sheet = String(pickSelect.value ?? ""); emit("sheet", true); });
  on(apply, "click", (e) => { e.stopPropagation?.(); submit(); });
  on(cancel, "click", (e) => { e.stopPropagation?.(); cancelNow(); });
  on(openBtn, "click", (e) => { e.stopPropagation?.(); try { onOpen(state.model.open); } catch (err) { console.warn("[plexus] lift open failed", err); } close({ quiet: true }); });

  try {
    doc.body.append(root);
    paint();
    apply.focus?.();
  } catch (e) {
    console.warn("[plexus] lift dialog failed", e);
    close({ quiet: true });
    return null;
  }
  currentDialog = handle;
  return handle;
}
