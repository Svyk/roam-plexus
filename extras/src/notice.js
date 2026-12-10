// One small notice at the bottom of the window, gone after 15 seconds or on a click. The companion is a separate bundle,
// so this is a tiny copy of the idea of Plexus's toast, not an import of it.
const SHOW_MS = 15000;

export function createNotice(doc, { ms = SHOW_MS } = {}) {
  let el = null;
  let timer = null;
  const hide = () => {
    if (timer != null) clearTimeout(timer);
    timer = null;
    try { el?.remove(); } catch { /* already gone */ }
    el = null;
  };
  const dark = () => {
    try { return doc.documentElement.classList.contains("bp3-dark") || doc.body.classList.contains("bt-theme-dark"); } catch { return false; }
  };
  const show = (message) => {
    hide();
    try {
      el = doc.createElement("div");
      el.className = "plexus-extras-notice";
      el.setAttribute("role", "status");
      el.textContent = String(message);
      const d = dark();
      Object.assign(el.style, {
        position: "fixed", left: "50%", bottom: "24px", transform: "translateX(-50%)", zIndex: "100010",
        maxWidth: "min(480px, calc(100vw - 32px))", padding: "8px 12px", borderRadius: "6px",
        font: "13px/1.4 system-ui, sans-serif", cursor: "pointer",
        background: d ? "#2f343c" : "#ffffff", color: d ? "#f6f7f9" : "#1c2127",
        border: `1px solid ${d ? "#5f6b7c" : "#c5cbd3"}`, boxShadow: "0 4px 16px rgba(0, 0, 0, 0.2)",
      });
      el.addEventListener("click", hide);
      doc.body.append(el);
      timer = setTimeout(hide, ms);
    } catch (error) {
      console.warn("[plexus extras]", message, error);
    }
  };
  return { show, hide };
}
