// The Markdown image tab of the side panel: Roam's own block editor for the image's source block, and the style
// controls under it. Every read and write goes through deps, so the tab never touches the scene or the graph itself.
// Roam's editor is mounted with roamAlphaAPI.ui.components.renderBlock (renderPage for a page) and unmounted with
// unmountNode when the source changes or the tab goes away.
import { MD_BORDERS, MD_FONTS, MD_SLIDER_MAX, MD_SLIDER_MIN } from "../model/md-style.js";
import { MD_MAX_WIDTH, MD_MIN_WIDTH } from "../model/md-image.js";

export const MD_TAB_ID = "mdimage";

const BORDER_LABELS = { none: "None", thin: "Thin line", card: "Card" };

// createMdPanelTab(deps) -> tab spec for registerPanelTab. deps:
//   doc, components() -> roamAlphaAPI.ui.components | null,
//   state() -> { uid, page, title, width, look, mathNote } | null (null: no markdown image selected),
//   onStyle(patch, { commit }), onDefault(), onSwap(), onOpenSidebar().
export function createMdPanelTab(deps) {
  let ui = null;
  return {
    id: MD_TAB_ID,
    title: "Markdown image",
    render: (pane) => { ui?.dispose(); ui = build(pane, deps); },
    onShow: () => ui?.sync(),
    refresh: () => ui?.sync(),
    dispose: () => { ui?.dispose(); ui = null; },
    sync: () => ui?.sync(),
    mounted: () => ui?.mounted() ?? null,
  };
}

