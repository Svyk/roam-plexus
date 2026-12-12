// Sends a region to a page: one child block at the bottom of the page that shows the crop and puts the page in the
// region's linked references. Writes only when called; takes the same lock as the other relation writes.
import { parseRegion } from "../model/region.js";
import { alreadySent, normaliseVerb, sendRegionString } from "../model/region-send.js";
import { lockName, withLock } from "./locks.js";

const fail = (code, message) => ({ ok: false, code, message });

/** Result: { ok: true, page, pageUid, blockUid, created } or { ok: false, code: BAD_INPUT | NOT_FOUND | EXISTS | FAILED, message }. */
export async function sendRegionToPage(host, { regionUid, page, verb, now = () => new Date() } = {}) {
  const block = regionUid ? host.pullBlock(regionUid) : null;
  const region = block ? parseRegion(block.string) : null;
  if (!region || !region.supported) return fail("NOT_FOUND", "Pick a region first");
  const title = String(page ?? "").trim();
  if (!title) return fail("BAD_INPUT", "Enter a page title");
  if (/\[\[|\]\]|\(\(|\)\)|[\r\n]/.test(title)) return fail("BAD_INPUT", "A page title cannot contain brackets");
  const word = normaliseVerb(verb);
  if (word == null) return fail("BAD_INPUT", "That relation word is not allowed");
  const string = sendRegionString({ regionUid, verb: word, date: now() });
  if (!string) return fail("FAILED", "Could not build the block");
  try {
    const held = await withLock(lockName(host.graphName?.(), `send:${title}`), async () => {
      let pageUid = host.pageUidByTitle(title);
      const created = !pageUid;
      if (created) pageUid = await host.ensurePage(title);
      const existing = created ? null : host.pullBlock(pageUid);
      if (existing && alreadySent(existing.children, regionUid, word)) return fail("EXISTS", "Already on that page");
      const blockUid = await host.createBlock({ parentUid: pageUid, order: "last", string });
      return { ok: true, page: title, pageUid, blockUid, created };
    });
    if (!held?.acquired) return fail("FAILED", "Could not send the region");
    return held.value;
  } catch (error) {
    console.warn("[plexus] send region failed", error);
    return fail("FAILED", "Could not send the region");
  }
}
