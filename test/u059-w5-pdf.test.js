import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";

import {
  PAGE_SIZES, base64ToBytes, createPDF, getPagePDFDimensions, inspectPDF, jpegInfo, parsePathData, parseSvgTree, parseTransform, pngInfo, svgViewBox,
} from "../src/model/pdf-writer.js";

const text = (bytes) => new TextDecoder("latin1").decode(bytes);

// A real PNG: 8-bit, colour type 2 (RGB) or 6 (RGBA), filter 0 on every row, deflated with zlib.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function makePng(width, height, { colorType = 2, interlace = 0 } = {}) {
  const ch = colorType === 6 ? 4 : 3;
  const raw = new Uint8Array(height * (1 + width * ch));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw[y * (1 + width * ch) + 1 + x * ch] = 200;
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = colorType; ihdr[12] = interlace;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
// The markers a baseline JPEG needs for its size: SOI, SOF0 (3 components), EOI.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  0xff, 0xc0, 0, 17, 8, 0, 6, 0, 8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const b64 = (bytes) => Buffer.from(bytes).toString("base64");

function checkFile(bytes, pages) {
  const info = inspectPDF(bytes);
  assert.equal(info.version, "1.4");
  assert.equal(info.pageCount, pages);
  assert.equal(info.xrefOk, true, "startxref points at the xref table");
  assert.equal(info.offsetsOk, true, "every xref offset points at its object");
  assert.equal(info.endsWithEof, true);
  return info;
}

test("getPagePDFDimensions: named sizes, orientation, custom units and margins", () => {
  assert.deepEqual(getPagePDFDimensions("A4", "portrait", 0), { width: 595.28, height: 841.89, contentWidth: 595.28, contentHeight: 841.89, margin: 0, orientation: "portrait" });
  const land = getPagePDFDimensions("a4");
  assert.equal(land.width, 841.89);
  assert.equal(land.orientation, "landscape");
  assert.equal(land.margin, 20);
  assert.equal(land.contentWidth, 801.89);
  assert.equal(getPagePDFDimensions("Letter", "portrait").width, 612);
  const mm = getPagePDFDimensions({ width: 100, height: 50, unit: "mm" }, undefined, 0);
  assert.equal(mm.width, 283.46);
  assert.equal(mm.height, 141.73);
  assert.equal(getPagePDFDimensions({ width: 2, height: 1, unit: "in" }, "portrait", 0).height, 144);
  assert.throws(() => getPagePDFDimensions("B9"), /Unknown page size B9/);
  assert.ok(Object.keys(PAGE_SIZES).includes("LETTER"));
});

