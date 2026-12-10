import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const FILES = ["linkmarks", "toolsdock", "selectionbar", "browser", "extras", "commandicons", "embedlens"];

// Every `:root.bp3-dark X` selector has a `body.bt-theme-dark X` partner, like src/extension.css.
test("pack CSS: each Blueprint dark selector has a Better Tasks dark twin", async () => {
  for (const name of FILES) {
    const css = await readFile(new URL(`../src/packs/${name}.css`, import.meta.url), "utf8");
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").split("{").map((chunk) => chunk.split("}").pop())
      .flatMap((list) => list.split(",")).map((s) => s.trim()).filter(Boolean);
    const twins = new Set(selectors.filter((s) => s.startsWith("body.bt-theme-dark ")).map((s) => s.slice("body.bt-theme-dark ".length)));
    for (const s of selectors.filter((x) => x.startsWith(":root.bp3-dark "))) {
      assert.ok(twins.has(s.slice(":root.bp3-dark ".length)), `${name}.css: ${s} has no body.bt-theme-dark twin`);
    }
  }
});
