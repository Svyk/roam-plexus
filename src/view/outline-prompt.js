// Multiline outline paste. Enter inserts a line. Cmd or Ctrl+Enter commits. Esc cancels.
import { openFormPrompt } from "./form-prompt.js";

let current = null;

export function openOutlinePrompt({ doc, zIndex = 100002 } = {}) {
  if (current) current.cancel();
  let resolveOuter;
  const promise = new Promise((resolve) => { resolveOuter = resolve; });
  const el = doc.createElement("textarea");
  el.className = "plexus-portal plexus-mm-input plexus-outline-prompt";
  el.style.zIndex = String(zIndex);
  const finish = (value) => {
    if (!current || current.el !== el) return;
    current = null;
    try { el.remove?.(); } catch { /* detached */ }
    resolveOuter(value);
  };
  current = { el, cancel: () => finish(null) };
  promise.cancel = () => finish(null);
  el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); finish(null); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(String(el.value ?? "")); }
  });
  for (const type of ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"]) {
    el.addEventListener(type, (e) => e.stopPropagation());
  }
  doc.body?.append?.(el);
  try { el.focus?.(); } catch { /* ignore */ }
  return promise;
}

// ---- "Drawing to outline…" options (SCR-75): the same words as "Backs to outline…" where the two overlap ----

export const OUTLINE_TOKENS_HINT = "{{text}}, {{title}}, {{edge}}, {{ref}}, {{depth}}";

/** Form fields for the outline options, filled from `options` (sanitizeOutlineOptions shape). */
export function outlineOptionFields(options = {}) {
  return [
    {
      key: "order", label: "Order", type: "select", value: options.order === "spatial" ? "spatial" : "reading",
      options: [{ value: "reading", label: "Reading order" }, { value: "spatial", label: "Forks in the direction they branch" }],
      hint: "Arrows nest; a cycle breaks at the first item in reading order",
    },
    {
      key: "edgeLabels", label: "Arrow labels", type: "select", value: ["inline", "nest"].includes(options.edgeLabels) ? options.edgeLabels : "off",
      options: [{ value: "off", label: "Leave out" }, { value: "inline", label: "Before the text" }, { value: "nest", label: "As headings over their branch" }],
    },
    {
      key: "headings", label: "Fork headings", type: "select", value: ["roam", "markdown"].includes(options.headings) ? options.headings : "off",
      options: [{ value: "off", label: "None" }, { value: "roam", label: "Roam headings" }, { value: "markdown", label: "Markdown # in the text" }],
      hint: "Items with branches become headings, by depth",
    },
    {
      key: "headingDepth", label: "Heading levels", type: "select", value: String(options.headingDepth ?? 2),
      options: [{ value: "1", label: "Top level only" }, { value: "2", label: "Two levels" }, { value: "3", label: "Three levels" }],
    },
    { key: "template", label: "Bullet template", type: "text", value: options.template || "{{text}}", hint: OUTLINE_TOKENS_HINT },
    { key: "embeds", label: "Include visual fronts", type: "checkbox", value: options.embeds === true, hint: "Frame and region crops and nested drawing fronts beside their bullets" },
    { key: "remember", label: "Use these next time", type: "checkbox", value: false },
  ];
}

/** Form values -> raw outline options (sanitize them before use). */
export function outlineOptionsFrom(values) {
  const v = values && typeof values === "object" ? values : {};
  return {
    order: v.order,
    edgeLabels: v.edgeLabels,
    headings: v.headings,
    headingDepth: v.headingDepth,
    template: typeof v.template === "string" ? v.template : undefined,
    embeds: v.embeds === true,
    remember: v.remember === true,
  };
}

/**
 * The options dialog for "Drawing to outline…". Resolves to raw options, or null when closed without writing.
 * openForm: injected for tests; defaults to the shared form prompt.
 */
export async function openOutlineOptions({ doc, zIndex = 100002, options = {}, openForm = null } = {}) {
  const open = openForm || ((spec) => new Promise((resolve) => {
    let result = null;
    const handle = openFormPrompt({ ...spec, doc, zIndex, onSubmit: (values) => { result = values; }, onClose: () => resolve(result) });
    if (!handle) resolve(null);
  }));
  const values = await open({ title: "Drawing to outline", submitLabel: "Write", fields: outlineOptionFields(options) });
  return values ? outlineOptionsFrom(values) : null;
}
