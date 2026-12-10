import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { COMMAND_ICONS, GROUP_ICONS, ICON_TRANSFORMS, barButtonShape, commandIcon, groupIcon, iconTransform } from "../src/model/command-icons.js";
import { DEFAULT_ACTIONS } from "../src/model/selection-bar-tools.js";
import { PANEL_SECTIONS } from "../src/model/tools-dock-tools.js";
import { uiIcon } from "../src/model/ui-icons.js";
import { PACKS } from "../src/packs/index.js";
import { packCommands } from "../src/packs/registry.js";

// The pack rows, with every pack asked for its rows through an env that answers anything.
const quiet = new Proxy(() => ({}), { get: () => () => ({}) });
const packRows = packCommands(quiet, { warn() {}, packs: PACKS });
const packIds = new Set(packRows.map((r) => r.id));
const coreSource = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
const coreStart = coreSource.indexOf("const coreCommands = [");
const coreIds = new Set([...coreSource.slice(coreStart, coreSource.indexOf("const packEnv = createPackEnv(", coreStart)).matchAll(/\bid: "(\w+)", group:/g)].map((m) => m[1]));
const known = (id) => packIds.has(id) || coreIds.has(id);

test("the registry fixture is real: it holds pack rows and core rows", () => {
  assert.ok(packIds.size > 250);
  assert.ok(coreIds.size > 80);
  assert.ok(coreIds.has("stickyNote"));
});

test("every mapped icon name exists in the icon set; so does every group icon", () => {
  for (const [id, name] of Object.entries(COMMAND_ICONS)) assert.ok(uiIcon(name), `${id} -> ${name}`);
  for (const [group, name] of Object.entries(GROUP_ICONS)) assert.ok(uiIcon(name), `${group} -> ${name}`);
});

test("every mapped id names a command in the registry", () => {
  for (const id of Object.keys(COMMAND_ICONS)) assert.ok(known(id), id);
});

test("every default selection bar action and every tools panel button has an icon of its own", () => {
  const ids = [...Object.values(DEFAULT_ACTIONS).flat(), ...PANEL_SECTIONS.flatMap((s) => s.ids)];
  for (const id of ids) assert.ok(COMMAND_ICONS[id], id);
});

test("every group of a pack row has a group icon, so no registered command is left without one", () => {
  for (const row of packRows) assert.ok(commandIcon(row.id, row.group), row.id);
  for (const row of packRows) assert.ok(groupIcon(row.group), row.group);
});

test("commandIcon: its own icon first, then the group's, else null; odd input is safe", () => {
  assert.equal(commandIcon("stickyNote", "Cards"), "sticky-note");
  assert.equal(commandIcon("not.a.command", "Cards"), GROUP_ICONS.Cards);
  assert.equal(commandIcon("not.a.command", "No such group"), null);
  assert.equal(commandIcon(undefined, undefined), null);
  assert.equal(commandIcon(7, null), null);
  assert.equal(commandIcon("toString", null), null);
  assert.equal(groupIcon("constructor"), null);
});

test("turned and mirrored icons: only for ids that are mapped, and the plain ones have no transform", () => {
  for (const id of Object.keys(ICON_TRANSFORMS)) assert.ok(COMMAND_ICONS[id], id);
  assert.equal(iconTransform("pack.align.right"), "scaleX(-1)");
  assert.equal(iconTransform("pack.align.left"), "");
  assert.equal(iconTransform(null), "");
  assert.equal(iconTransform("toString"), "");
});

test("barButtonShape: icon and label, icon alone for a label at the limit or cut, label alone without an icon", () => {
  assert.equal(barButtonShape("Elbow", "spline"), "icon-text");
  assert.equal(barButtonShape("Original size", "expand"), "icon-text");
  assert.equal(barButtonShape("Change shapes!", "shapes"), "icon");
  assert.equal(barButtonShape("Text to bloc…", "x"), "icon");
  assert.equal(barButtonShape("Elbow", null), "text");
  assert.equal(barButtonShape(undefined, "x"), "icon-text");
});

test("the tools panel sections only name commands that exist in the registry", () => {
  for (const section of PANEL_SECTIONS) for (const id of section.ids) assert.ok(known(id), `${section.id}: ${id}`);
});

test("every default selection bar action names a command in the registry", () => {
  for (const id of Object.values(DEFAULT_ACTIONS).flat()) assert.ok(known(id), id);
});
