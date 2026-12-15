import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const DIR = new URL("../src/vendor/lift/", import.meta.url);

// Recorded sums of Plexus Diagram's src/model/lift/ at commit cf17ee58598147f6436b194b2103514fd3295c39.
const SUMS = {
  "homography.js": "688ba9278cfe64260b62710268f36d16581d8aa8cbd99fa17731882e6b1e5045",
  "index.js": "b8453e740225623d858f9fe0890d996adcf25535b10d1578d5b41d1d69231f3f",
  "marks.js": "5cc21644142380fa8b536436eb308f66875434c9f6ab4f9ea55bcda33a2e0042",
  "raster.js": "d98250f05916241554d9d2c44ebd22b0d63f09aba6601fe02b049c01d93cdaa9",
  "register.js": "6c06bf6e0813c1bdcb0de3f7946fe9a88a69d43f0bff894f0cfaacdd78837931",
  "separate.js": "a276cc7286b75c249ffebf6e793732bbd10bcf542243a6c459f29c8d81efaf3d",
  "shared.js": "ba90fea15b96a7cd97d03f4cda1245e64a2b00d08e97e6c848ed53ffcebf71ae",
  "vectorize.js": "699bfa6a14c456e921648ef69d17e6e30b32af89ffd5b67d1f7560f10956bf6a",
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
  assert.match(readFileSync(new URL("SOURCE.md", DIR), "utf8"), /cf17ee58598147f6436b194b2103514fd3295c39/);
});
