// Icon markup for a command, built once per icon name and kept. The markup is a trusted constant from
// src/model/ui-icons.js (never user text), so it goes in through innerHTML.
import { commandIcon, iconTransform } from "../model/command-icons.js";
import { uiIconSvg } from "../model/ui-icons.js";

const markup = new Map();

// The SVG string for an icon name at a size, "" when the name is unknown.
export function iconMarkup(name, size = 16) {
  if (!name) return "";
  const key = `${name}:${size}`;
  let html = markup.get(key);
  if (html === undefined) {
    html = uiIconSvg(name, { size });
    markup.set(key, html);
  }
  return html;
}

// Puts the icon of a command into `node`. Returns true when the node got an icon, false (and an untouched node)
// when the command has none.
export function fillCommandIcon(node, id, group, size = 16) {
  const html = iconMarkup(commandIcon(id, group), size);
  if (!html) return false;
  node.innerHTML = html;
  const transform = iconTransform(id);
  if (transform) node.style.transform = transform;
  return true;
}
