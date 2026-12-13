import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import { build, bundledPackages, extrasVersion, renderArtifacts, verifyGeneratedArtifacts } from "../build.mjs";
import { createPDF } from "../src/model/pdf-writer.js";
import { FakeDoc } from "./helpers-fake-dom.js";

const rootPath = fileURLToPath(new URL("../", import.meta.url));

// A copy of the checkout without .git, node_modules or deploy, so this test never races the main build test.
async function copyRepo() {
  const parent = await mkdtemp(resolve(tmpdir(), "plexus-extras-"));
  const dir = resolve(parent, "repository");
  await cp(rootPath, dir, { recursive: true, filter: (source) => ![".git", "node_modules", "deploy"].includes(basename(source)) });
  return { parent, dir };
}

test("renderArtifacts includes the extras bundle, its banner, readme and bundled licences", async () => {
  const out = await renderArtifacts(rootPath);
  const version = await extrasVersion(rootPath);
  assert.equal(version, "0.3.0");
  assert.ok(out.extras.javascript.startsWith(`/* Plexus Extras v${version} | MIT (+ bundled licences) | generated */`));
  assert.doesNotMatch(out.extras.javascript, /^import\s/m);
  assert.match(out.extras.javascript, /export\s*\{[\s\S]*default/);
  assert.doesNotMatch(out.javascript, /LiteAdaptor|mathjax-full\//, "Plexus itself stays free of MathJax");
  assert.match(out.extras.javascript, /LiteAdaptor/);
  assert.doesNotMatch(out.javascript, /pdfjs-dist|pdfjsWorker|GlobalWorkerOptions/, "Plexus itself stays free of pdf.js");
  assert.match(out.extras.javascript, /pdfjsWorker/);
  assert.equal(out.extras.readme, await readFile(resolve(rootPath, "extras/README.md"), "utf8"));
  assert.match(out.extras.licences, /^== mathjax-full 3\.2\.2 \(Apache-2\.0\) ==$/m);
  assert.match(out.extras.licences, /^== pdfjs-dist 4\.10\.38 \(Apache-2\.0\) ==$/m);
  assert.match(out.extras.licences, /Copyright \(c\) Mozilla Foundation/);
  assert.match(out.extras.licences, /Apache License/);
});

test("bundledPackages finds each package folder once, sorted, scoped names included", () => {
  const meta = { inputs: {
    "extras/src/extension.js": {},
    "node_modules/zeta/a.js": {}, "node_modules/zeta/b/c.js": {},
    "node_modules/@scope/pkg/x.js": {}, "node_modules/alpha/node_modules/beta/y.js": {},
  } };
  const list = bundledPackages(meta, "/r");
  assert.deepEqual(list.map((p) => p.name), ["@scope/pkg", "beta", "zeta"]);
  assert.equal(list.find((p) => p.name === "zeta").dir, "/r/node_modules/zeta");
  assert.equal(list.find((p) => p.name === "beta").dir, "/r/node_modules/alpha/node_modules/beta");
});

test("build writes deploy/extras and no root copy; verify catches extras drift", async () => {
  const { parent, dir } = await copyRepo();
  try {
    await build(dir);
    const js = await readFile(resolve(dir, "deploy/extras/extension.js"), "utf8");
    assert.match(js, /^\/\* Plexus Extras v0\.3\.0/);
    await readFile(resolve(dir, "deploy/extras/THIRD-PARTY-LICENSES.txt"), "utf8");
    assert.equal(await readFile(resolve(dir, "deploy/extras/README.md"), "utf8"), await readFile(resolve(dir, "extras/README.md"), "utf8"));
    await assert.rejects(readFile(resolve(dir, "extras/extension.js"), "utf8"));
    await verifyGeneratedArtifacts(dir);
    await writeFile(resolve(dir, "deploy/extras/extension.js"), "// stale\n", "utf8");
    await assert.rejects(verifyGeneratedArtifacts(dir), /deploy\/extras\/extension\.js is stale/);
    await build(dir);
    await unlink(resolve(dir, "deploy/extras/THIRD-PARTY-LICENSES.txt"));
    await assert.rejects(verifyGeneratedArtifacts(dir), /THIRD-PARTY-LICENSES\.txt is missing/);
    await build(dir);
    await writeFile(resolve(dir, "extras/src/version.js"), (await readFile(resolve(dir, "extras/src/version.js"), "utf8")).replace('"0.3.0"', '"0.3.1"'), "utf8");
    await assert.rejects(verifyGeneratedArtifacts(dir), /deploy\/extras\/extension\.js is stale/);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("the built extras bundle loads, sets window.PlexusExtras, renders, and unloads", async () => {
  const { parent, dir } = await copyRepo();
  const saved = { window: globalThis.window, document: globalThis.document };
  try {
    await build(dir);
    const events = [];
    class CustomEvent { constructor(type) { this.type = type; } }
    globalThis.window = { CustomEvent, dispatchEvent: (e) => { events.push(e.type); return true; } };
    globalThis.document = Object.assign(new FakeDoc(), { getElementsByTagName: () => [] });
    const mod = await import(pathToFileURL(resolve(dir, "deploy/extras/extension.js")).href);
    const values = {};
    await mod.default.onload({ extensionAPI: { settings: { get: (k) => values[k], set: (k, v) => { values[k] = v; }, panel: { create: () => {} } } } });
    const extras = globalThis.window.PlexusExtras;
    assert.deepEqual({ ...extras.versions }, { api: 1, extras: "0.3.0", tex: "3.2.2", pdf: "4.10.38" });
    assert.equal(typeof extras.features.pdf.isActive, "function");
    await assert.rejects(extras.inspectPdf(new Uint8Array([1])), (e) => e.code === "FEATURE_OFF");
    extras.features.pdf.enable("session");
    const svgPage = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#f00"/></svg>';
    const info = await extras.inspectPdf(createPDF([svgPage, svgPage], { pageSize: "A4", orientation: "portrait" }));
    assert.equal(info.numPages, 2);
    assert.deepEqual(info.pages[0], { page: 1, width: 595, height: 842 });
    await assert.rejects(extras.inspectPdf(new TextEncoder().encode("not a pdf")), (e) => e.code === "PDF_OPEN_FAILED");
    extras.features.tex.enable("session");
    const svg = await extras.tex2svg("\\frac{a}{b}");
    assert.match(svg, /^<svg/);
    assert.doesNotMatch(svg, /foreignObject|href/i);
    mod.default.onunload();
    assert.equal(globalThis.window.PlexusExtras, undefined);
    assert.deepEqual(events, ["plexus-extras-ready", "plexus-extras-gone"]);
  } finally {
    globalThis.window = saved.window;
    globalThis.document = saved.document;
    await rm(parent, { recursive: true, force: true });
  }
});
