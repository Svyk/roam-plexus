import { plexusEmblemSvg } from "../model/empty-welcome.js";

// Renders the Plexus empty-drawing welcome overlay. The outer backdrop is click-through (`pointer-events: none`)
// so drawing anywhere starts immediately; only the quiet quick-action links and dismiss button take clicks.
export function createEmptyWelcome({ doc, rank, actions = [], dark = false, onAction, onDismiss }) {
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };

  const root = mk("div", `plexus-portal plexus-welcome${dark ? " plexus-welcome--dark" : ""}`);
  root.setAttribute?.("role", "region");
  root.setAttribute?.("aria-label", "Plexus empty drawing welcome");

  const card = mk("div", "plexus-welcome-card");
  const close = mk("button", "plexus-welcome-close", "\u00d7");
  close.type = "button";
  close.title = "Hide welcome for this session";
  close.setAttribute?.("aria-label", "Hide welcome");

  const emblem = mk("div", "plexus-welcome-emblem");
  emblem.innerHTML = plexusEmblemSvg();

  const brand = mk("div", "plexus-welcome-brand", "PLEXUS");
  const title = mk("div", "plexus-welcome-title", rank?.title ?? "Spark of Thought");
  const sub = mk("div", "plexus-welcome-sub", rank?.subtitle ?? "");

  const list = mk("div", "plexus-welcome-hints");
  const listeners = [];
  const on = (node, type, fn) => {
    node.addEventListener(type, fn);
    listeners.push([node, type, fn]);
  };
  on(close, "click", (e) => { e.stopPropagation?.(); onDismiss?.(); });

  for (const act of actions) {
    const btn = mk("button", "plexus-welcome-hint");
    btn.type = "button";
    btn.setAttribute?.("data-welcome-action", act.id);
    btn.append(mk("span", "plexus-welcome-hint-label", act.label));
    if (act.key) btn.append(mk("kbd", "plexus-welcome-kbd", act.key));
    on(btn, "click", (e) => { e.stopPropagation?.(); onAction?.(act); });
    list.append(btn);
  }

  card.append(close, emblem, brand, title, sub, list);
  root.append(card);

  let dead = false;
  return {
    root,
    setRank(nextRank) {
      if (dead || !nextRank) return;
      title.textContent = nextRank.title ?? "Spark of Thought";
      sub.textContent = nextRank.subtitle ?? "";
    },
    setDark(isDark) {
      if (dead) return;
      if (isDark) root.classList?.add?.("plexus-welcome--dark");
      else root.classList?.remove?.("plexus-welcome--dark");
    },
    remove() {
      if (dead) return;
      dead = true;
      for (const [node, type, fn] of listeners.splice(0)) {
        try { node.removeEventListener(type, fn); } catch { /* gone */ }
      }
      try { root.remove?.(); } catch { /* gone */ }
    },
  };
}
