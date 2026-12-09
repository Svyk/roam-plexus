// Stable error codes for the agent tools (CLI-34). One list, one place: every tool failure is
// { ok: false, code, error, recover, ...extra }. `recover` is one sentence that tells the model what to do next and
// never repeats anything the caller sent.
export const ERROR_CODES = Object.freeze({
  BAD_INPUT: "Fix the arguments the error names and call again; nothing was changed.",
  NOT_OPEN: "Ask the person to open the drawing full-screen, then call again.",
  STALE_REVISION: "Read the drawing again with px_read_scene and resend with the new revision.",
  BUSY: "Retry after the first call returns.",
  NOT_FOUND: "Check the id with px_list_drawings or px_read_scene and call again.",
  NEEDS_PERSON: "Skip this command; it needs a person at the keyboard, so ask them to run it.",
  TOO_LARGE: "Ask for less: a smaller selection, a lower width, or a tighter limit.",
  REFUSED_LINK: "Use null, a [[Page]] link, a ((block uid)) link or an http(s) address.",
  ALREADY_EXISTS: "Use the existing drawing, or pick a different name.",
  WRITE_REFUSED: "Nothing was written; send a smaller change or ask the person.",
  WRITE_FAILED: "Read the drawing again to see what state it is in, then retry once.",
  EXPORT_FAILED: "Read the drawing again and retry; if it keeps failing, use px_read_scene instead.",
  UNAVAILABLE: "This part of Plexus is not ready; wait a moment and retry, or ask the person.",
  INTERNAL: "Read the drawing again and retry once; if it fails again, tell the person.",
});

export const ERROR_CODE_LIST = Object.freeze(Object.keys(ERROR_CODES));

// A failure result. `error` keeps the plain sentence older callers read; `extra` carries ids or counts, never user text.
// `extra.recover`, when given, replaces the stock sentence (for a failure that has one better next step).
export function coded(code, error, extra = {}) {
  const known = Object.hasOwn(ERROR_CODES, code) ? code : "INTERNAL";
  const { recover, ...rest } = extra;
  return { ok: false, ...rest, code: known, error: String(error), recover: typeof recover === "string" && recover ? recover : ERROR_CODES[known] };
}

// Adds code and recover to a failure that already has an `error` string (a result from another layer).
export function withCode(result, code) {
  if (!result || result.ok !== false) return result;
  const known = Object.hasOwn(ERROR_CODES, code) ? code : "INTERNAL";
  return { ...result, code: known, recover: ERROR_CODES[known] };
}

// The code for a failure from publicApi.run (its messages are plain sentences).
export function codeForRun(result) {
  const text = String(result?.error ?? "");
  if (/needs a person/i.test(text)) return "NEEDS_PERSON";
  if (/unknown command/i.test(text)) return "NOT_FOUND";
  if (/no drawing|not open|open a drawing|close the open/i.test(text)) return "NOT_OPEN";
  if (/unavailable|not ready/i.test(text)) return "UNAVAILABLE";
  return "BAD_INPUT";
}
