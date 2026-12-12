import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { createAgentTools } from "../src/agent-tools.js";
import { sendRegionToPage } from "../src/host/send-region.js";
import { alreadySent, normaliseVerb, sendRegionString } from "../src/model/region-send.js";
import { serializeRegion } from "../src/model/region.js";

const REGION = "reg000001";
const DAY = new Date(2026, 11, 12);
const regionString = serializeRegion({ kind: "cframe", drawingUid: "drw000001", frameId: "f1", caption: "Cap" });

function fakeHost({ pages = {}, blocks = {} } = {}) {
  const store = { [REGION]: { uid: REGION, string: regionString, children: [] }, ...blocks };
  const titles = { ...pages };
  const created = [];
  let n = 0;
  const host = {
    graphName: () => "g",
    pullBlock: (uid) => store[uid] ?? null,
    pageUidByTitle: (t) => titles[t] ?? null,
    ensurePage: async (t) => { const uid = `page${String(++n).padStart(5, "0")}`; titles[t] = uid; store[uid] = { uid, string: "", children: [] }; created.push(["page", t]); return uid; },
    createBlock: async ({ parentUid, order, string }) => {
      const uid = `blk${String(++n).padStart(6, "0")}`;
      store[uid] = { uid, string, children: [] };
      store[parentUid].children.push({ uid, string, order: store[parentUid].children.length });
      created.push(["block", parentUid, order, string]);
      return uid;
    },
  };
  return { host, store, created };
}

test("normaliseVerb trims, strips trailing ::, collapses spaces, caps at 40, refuses markup", () => {
  assert.equal(normaliseVerb("  supports  "), "supports");
  assert.equal(normaliseVerb("supports::"), "supports");
  assert.equal(normaliseVerb("  is   part  of ::  "), "is part of");
  assert.equal(normaliseVerb("x".repeat(60)).length, 40);
  assert.equal(normaliseVerb(""), "");
  assert.equal(normaliseVerb(undefined), "");
  for (const bad of ["a [[b]]", "a]]", "((x))", "a))", "#tag", "a\nb"]) assert.equal(normaliseVerb(bad), null, bad);
});

test("sendRegionString has a verb form and a plain form, both with the date link", () => {
  assert.equal(sendRegionString({ regionUid: REGION, verb: "supports", date: DAY }), `supports:: ((${REGION})) [[December 12th, 2026]]`);
  assert.equal(sendRegionString({ regionUid: REGION, date: DAY }), `((${REGION})) [[December 12th, 2026]]`);
});

test("alreadySent matches the region with the same verb only", () => {
  const kids = [{ string: `supports:: ((${REGION})) [[December 1st, 2026]]` }, { string: "other" }];
  assert.equal(alreadySent(kids, REGION, "supports"), true);
  assert.equal(alreadySent(kids, REGION, "Supports"), true);
  assert.equal(alreadySent(kids, REGION, ""), false);
  assert.equal(alreadySent(kids, REGION, "refutes"), false);
  assert.equal(alreadySent([{ string: `((${REGION})) [[X]]` }], REGION, ""), true);
});

test("send with a verb writes one child at the bottom of an existing page", async () => {
  const { host, created } = fakeHost({ pages: { Findings: "page0000a" }, blocks: { page0000a: { uid: "page0000a", string: "", children: [{ uid: "old", string: "x", order: 0 }] } } });
  const out = await sendRegionToPage(host, { regionUid: REGION, page: " Findings ", verb: "supports::", now: () => DAY });
  assert.equal(out.ok, true);
  assert.equal(out.created, false);
  assert.deepEqual(created, [["block", "page0000a", "last", `supports:: ((${REGION})) [[December 12th, 2026]]`]]);
});

test("send without a verb writes the plain ref with the date", async () => {
  const { host, created } = fakeHost({ pages: { Findings: "page0000a" }, blocks: { page0000a: { uid: "page0000a", string: "", children: [] } } });
  const out = await sendRegionToPage(host, { regionUid: REGION, page: "Findings", now: () => DAY });
  assert.equal(out.ok, true);
  assert.equal(created[0][3], `((${REGION})) [[December 12th, 2026]]`);
});

test("a new page is made first", async () => {
  const { host, created } = fakeHost();
  const out = await sendRegionToPage(host, { regionUid: REGION, page: "Brand new", verb: "", now: () => DAY });
  assert.equal(out.ok, true);
  assert.equal(out.created, true);
  assert.deepEqual(created.map((c) => c[0]), ["page", "block"]);
  assert.equal(out.page, "Brand new");
  assert.ok(out.pageUid && out.blockUid);
});

test("a bad verb or page title writes nothing", async () => {
  const { host, created } = fakeHost();
  assert.equal((await sendRegionToPage(host, { regionUid: REGION, page: "P", verb: "a [[b]]" })).code, "BAD_INPUT");
  assert.equal((await sendRegionToPage(host, { regionUid: REGION, page: "" })).code, "BAD_INPUT");
  assert.equal((await sendRegionToPage(host, { regionUid: REGION, page: "a [[b]]" })).code, "BAD_INPUT");
  assert.deepEqual(created, []);
});

