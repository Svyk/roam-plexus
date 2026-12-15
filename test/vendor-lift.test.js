import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const DIR = new URL("../src/vendor/lift/", import.meta.url);

// Recorded sums of Plexus Diagram's src/model/lift/ at commit 1c40f3427289ec900ea6f5893a3d87319e222817.
const SUMS = {
  "classify.js": "19952b13b5e0a4a4e436cdf9972ad2436a2d9e670cafd013b09d8fd5af8cb90c",
  "homography.js": "21963a76ad42981c2d2ec9d03eed327d870bedc9417399b522bb2ddb84ef1f1a",
  "index.js": "8113481c2dc3d67cfdf13cbee073afd903cc8890de85fedbe5cacc1e1e95e1ae",
  "marks.js": "f6fd701eb52d7d4a3304065efaaf3ccf33c3dfb736bf54b5e425b0326605fd4e",
  "raster.js": "d98250f05916241554d9d2c44ebd22b0d63f09aba6601fe02b049c01d93cdaa9",
  "register.js": "4b15cae4193657b4c3bab5a2d4b01fe774f4998b1eba6ae14fe799fd8d1b23ea",
  "separate.js": "fdbb58bd40375d4b252042bdb1e953d2b33f84c5a6af68a52bfc5733c791cd75",
  "shared.js": "ba90fea15b96a7cd97d03f4cda1245e64a2b00d08e97e6c848ed53ffcebf71ae",
  "vectorize.js": "01029fbfe4f69e1e6ae7a0151aad92fd1188541d0e1cade93b4252190a83b118",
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
  assert.match(readFileSync(new URL("SOURCE.md", DIR), "utf8"), /1c40f3427289ec900ea6f5893a3d87319e222817/);
});
