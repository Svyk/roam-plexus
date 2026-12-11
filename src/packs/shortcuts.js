// Keyboard shortcuts pack: "Keyboard shortcuts…" command to view and customize every Plexus key across scopes,
// plus live dispatch for custom keys assigned to any registry command that has no built-in key handler.
import { extraCommandBindings, matchesSpec, parseCustomKeys } from "../model/keymap.js";
import { openShortcutsDialog } from "../view/shortcuts-dialog.js";
import { mindMapDoor } from "../view/mindmap.js";
import { isHostDark } from "../host/theme.js";

export const id = "shortcuts";
export const group = "Select and view";

const controllers = new WeakMap();

const isTextTarget = (el) => {
  if (!el) return false;
  const tag = String(el.tagName ?? "").toLowerCase();
  return tag === "input" || tag === "textarea" || el.isContentEditable === true;
};

const hasModalOverlay = (doc) => {
  try {
    return !!doc?.querySelector?.(".plexus-portal.plexus-shortcuts, .plexus-portal[role='dialog'], .plexus-portal.plexus-picker, .plexus-portal.plexus-form-prompt");
  } catch {
    return false;
  }
};

export function openShortcuts(env, { onSaved } = {}) {
  let ctrl = controllers.get(env);
  if (!ctrl) {
    ctrl = { handle: null };
    controllers.set(env, ctrl);
  }
  const doc = env.doc;
  if (!doc?.createElement || !doc.body) return null;
  let mac = false;
  try { mac = /mac|iphone|ipad/i.test(String(env.win?.navigator?.platform ?? doc.defaultView?.navigator?.platform ?? "")); } catch { mac = false; }
  ctrl.handle = openShortcutsDialog({
    doc,
    commands: () => env.commands?.() ?? [],
    getOverrides: () => parseCustomKeys(env.settings?.()?.customKeys),
    onSave: async (_map, serialized) => {
      await env.setSetting?.("customKeys", serialized);
      try { onSaved?.(serialized); } catch (error) { console.warn("[plexus] shortcuts onSaved failed", error); }
    },
    onClose: () => { if (ctrl.handle) ctrl.handle = null; },
    dark: isHostDark(doc),
    mac,
  });
  return ctrl.handle;
}

export function commands(env) {
  return [
    {
      id: "open",
      label: "Keyboard shortcuts\u2026",
      keywords: ["keys", "hotkeys", "bindings", "rebind", "customize", "keymap", "shortcuts"],
      when: "any",
      interactive: true,
      hint: "View, change, turn off or reset any Plexus shortcut",
      run: () => openShortcuts(env),
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  if (!doc?.addEventListener) return () => {};

  let cacheRaw = null;
  let cacheBindings = [];
  const bindingsNow = () => {
    const raw = env.settings?.()?.customKeys ?? "{}";
    if (raw === cacheRaw) return cacheBindings;
    cacheRaw = raw;
    const overrides = parseCustomKeys(raw);
    cacheBindings = extraCommandBindings(env.commands?.() ?? [], overrides);
    return cacheBindings;
  };

  const onKey = (e) => {
    try {
      const bindings = bindingsNow();
      if (!bindings.length) return;
      if (e.isComposing || e.repeat || e.keyCode === 229) return;
      if (hasModalOverlay(doc)) return;

      const t = e.target;
      const ed = env.editor?.() ?? null;
      const editingCanvasText = !!ed?.app?.state?.editingTextElement;
      const hasMod = !!(e.ctrlKey || e.metaKey || e.altKey);

      for (const b of bindings) {
        if (!matchesSpec(e, b.spec)) continue;
        if (b.scope === "palette") {
          if (editingCanvasText) continue;
          if (isTextTarget(t) && (!hasMod || t?.closest?.(".excalidraw-outer-container, .plexus-portal"))) continue;
        } else if (b.scope === "canvas") {
          if (!ed?.app || editingCanvasText || ed.app.state?.openDialog) continue;
          if (isTextTarget(t)) continue;
          const inside = t === doc.body || t === doc.documentElement || ed.outer?.contains?.(t) || ed.el?.contains?.(t);
          if (!inside) continue;
        } else if (b.scope === "mindmap") {
          if (!ed?.app || editingCanvasText || ed.app.state?.openDialog) continue;
          if (isTextTarget(t)) continue;
          const inside = t === doc.body || t === doc.documentElement || ed.outer?.contains?.(t) || ed.el?.contains?.(t);
          if (!inside) continue;
          let sel = null;
          try { sel = mindMapDoor(ed.app)?.selectedNode?.() ?? null; } catch { sel = null; }
          if (!sel) continue;
        }
        const row = (env.commands?.() ?? []).find((c) => c.id === b.command);
        if (!row) continue;
        e.preventDefault?.();
        e.stopImmediatePropagation?.();
        e.stopPropagation?.();
        let focusedUid;
        try { focusedUid = env.api?.ui?.getFocusedBlock?.()?.["block-uid"]; } catch { focusedUid = undefined; }
        Promise.resolve(row.run({ focusedUid })).catch((error) => console.warn("[plexus] shortcut command failed", b.command, error));
        return;
      }
    } catch (error) {
      console.warn("[plexus] shortcut dispatch failed", error);
    }
  };

  const offKey = env.listen(doc, "keydown", onKey, { capture: true });
  const offSetting = env.onSettingChange?.((key) => { if (!key || key === "customKeys") cacheRaw = null; });

  return () => {
    offKey?.();
    offSetting?.();
    const ctrl = controllers.get(env);
    try { ctrl?.handle?.close?.(); } catch { /* already closed */ }
    controllers.delete(env);
    cacheRaw = null;
    cacheBindings = [];
  };
}
