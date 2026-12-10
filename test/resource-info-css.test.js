import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../src/packs/browser.css", import.meta.url), "utf8");
const part = css.slice(css.indexOf("Resource information popover"));

test("the Resource information popover follows the host theme, shows a focus ring and never uses the OS colour scheme", () => {
  assert.ok(part.includes(".plexus-portal.plexus-ri"));
  assert.match(part, /:root\.bp3-dark \.plexus-portal\.plexus-ri/);
  assert.match(part, /body\.bt-theme-dark \.plexus-portal\.plexus-ri/);
  assert.match(part, /\.plexus-ri-act:focus-visible/);
  assert.match(part, /\.plexus-ri-link:focus-visible/);
  assert.ok(!part.includes("prefers-color-scheme"));
});

test("popover motion is at most 120 ms and only without reduced motion", () => {
  const motion = part.match(/@media \(prefers-reduced-motion: no-preference\) \{[^}]*\}[^}]*\}/);
  assert.ok(motion, "a no-preference media block");
  for (const m of motion[0].matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 120);
});

test("every popover rule starts with a plexus class so nothing leaks onto Roam", () => {
  for (const m of part.matchAll(/^([^@{}\n][^{}]*)\{/gm)) {
    for (const sel of m[1].split(",")) {
      const s = sel.trim();
      if (!s) continue;
      assert.ok(/\.plexus-/.test(s), `selector ${s}`);
    }
  }
});
