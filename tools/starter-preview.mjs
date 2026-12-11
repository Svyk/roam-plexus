import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { newElement } from "../src/model/elements.js";
import { fnv1a } from "../src/model/hash.js";
import { instantiateItem } from "../src/model/library-tools.js";
import { commonBounds } from "../src/model/scene.js";
import {
  STARTER_LIBRARY_NAME,
  starterLibraryItems,
} from "../src/model/starter-library.js";

const DEFAULT_OUT = "/tmp/wo/plexus-042/starter.excalidraw";
const COLS = 6;
const CELL_W = 420;
const CELL_H = 340;
const PAD_X = 60;
const PAD_Y = 120;
const CAPTION_GAP = 16;
const CAPTION_FONT = 14;
const HAND_FONT = 5;

function seedFor(key) {
  return (parseInt(fnv1a(key), 16) & 0x7fffffff) || 1;
}

function captionEl(id, label, cx, topY, opts = {}) {
  const fontSize = opts.size ?? CAPTION_FONT;
  const w = Math.max(40, Math.ceil(label.length * fontSize * 0.58));
  const h = Math.ceil(fontSize * 1.25);
  return newElement("text", {
    x: Math.round((cx - w / 2) * 100) / 100,
    y: Math.round(topY * 100) / 100,
    width: w,
    height: h,
    text: label,
    originalText: label,
    fontSize,
    fontFamily: HAND_FONT,
    textAlign: "center",
    verticalAlign: "top",
    lineHeight: 1.25,
    containerId: null,
    autoResize: true,
    strokeColor: opts.color ?? "#495057",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    roughness: 0,
    seed: seedFor(`${id}:seed`),
    version: 1,
    versionNonce: seedFor(`${id}:nonce`),
    updated: 0,
  }, { newId: () => id });
}

export function buildPreviewScene() {
  const items = starterLibraryItems();
  const elements = [];
  let seq = 0;
  const nextId = () => `prev-${++seq}`;

  // Group items in presentation order so each category gets its own clean section band
  const groups = [];
  const byGroup = new Map();
  for (const item of items) {
    const groupName = item.name.split(" · ")[0];
    if (!byGroup.has(groupName)) {
      byGroup.set(groupName, []);
      groups.push(groupName);
    }
    byGroup.get(groupName).push(item);
  }

  // Page header
  const totalW = COLS * CELL_W;
  elements.push(captionEl(
    "prev-title",
    `${STARTER_LIBRARY_NAME} (${items.length} shapes)`,
    PAD_X + totalW / 2,
    30,
    { size: 32, color: "#1e1e1e" },
  ));

  let cursorY = PAD_Y;
  for (const groupName of groups) {
    const list = byGroup.get(groupName);
    const headerId = `prev-hdr-${fnv1a(groupName)}`;
    elements.push(newElement("text", {
      x: PAD_X,
      y: cursorY,
      width: Math.ceil(`${groupName} (${list.length})`.length * 22 * 0.58),
      height: Math.ceil(22 * 1.25),
      text: `${groupName} (${list.length})`,
      originalText: `${groupName} (${list.length})`,
      fontSize: 22,
      fontFamily: HAND_FONT,
      textAlign: "left",
      verticalAlign: "top",
      lineHeight: 1.25,
      containerId: null,
      autoResize: true,
      strokeColor: "#099268",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      roughness: 0,
      seed: seedFor(`${headerId}:seed`),
      version: 1,
      versionNonce: seedFor(`${headerId}:nonce`),
      updated: 0,
    }, { newId: () => headerId }));

    elements.push(newElement("line", {
      x: PAD_X,
      y: cursorY + 34,
      width: totalW - 40,
      height: 0,
      points: [[0, 0], [totalW - 40, 0]],
      strokeColor: "#ced4da",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      roughness: 1,
      seed: seedFor(`${headerId}:line:seed`),
      version: 1,
      versionNonce: seedFor(`${headerId}:line:nonce`),
      updated: 0,
    }, { newId: () => `${headerId}-line` }));

    cursorY += 60;
    const rows = Math.ceil(list.length / COLS);

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      const cx = PAD_X + col * CELL_W + CELL_W / 2;
      const cy = cursorY + row * CELL_H + (CELL_H - 56) / 2;
      const placed = instantiateItem(item, { x: cx, y: cy }, { newId: nextId, now: 0 });
      const b = commonBounds(placed);
      const captionY = b ? Math.max(b[3] + CAPTION_GAP, cursorY + row * CELL_H + CELL_H - 42) : cy + 80;
      elements.push(...placed);
      elements.push(captionEl(`prev-cap-${item.id}`, item.name, cx, captionY));
    }

    cursorY += rows * CELL_H + 56;
  }

  return {
    type: "excalidraw",
    version: 2,
    source: "roam-plexus",
    elements,
    appState: {
      gridSize: null,
      viewBackgroundColor: "#ffffff",
    },
    files: {},
  };
}

const outPath = resolve(process.argv[2] ?? DEFAULT_OUT);
await mkdir(dirname(outPath), { recursive: true });
const scene = buildPreviewScene();
await writeFile(outPath, `${JSON.stringify(scene, null, 2)}\n`, "utf8");
process.stdout.write(`Wrote ${scene.elements.length} elements to ${outPath}\n`);