test("an SVG page: MediaBox, fonts, paths, opacity and a title", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
    <rect x="10" y="10" width="80" height="40" rx="4" fill="#ff0000" stroke="#000" stroke-width="2" opacity="0.5"/>
    <path d="M10 90 L60 60 A20 20 0 0 1 100 60 Q120 40 140 60 Z" fill="none" stroke="#1971c2"/>
    <g transform="translate(5,5) scale(2)"><circle cx="70" cy="20" r="5" fill="rgb(0,128,0)"/></g>
    <text x="20" y="80" font-family="Virgil, Segoe UI Emoji" font-size="16" fill="#333">Hello (PDF) \\ é</text>
    <text x="20" y="95" font-family="Cascadia, monospace" font-weight="bold">code</text>
  </svg>`;
  const bytes = createPDF([svg], { pageSize: "A5", orientation: "landscape", title: "Plexus test" });
  const info = checkFile(bytes, 1);
  assert.deepEqual(info.mediaBoxes[0].map(Math.round), [0, 0, 595, 420]);
  const t = text(bytes);
  assert.match(t, /\/BaseFont \/Helvetica /);
  assert.match(t, /\/ExtGState/);
  assert.match(t, /\/Title \(Plexus test\)/);
  assert.match(t, /Hello \\\(PDF\\\) \\\\ \xe9/);
  assert.match(t, / c\n/, "arcs and curves become cubic curves");
});

test("auto page size follows each page; several pages keep one exact xref", () => {
  const a = '<svg width="300" height="120"><rect width="300" height="120" fill="#eee"/></svg>';
  const b = '<svg viewBox="0 0 50 400"><rect width="50" height="400" fill="#ccc"/></svg>';
  const info = checkFile(createPDF([a, b], { pageSize: "auto", margin: 10 }), 2);
  // SVG and picture sizes are CSS pixels: 0.75 points each.
  assert.deepEqual(info.mediaBoxes[0], [0, 0, 245, 110]);
  assert.deepEqual(info.mediaBoxes[1], [0, 0, 57.5, 320]);
});

test("PNG and JPEG pages embed as images (FlateDecode with a predictor, DCTDecode)", () => {
  const png = makePng(4, 3);
  assert.deepEqual({ ...pngInfo(png), idat: undefined, palette: undefined }, { width: 4, height: 3, bitDepth: 8, colorType: 2, interlace: 0, idat: undefined, palette: undefined });
  assert.deepEqual(jpegInfo(JPEG), { width: 8, height: 6, components: 3 });
  const bytes = createPDF([{ pngBytes: png }, { jpegBytes: JPEG }], { pageSize: "auto", margin: 0 });
  const info = checkFile(bytes, 2);
  assert.deepEqual(info.mediaBoxes[0], [0, 0, 3, 2.25]);
  assert.deepEqual(info.mediaBoxes[1], [0, 0, 6, 4.5]);
  const t = text(bytes);
  assert.match(t, /\/Filter \/FlateDecode \/DecodeParms << \/Predictor 15 \/Colors 3 \/BitsPerComponent 8 \/Columns 4 >>/);
  assert.match(t, /\/Filter \/DCTDecode/);
});

test("a PNG with transparency is refused with a clear message", () => {
  assert.throws(() => createPDF([{ pngBytes: makePng(2, 2, { colorType: 6 }) }]), /transparency/);
});

test("pictures inside an SVG (data URLs, symbols reached by use) embed; anything else is a grey box and a warning", () => {
  const png = makePng(2, 2);
  const svg = `<svg width="100" height="100" xmlns:xlink="http://www.w3.org/1999/xlink">
    <defs><symbol id="image-f1" viewBox="0 0 2 2"><image width="100%" height="100%" href="data:image/png;base64,${b64(png)}"/></symbol></defs>
    <use href="#image-f1" x="10" y="10" width="40" height="40"/>
    <image x="50" y="50" width="20" height="20" xlink:href="data:image/jpeg;base64,${b64(JPEG)}"/>
    <image x="0" y="0" width="5" height="5" href="https://example.com/x.png"/>
  </svg>`;
  const warnings = [];
  const bytes = createPDF([svg], { onWarning: (w) => warnings.push(w) });
  checkFile(bytes, 1);
  const t = text(bytes);
  assert.equal((t.match(/\/Subtype \/Image/g) || []).length, 2);
  assert.match(t, /1 0 0 1 10 10 cm\n20 0 0 20 0 0 cm\nq\n2 0 0 -2 0 2 cm\n\/Im1 Do/, "the symbol picture is drawn at the use size");
  assert.ok(warnings.some((w) => /grey box/.test(w)));
});

test("rgb pages, a page background, fit and fixed scale, alignment", () => {
  const rgb = new Uint8Array(2 * 2 * 3).fill(128);
  const bytes = createPDF([{ rgb, width: 2, height: 2, background: "#ffffff" }], { pageSize: "A6", scale: 2, alignment: "top-left", margin: 10 });
  checkFile(bytes, 1);
  assert.match(text(bytes), /\/ColorSpace \/DeviceRGB \/BitsPerComponent 8/);
  assert.throws(() => createPDF(["<svg/>"], { alignment: "middle" }), /alignment/);
  assert.throws(() => createPDF(["<svg/>"], { scale: -1 }), /scale/);
  assert.throws(() => createPDF([]), /at least one page/);
});

test("SVG helpers: tree, viewBox, transforms, path data, base64", () => {
  const tree = parseSvgTree('<svg viewBox="0 0 10 20"><!-- c --><g id="a"><rect width="1"/></g><text>a &amp; b &#233;</text></svg>');
  const svgNode = tree.children[0];
  assert.equal(svgNode.name, "svg");
  assert.equal(svgNode.attrs.viewbox, "0 0 10 20");
  assert.equal(svgNode.children[0].attrs.id, "a");
  assert.equal(svgNode.children.length, 2, "the comment is dropped");
  assert.deepEqual(svgViewBox('<svg viewBox="0 0 10 20"/>'), { x: 0, y: 0, width: 10, height: 20 });
  assert.deepEqual(parseTransform("translate(10 20)"), [1, 0, 0, 1, 10, 20]);
  const m = parseTransform("rotate(90)");
  assert.ok(Math.abs(m[0]) < 1e-9 && Math.abs(m[1] - 1) < 1e-9);
  const cmds = parsePathData("M0 0h10v10H0zm5 5a2 2 0 1 0 4 0");
  assert.equal(cmds[0][0], "M");
  assert.ok(cmds.some((c) => c[0] === "C"), "arcs become curves");
  assert.deepEqual([...base64ToBytes("AQID")], [1, 2, 3]);
});

test("inspectPDF catches a broken offset", () => {
  const bytes = createPDF(['<svg width="10" height="10"/>']);
  const broken = new Uint8Array(bytes.length + 1);
  broken.set(bytes.subarray(0, 20));
  broken[20] = 0x20;
  broken.set(bytes.subarray(20), 21);
  assert.equal(inspectPDF(broken).offsetsOk, false);
});