test("a block that is not a supported region is refused", async () => {
  const { host, created } = fakeHost({ blocks: { plain0001: { uid: "plain0001", string: "just text", children: [] } } });
  const out = await sendRegionToPage(host, { regionUid: "plain0001", page: "P" });
  assert.equal(out.ok, false);
  assert.equal(out.message, "Pick a region first");
  assert.equal((await sendRegionToPage(host, { regionUid: "nothere01", page: "P" })).ok, false);
  assert.deepEqual(created, []);
});

test("sending twice with the same verb adds nothing the second time; another verb is a new block", async () => {
  const { host, created } = fakeHost({ pages: { P: "page0000a" }, blocks: { page0000a: { uid: "page0000a", string: "", children: [] } } });
  assert.equal((await sendRegionToPage(host, { regionUid: REGION, page: "P", verb: "supports", now: () => DAY })).ok, true);
  const again = await sendRegionToPage(host, { regionUid: REGION, page: "P", verb: "supports", now: () => DAY });
  assert.equal(again.ok, false);
  assert.equal(again.code, "EXISTS");
  assert.equal(again.message, "Already on that page");
  assert.equal(created.length, 1);
  assert.equal((await sendRegionToPage(host, { regionUid: REGION, page: "P", verb: "refutes", now: () => DAY })).ok, true);
  assert.equal(created.length, 2);
});

function makeActions({ askAnswer, host }) {
  const toasts = [];
  const asked = [];
  const actions = createActions({
    host, native: { activeEditor: () => null }, cache: {}, cold: {},
    toaster: { show: (m, o) => toasts.push([m, o]) },
    spotlight: () => {}, getSettings: () => ({}), doc: {}, clipboard: {},
    askForm: async (spec) => { asked.push(spec); return askAnswer; },
  });
  return { actions, toasts, asked };
}

test("the action asks for page and relation, then writes (scripted form answer)", async () => {
  const { host, created } = fakeHost({ pages: { Findings: "page0000a" }, blocks: { page0000a: { uid: "page0000a", string: "", children: [] } } });
  const { actions, toasts, asked } = makeActions({ host, askAnswer: { page: "Findings", verb: "supports" } });
  const out = await actions.sendRegionToPage(REGION);
  assert.equal(out.ok, true);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].fields.map((f) => f.key), ["page", "verb"]);
  assert.match(created[0][3], new RegExp(`^supports:: \\(\\(${REGION}\\)\\) \\[\\[[A-Z][a-z]+ \\d+(st|nd|rd|th), \\d{4}\\]\\]$`));
  assert.equal(toasts.at(-1)[0], "Sent to page");
});

test("the action toasts for a non-region, a cancelled form and a duplicate", async () => {
  const { host, created } = fakeHost({ blocks: { plain0001: { uid: "plain0001", string: "text", children: [] } } });
  const bad = makeActions({ host, askAnswer: { page: "P" } });
  assert.equal(await bad.actions.sendRegionToPage("plain0001"), null);
  assert.equal(bad.toasts.at(-1)[0], "Pick a region first");
  assert.equal(bad.asked.length, 0);
  const cancelled = makeActions({ host, askAnswer: null });
  assert.equal(await cancelled.actions.sendRegionToPage(REGION), null);
  assert.deepEqual(created, []);
  const dup = makeActions({ host, askAnswer: { page: "P", verb: "v" } });
  assert.ok(await dup.actions.sendRegionToPage(REGION));
  assert.equal(await dup.actions.sendRegionToPage(REGION), null);
  assert.equal(dup.toasts.at(-1)[0], "Already on that page");
});

test("px_send_region sends, refuses bad input, and reports a duplicate", async () => {
  const { host, created } = fakeHost();
  const tool = createAgentTools({ host, publicApi: {}, api: {}, scenes: { activeApp: () => null, activeUid: () => null }, guard: {}, native: {} }).find((t) => t.name === "px_send_region");
  assert.ok(tool && tool.readOnly === false && tool.description.length <= 200);
  const ok = await tool.execute({ regionUid: REGION, page: "Findings", verb: "supports" });
  assert.equal(ok.ok, true);
  assert.equal(ok.page, "Findings");
  assert.ok(ok.pageUid && ok.blockUid);
  assert.equal((await tool.execute({ regionUid: REGION, page: "Findings", verb: "supports" })).code, "ALREADY_EXISTS");
  assert.equal((await tool.execute({ page: "x" })).code, "BAD_INPUT");
  assert.equal((await tool.execute({ regionUid: REGION, page: "x", verb: "a [[b]]" })).code, "BAD_INPUT");
  assert.equal((await tool.execute({ regionUid: "nothere01", page: "x" })).code, "NOT_FOUND");
  assert.equal(created.filter((c) => c[0] === "block").length, 1);
});
