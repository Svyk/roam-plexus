// Mind-map subtree clipboard: a branch as an indented Roam outline (text/plain, block refs kept as written) plus a Plexus
// payload that also carries node looks and decorations. Pure: no DOM, no Roam calls.
import { carryFields } from "./mm-deco.js";

export const CLIP_CAP = 200;
export const PAYLOAD_KIND = "plexus-mindmap-branch";
export const PAYLOAD_MIME = "web application/x-plexus-mindmap+json";
const INDENT = "    ";

/** Branch ({string, open, children}) as a Roam outline: `- text`, four spaces per level. Counts what it wrote. */
export function branchOutline(node, { cap = CLIP_CAP } = {}) {
  const lines = [];
  let count = 0;
  const walk = (n, depth) => {
    if (count >= cap) return;
    count += 1;
    const pad = INDENT.repeat(depth);
    const text = String(n.string ?? "").replace(/\r\n/g, "\n").split("\n").join(`\n${pad}  `);
    lines.push(`${pad}- ${text}`);
    for (const c of n.children || []) walk(c, depth + 1);
  };
  walk(node, 0);
  return { text: lines.join("\n"), count, truncated: count >= cap && countNodes(node) > count };
}

export function countNodes(node) {
  let n = 0;
  const stack = [node];
  while (stack.length) {
    const x = stack.pop();
    if (!x) continue;
    n += 1;
    for (const c of x.children || []) stack.push(c);
  }
  return n;
}

/** The lossless snapshot of a branch: strings, fold state and each node's carried marker fields. */
export function branchPayload(node, markerOf, { cap = CLIP_CAP } = {}) {
  let count = 0;
  const conv = (n) => {
    if (count >= cap) return null;
    count += 1;
    const out = { string: String(n.string ?? ""), open: n.open !== false, children: [] };
    const mm = carryFields(markerOf ? markerOf(n.uid) : null);
    if (Object.keys(mm).length) out.mm = mm;
    for (const c of n.children || []) {
      const k = conv(c);
      if (k) out.children.push(k);
    }
    return out;
  };
  const tree = conv(node);
  return { kind: PAYLOAD_KIND, v: 1, tree, count };
}

export const payloadJson = (payload) => JSON.stringify(payload);

/** Parse and validate a payload from the clipboard. Null for anything else. Strings are capped, the node count too. */
export function parsePayload(text, { cap = CLIP_CAP } = {}) {
  let raw;
  try { raw = typeof text === "string" ? JSON.parse(text) : text; } catch { return null; }
  if (!raw || typeof raw !== "object" || raw.kind !== PAYLOAD_KIND || raw.v !== 1) return null;
  let count = 0;
  const conv = (n, depth) => {
    if (!n || typeof n !== "object" || typeof n.string !== "string" || depth > 40 || count >= cap) return null;
    count += 1;
    const out = { string: n.string.slice(0, 5000), open: n.open !== false, children: [] };
    const mm = carryFields(n.mm);
    if (Object.keys(mm).length) out.mm = mm;
    for (const c of Array.isArray(n.children) ? n.children : []) {
      const k = conv(c, depth + 1);
      if (k) out.children.push(k);
    }
    return out;
  };
  const tree = conv(raw.tree, 0);
  return tree ? { tree, count } : null;
}

/** True when an outline's text is the branch we put on the clipboard (so the lossless copy is the right one to paste). */
export const sameOutline = (a, b) => String(a ?? "").replace(/\s+$/g, "") === String(b ?? "").replace(/\s+$/g, "");
