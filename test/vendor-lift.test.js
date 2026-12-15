import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const DIR = new URL("../src/vendor/lift/", import.meta.url);

// Recorded sums of Plexus Diagram's src/model/lift/ at commit db8f2612b0e3a68907b088fab468f4b92473077e.
const SUMS = {
  "homography.js": "21963a76ad42981c2d2ec9d03eed327d870bedc9417399b522bb2ddb84ef1f1a",
  "index.js": "46a7290e3c0f9eddb4739f07e5ac2a6d38a3a42f06652905f42e5a6efccaf9db",
  "marks.js": "5cc21644142380fa8b536436eb308f66875434c9f6ab4f9ea55bcda33a2e0042",
  "raster.js": "d98250f05916241554d9d2c44ebd22b0d63f09aba6601fe02b049c01d93cdaa9",
  "register.js": "e629ba18cbcc59a1444690259f21dfc86d6fceaebac5d16d0cd6bf4896128748",
  "separate.js": "879b11df833650feed38677f4d55b89a2cb2601f3b45a73134c4c165506ee667",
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
  assert.match(readFileSync(new URL("SOURCE.md", DIR), "utf8"), /db8f2612b0e3a68907b088fab468f4b92473077e/);
});
