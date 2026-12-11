// Opens what the Inspect tab lists: a page, a block or a web address, in the main window or the right sidebar.
// openRoamLink(env, link, { sidebar }) -> true when something was opened. Toasts a short line when it could not.
export function openRoamLink(env, link, { sidebar = false } = {}) {
  try {
    if (link?.kind === "url") {
      const url = String(link.url ?? "");
      if (!/^https?:\/\//i.test(url)) { env.toast("Could not open that address"); return false; }
      env.win?.open?.(url, "_blank", "noopener");
      return true;
    }
    if (link?.kind === "block") {
      if (!link.uid) return false;
      Promise.resolve(env.host?.openBlock?.(link.uid, { sidebar })).catch(() => env.toast("Could not open that block"));
      return true;
    }
    if (link?.kind === "page") {
      const uid = env.host?.pageUidByTitle?.(link.title) ?? null;
      if (!uid) { env.toast("Could not find that page"); return false; }
      if (sidebar) env.api.ui.rightSidebar.addWindow({ window: { type: "outline", "block-uid": uid } });
      else env.api.ui.mainWindow.openPage({ page: { uid } });
      return true;
    }
  } catch (error) {
    console.warn("[plexus] open link failed", error);
    env.toast("Could not open that link", { kind: "error" });
  }
  return false;
}
