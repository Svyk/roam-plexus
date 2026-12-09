import { ERROR_CODES } from "./agent-errors.js";

// The one response shape for every agent tool (CLI-26) and the input size limit (CLI-32). Pure.
export const MAX_INPUT_BYTES = 2 * 1024 * 1024;
export const SIDE_EFFECTS = Object.freeze(["none", "writes drawing", "writes graph", "opens UI"]);

const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);

// Size of the serialised args in bytes; Infinity when they cannot be serialised.
export function inputSize(args) {
  let text;
  try { text = JSON.stringify(args ?? {}); } catch { return Infinity; }
  if (typeof text !== "string") return 0;
  if (text.length > MAX_INPUT_BYTES) return text.length;
  return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
}

const writes = (sideEffects) => typeof sideEffects === "string" && sideEffects.startsWith("writes");

// Wraps a tool result in the envelope. Every field the tool already returned is kept as it was; the envelope adds
// apiVersion, session, status, warnings, and where they apply target, mutation and persistence. A failure also gets
// errorDetail { code, message, recover } (the plain `error` sentence stays a string for older callers).
export function envelope(result, { apiVersion = null, session = "", sideEffects = "none", target = null } = {}) {
  const r = isPlain(result) ? result : { ok: false, code: "INTERNAL", error: "The tool returned nothing", recover: ERROR_CODES.INTERNAL };
  const ok = r.ok === true;
  const status = !ok ? "failed" : r.dryRun ? "planned" : r.replayed ? "replayed" : "ok";
  const mutation = !ok ? "none" : r.dryRun ? "planned" : writes(sideEffects) ? "applied" : "none";
  const out = {
    apiVersion,
    session,
    ok,
    status,
    ...(target ? { target } : {}),
    ...(r.revision !== undefined ? { revision: r.revision } : {}),
    mutation,
    ...(typeof r.saved === "string" ? { persistence: r.saved } : {}),
    warnings: Array.isArray(r.warnings) ? r.warnings : [],
    ...r,
    ok,
  };
  if (!ok) {
    out.errorDetail = {
      code: r.code ?? "INTERNAL",
      message: typeof r.message === "string" && r.message ? r.message : String(r.error ?? ""),
      recover: r.recover ?? ERROR_CODES[r.code] ?? ERROR_CODES.INTERNAL,
    };
  }
  return out;
}
