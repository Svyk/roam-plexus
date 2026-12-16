import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const DIR = new URL("../src/vendor/margin/core/", import.meta.url);

// Recorded sums of Roam Margin Notes' src/core/ at commit 64f11c7d44a3d2aa8d6fc13885010104bfcdab3c.
const SUMS = {
  "anchor.js": "5b71de9070f03f6f650f979e0f2f65baf522878163067375db85b73177279226",
  "attr.js": "b827504eeb45d2cb761b919fb7789357e73439c94e09ecb0a8453e412658b85b",
  "index.js": "3948fba4ad6a529762b4c12da95afd78a28535663b9aa8f3cacdb5aac94263c4",
  "labels.js": "c7bf7704990ca971cbf98db005725e0ad14092a1a95b7ab6433b49e1cbb7ecf9",
  "links.js": "bdc6a26adafa5b846df8204c9e1ba67be889669da8e37505cd6ad85d6042722d",
  "model.js": "2fab7d4373f16692ef7deb2d12267c9d2f5cdda11d0ba9fe41cf42349cf0046d",
  "plan.js": "239300f54d1b5966cd0722b346a2017201885df552f067994885b1df1ac33a41",
  "spans.js": "88326eabbf875d10f9acf395587517441dcfd4fe7a6acefb7502251ef5efdeec",
};

test("the vendored margin core files are exactly the recorded ones, none missing and none extra", () => {
  const files = readdirSync(DIR).sort();
  assert.deepEqual(files, Object.keys(SUMS).sort());
  for (const f of files) {
    const sum = createHash("sha256").update(readFileSync(new URL(f, DIR))).digest("hex");
    assert.equal(sum, SUMS[f], `${f} was edited; change Roam Margin Notes and copy again`);
  }
});

test("every vendored core file imports and re-exports only its own folder", () => {
  for (const f of Object.keys(SUMS)) {
    const text = readFileSync(new URL(f, DIR), "utf8");
    const specs = [...text.matchAll(/\b(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/g), ...text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g), ...text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)];
    for (const m of specs) assert.match(m[1], /^\.\/[A-Za-z0-9_-]+\.js$/, `${f} imports ${m[1]}`);
  }
});

test("the core exposes the contract surface at CORE_REV 1", async () => {
  const core = await import("../src/vendor/margin/core/index.js");
  assert.equal(core.CORE_REV, 1);
  assert.equal(core.DEFAULT_LABEL, "about");
  assert.equal(core.QUOTE_ATTR, "quote");
  for (const name of ["parseAttr", "refTokens", "refsOnly", "checkLabel", "readLinks", "planLink", "planUnlink", "planRelabel", "planSetQuote", "spansOf", "visibleText", "wrapSpan", "unwrapSpan", "matchSpan", "describeRange", "locateQuote", "locateInParagraphs", "anchorId", "buildMargin"]) {
    assert.equal(typeof core[name], "function", name);
  }
});

test("SOURCE.md names the commit", () => {
  assert.match(readFileSync(new URL("../src/vendor/margin/SOURCE.md", import.meta.url), "utf8"), /64f11c7d44a3d2aa8d6fc13885010104bfcdab3c/);
});
