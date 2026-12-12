import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const files = ["src/extension.css", ...readdirSync("src/packs").filter((f) => f.endsWith(".css")).map((f) => `src/packs/${f}`)];

test("every source stylesheet closes each block it opens", () => {
  for (const file of files) {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    let depth = 0;
    for (const ch of css) {
      if (ch === "{") depth += 1;
      if (ch === "}") depth -= 1;
      assert.ok(depth >= 0, `${file} closes a block it never opened`);
    }
    assert.equal(depth, 0, `${file} leaves ${depth} block(s) open`);
  }
});
