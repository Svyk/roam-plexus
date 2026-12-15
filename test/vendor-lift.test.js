import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const DIR = new URL("../src/vendor/lift/", import.meta.url);

// Recorded sums of Plexus Diagram's src/model/lift/ at commit 8bb800d10df917b95fdc593dbac00d16bcb6f1e2.
const SUMS = {
  "classify.js": "d60fd7d9268a2dfbed7e6323d7098ce2869937f76411a831bdd48ff86bfbc459",
  "homography.js": "21963a76ad42981c2d2ec9d03eed327d870bedc9417399b522bb2ddb84ef1f1a",
  "index.js": "aa49ee205ed129f9da89a42eaee7717777e8537ff887573aa2da35eda80a7e2a",
  "marks.js": "f6fd701eb52d7d4a3304065efaaf3ccf33c3dfb736bf54b5e425b0326605fd4e",
  "raster.js": "d98250f05916241554d9d2c44ebd22b0d63f09aba6601fe02b049c01d93cdaa9",
  "register.js": "4b15cae4193657b4c3bab5a2d4b01fe774f4998b1eba6ae14fe799fd8d1b23ea",
  "separate.js": "068da3868c709d0a42680f11ca11927ef9ff7afa2c58de0b674526c909809279",
  "shared.js": "ba90fea15b96a7cd97d03f4cda1245e64a2b00d08e97e6c848ed53ffcebf71ae",
  "vectorize.js": "4aaae4087ac37ab07c9e2f8d74b94eb16ce491ffcac322867f51827418bc058b",
};

test("the vendored lift files are exactly the recorded ones, none missing and none extra", () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".js")).sort();
  assert.deepEqual(files, Object.keys(SUMS).sort());
  for (const f of files) {
    const sum = createHash("sha256").update(readFileSync(new URL(f, DIR))).digest("hex");
    assert.equal(sum, SUMS[f], `${f} was edited; change Plexus Diagram and copy again`);
  }
});

test("every vendored file imports only its own folder", () => {
  for (const f of Object.keys(SUMS)) {
    const text = readFileSync(new URL(f, DIR), "utf8");
    for (const m of text.matchAll(/^import .* from "([^"]+)"/gm)) assert.ok(m[1].startsWith("./"), `${f} imports ${m[1]}`);
  }
});

test("SOURCE.md names the commit", () => {
  assert.match(readFileSync(new URL("SOURCE.md", DIR), "utf8"), /8bb800d10df917b95fdc593dbac00d16bcb6f1e2/);
});