function build(pane, deps) {
  const doc = deps.doc;
  const offs = [];
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn) => { node.addEventListener(type, fn); offs.push(() => node.removeEventListener(type, fn)); };
  const warn = (what, error) => console.warn(`[plexus] markdown panel ${what} failed`, error);

  try { pane.classList?.add("plexus-mdp"); } catch { /* detached */ }
  const empty = mk("div", "plexus-mdp-empty", "Select one markdown image to edit it here.");
  const body = mk("div", "plexus-mdp-body");

  const head = mk("div", "plexus-mdp-head");
  const source = mk("div", "plexus-mdp-source");
  const sidebarBtn = mk("button", "plexus-mdp-btn plexus-mdp-sidebar", "Open in sidebar");
  sidebarBtn.type = "button";
  sidebarBtn.title = "Open the source in Roam's right sidebar";
  head.append(source, sidebarBtn);

  const editorWrap = mk("div", "plexus-mdp-editor");
  // Keys typed in Roam's editor go on to Roam (undo, "((", Enter, Tab, Cmd+Enter); see passKeys in side-panel.js.
  editorWrap.setAttribute?.("data-plexus-passkeys", "");
  let host = mk("div", "plexus-mdp-block");
  editorWrap.append(host);
  const note = mk("div", "plexus-mdp-note");
  note.setAttribute?.("hidden", "");

  const form = mk("div", "plexus-mdp-form");
  let seq = 0;
  const row = (label, ...controls) => {
    const r = mk("div", "plexus-mdp-row");
    const id = `plexus-mdp-${++seq}`;
    const l = mk("label", "plexus-mdp-label", label);
    l.setAttribute?.("for", id);
    controls[0].id = id;
    const box = mk("div", "plexus-mdp-controls");
    box.append(...controls);
    r.append(l, box);
    form.append(r);
    return r;
  };
  const input = (type, attrs = {}) => {
    const n = mk("input", `plexus-mdp-input plexus-mdp-${type}`);
    n.type = type;
    for (const [k, v] of Object.entries(attrs)) n.setAttribute?.(k, String(v));
    return n;
  };
  const select = (items) => {
    const n = mk("select", "plexus-mdp-input plexus-mdp-select");
    for (const { value, label } of items) {
      const o = mk("option", null, label);
      o.value = value;
      n.append(o);
    }
    return n;
  };
  const resetBtn = (label, title) => {
    const b = mk("button", "plexus-mdp-btn plexus-mdp-reset", label);
    b.type = "button";
    b.title = title;
    return b;
  };

  const widthRange = input("range", { min: MD_SLIDER_MIN, max: MD_SLIDER_MAX, step: 10 });
  widthRange.setAttribute?.("aria-label", "Wrap width");
  const widthNum = input("number", { min: MD_MIN_WIDTH, max: MD_MAX_WIDTH, step: 10 });
  widthNum.setAttribute?.("aria-label", "Wrap width in pixels");
  row("Width", widthRange, widthNum);
  const font = select(MD_FONTS.map((f) => ({ value: f.value, label: f.label })));
  row("Font", font);
  const size = input("number", { min: 10, max: 48, step: 1 });
  row("Font size", size);
  const color = input("color");
  const colorAuto = resetBtn("Auto", "Use the theme's text colour");
  row("Text colour", color, colorAuto);
  const bg = input("color");
  const bgNone = resetBtn("None", "No background");
  row("Background", bg, bgNone);
  const border = select(MD_BORDERS.map((b) => ({ value: b, label: BORDER_LABELS[b] })));
  row("Border", border);
  const padding = input("number", { min: 0, max: 64, step: 4 });
  row("Padding", padding);
  const radius = input("number", { min: 0, max: 32, step: 2 });
  row("Corners", radius);
  const css = mk("textarea", "plexus-mdp-input plexus-mdp-css");
  css.setAttribute?.("rows", "3");
  css.setAttribute?.("spellcheck", "false");
  css.placeholder = "text { letter-spacing: 0.5px }";
  row("CSS", css).classList?.add("plexus-mdp-row--wide");

  const actions = mk("div", "plexus-mdp-actions");
  const defaultBtn = mk("button", "plexus-mdp-btn", "Set as default");
  defaultBtn.type = "button";
  defaultBtn.title = "Use this width and style for new markdown images";
  const swapBtn = mk("button", "plexus-mdp-btn", "Swap to live embed");
  swapBtn.type = "button";
  swapBtn.title = "Show the block as a live embed card in the same place";
  actions.append(defaultBtn, swapBtn);

  body.append(head, editorWrap, note, form, actions);
  pane.append(empty, body);

  // ---- events: input redraws at once without an undo step; change (release, blur, Enter) commits one.
  const send = (patch, commit) => { try { deps.onStyle?.(patch, { commit }); } catch (error) { warn("style", error); } };
  const num = (node) => Number(node.value);
  on(widthRange, "input", () => { widthNum.value = widthRange.value; send({ width: num(widthRange) }, false); });
  on(widthRange, "change", () => send({ width: num(widthRange) }, true));
  on(widthNum, "change", () => send({ width: num(widthNum) }, true));
  on(font, "change", () => send({ look: { font: font.value } }, true));
  on(size, "change", () => send({ look: { size: num(size) } }, true));
  on(color, "input", () => send({ look: { color: color.value } }, false));
  on(color, "change", () => send({ look: { color: color.value } }, true));
  on(colorAuto, "click", () => send({ look: { color: "" } }, true));
  on(bg, "input", () => send({ look: { background: bg.value } }, false));
  on(bg, "change", () => send({ look: { background: bg.value } }, true));
  on(bgNone, "click", () => send({ look: { background: "" } }, true));
  on(border, "change", () => send({ look: { border: border.value } }, true));
  on(padding, "change", () => send({ look: { padding: num(padding) } }, true));
  on(radius, "change", () => send({ look: { radius: num(radius) } }, true));
  on(css, "input", () => send({ look: { css: css.value } }, false));
  on(css, "change", () => send({ look: { css: css.value } }, true));
  const click = (node, fn, what) => on(node, "click", () => { try { fn?.(); } catch (error) { warn(what, error); } });
  click(defaultBtn, deps.onDefault, "default");
  click(swapBtn, deps.onSwap, "swap");
  click(sidebarBtn, deps.onOpenSidebar, "sidebar");

  // ---- Roam's editor
  let mounted = null;
  const components = () => { try { return deps.components?.() ?? null; } catch { return null; } };
  const unmount = () => {
    if (!mounted) return;
    const el = host;
    mounted = null;
    try { components()?.unmountNode?.({ el }); } catch (error) { warn("unmount", error); }
    const fresh = mk("div", "plexus-mdp-block");
    try { el.remove?.(); } catch { /* detached */ }
    host = fresh;
    editorWrap.append(fresh);
  };
  const mount = (uid, page) => {
    if (mounted && mounted.uid === uid) return;
    unmount();
    const c = components();
    const fn = page ? (c?.renderPage ?? c?.renderBlock) : c?.renderBlock;
    if (typeof fn !== "function") { host.textContent = "Roam's block editor is not available here."; mounted = { uid, page, failed: true }; return; }
    mounted = { uid, page };
    try {
      const args = page ? { uid, el: host, "hide-mentions?": true } : { uid, el: host, "zoom-path?": false };
      const out = fn.call(c, args);
      if (out && typeof out.catch === "function") out.catch((error) => warn("editor", error));
    } catch (error) {
      warn("editor", error);
      host.textContent = "Could not show the block editor.";
    }
  };

  const setValue = (node, v) => { const s = String(v); if (node.value !== s && doc.activeElement !== node) node.value = s; };
  const sync = () => {
    let st = null;
    try { st = deps.state?.() ?? null; } catch (error) { warn("state", error); }
    if (!st) {
      empty.removeAttribute?.("hidden");
      body.setAttribute?.("hidden", "");
      unmount();
      return;
    }
    empty.setAttribute?.("hidden", "");
    body.removeAttribute?.("hidden");
    source.textContent = st.page ? `Page: ${st.title}` : "Block";
    source.title = st.page ? st.title : `((${st.uid}))`;
    sidebarBtn.textContent = st.page ? "Open page in sidebar" : "Open block in sidebar";
    mount(st.uid, st.page);
    const look = st.look ?? {};
    setValue(widthRange, Math.min(MD_SLIDER_MAX, Math.max(MD_SLIDER_MIN, st.width)));
    setValue(widthNum, st.width);
    setValue(font, look.font);
    setValue(size, look.size);
    setValue(color, look.color || "#1e1e1e");
    setValue(bg, look.background || "#ffffff");
    setValue(border, look.border);
    setValue(padding, look.padding);
    setValue(radius, look.radius);
    setValue(css, look.css ?? "");
    colorAuto.setAttribute?.("aria-pressed", look.color ? "false" : "true");
    bgNone.setAttribute?.("aria-pressed", look.background ? "false" : "true");
    if (st.mathNote) { note.textContent = st.mathNote; note.removeAttribute?.("hidden"); } else { note.textContent = ""; note.setAttribute?.("hidden", ""); }
  };

  sync();
  return {
    sync,
    mounted: () => (mounted ? { uid: mounted.uid, page: !!mounted.page, el: host } : null),
    dispose() {
      unmount();
      for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } }
      try { pane.replaceChildren?.(); } catch { /* detached */ }
    },
  };
}
