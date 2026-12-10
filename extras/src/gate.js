// Consent gate for one heavy feature. Stored mode: off, ask, minutes (with an end time) or always. A session approval
// lives in memory only. Pure apart from the injected clock, timer and store, so tests drive it with a fake clock.
export const GATE_ITEMS = Object.freeze(["Off", "Ask each time", "Allow for 30 minutes", "Always"]);
const MODES = ["off", "ask", "minutes", "always"];
const MINUTE = 60000;
const MAX_MINUTES = 24 * 60;

export function modeFromItem(item) {
  const i = GATE_ITEMS.indexOf(String(item ?? ""));
  if (i >= 0) return MODES[i];
  return MODES.includes(item) ? item : "ask";
}

export const itemFromMode = (mode) => GATE_ITEMS[Math.max(0, MODES.indexOf(mode))] ?? GATE_ITEMS[1];

const plural = (n, word) => `${n} more ${word}${n === 1 ? "" : "s"}`;

export function createGate({
  read = () => ({}), write = () => {}, onExpire = () => {}, onChange = () => {},
  now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
} = {}) {
  let mode = "ask";
  let until = 0;
  let session = false;
  let timer = null;

  const stop = () => {
    if (timer != null) clearTimer(timer);
    timer = null;
  };
  const save = () => {
    try { write({ mode, until: mode === "minutes" ? until : 0 }); } catch (error) { console.warn("[plexus extras] could not save the setting", error); }
    try { onChange(); } catch { /* a listener failing does not stop the gate */ }
  };
  const expire = () => {
    timer = null;
    if (mode !== "minutes") return;
    mode = "ask";
    until = 0;
    save();
    try { onExpire(); } catch (error) { console.warn("[plexus extras] expiry notice failed", error); }
  };
  const arm = () => {
    stop();
    const left = until - now();
    if (left <= 0) { expire(); return; }
    timer = setTimer(expire, left);
  };

  const gate = {
    // Reads the stored mode once at load. A 30-minute window that ended while Roam was closed ends quietly.
    init() {
      let stored = {};
      try { stored = read() ?? {}; } catch { stored = {}; }
      mode = MODES.includes(stored.mode) ? stored.mode : "ask";
      until = Number(stored.until) || 0;
      if (mode === "minutes") {
        if (until > now()) arm();
        else { mode = "ask"; until = 0; save(); }
      }
      return gate;
    },
    mode: () => mode,
    isActive: () => mode === "always" || session || (mode === "minutes" && until > now()),
    // enable("minutes", 30), enable("session") or enable("permanent").
    enable(kind = "session", minutes = 30) {
      if (kind === "permanent") {
        stop();
        mode = "always";
        until = 0;
        save();
      } else if (kind === "minutes") {
        const m = Number(minutes);
        const span = Number.isFinite(m) && m > 0 ? Math.min(MAX_MINUTES, m) : 30;
        mode = "minutes";
        until = now() + span * MINUTE;
        save();
        arm();
      } else if (kind === "session") {
        session = true;
        try { onChange(); } catch { /* ignore */ }
      } else {
        return false;
      }
      return true;
    },
    disable() {
      stop();
      session = false;
      mode = "off";
      until = 0;
      save();
    },
    // The settings panel's choice.
    setMode(next) {
      if (next === "always") return gate.enable("permanent");
      if (next === "minutes") return gate.enable("minutes", 30);
      if (next === "off") { gate.disable(); return true; }
      stop();
      session = false;
      mode = "ask";
      until = 0;
      save();
      return true;
    },
    label() {
      if (mode === "always") return "Always on";
      if (mode === "minutes" && until > now()) return `On for ${plural(Math.max(1, Math.ceil((until - now()) / MINUTE)), "minute")}`;
      if (session) return "On for this session";
      return mode === "off" ? "Off" : "Asks each time";
    },
    dispose() {
      stop();
      session = false;
    },
  };
  return gate;
}
