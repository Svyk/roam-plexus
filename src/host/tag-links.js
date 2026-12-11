// Keeps one attribute block under a drawing block, `Plexus tags:: [[Page]] ...`, so the Roam pages named by the hidden
// tags of the drawing link back to it. Roam writes the text of a drawing into its block string but knows nothing of
// customData, so the tags need a block of their own. The block has a uid made from the drawing's uid, is created only
// by an explicit command, and is only ever updated or removed while its text still starts with "Plexus tags::"; a block
// the user rewrote into something else is left alone.
import { fnv1a } from "../model/hash.js";
import { isTagLinkString, tagLinkString } from "../model/tag-tools.js";
import { lockName, withLock } from "./locks.js";

const PULL = "[:block/uid :block/string]";

export const tagLinkUid = (drawingUid, hashFn = fnv1a) => `t${hashFn(drawingUid)}`;

// sync(drawingUid, pages) -> { action: "created" | "updated" | "removed" | "same" | "skipped", uid }.
// pages are Roam page titles (tagPages(elements)); an empty list removes the block this module made.
export function createTagLinks({ api = globalThis.roamAlphaAPI, hashFn = fnv1a, withLockFn = withLock } = {}) {
  const pull = (uid) => {
    const raw = api.data.pull(PULL, [":block/uid", uid]);
    return raw && raw[":block/uid"] ? { uid: raw[":block/uid"], string: raw[":block/string"] ?? "" } : null;
  };

  async function run(drawingUid, pages) {
    const uid = tagLinkUid(drawingUid, hashFn);
    const want = tagLinkString(pages);
    const found = pull(uid);
    if (found && !isTagLinkString(found.string)) return { action: "skipped", uid };
    if (!want) {
      if (!found) return { action: "same", uid };
      await api.data.block.delete({ block: { uid } });
      return { action: "removed", uid };
    }
    if (found) {
      if (found.string === want) return { action: "same", uid };
      await api.data.block.update({ block: { uid, string: want } });
      return { action: "updated", uid };
    }
    if (!pull(drawingUid)) return { action: "skipped", uid };
    await api.data.block.create({ location: { "parent-uid": drawingUid, order: "last" }, block: { uid, string: want } });
    return { action: "created", uid };
  }

  async function sync(drawingUid, pages) {
    if (!drawingUid) return { action: "skipped", uid: null };
    const graph = api.graph?.name ?? "";
    const got = await withLockFn(lockName(graph, `tags:${drawingUid}`), () => run(drawingUid, pages));
    return got.acquired ? got.value : { action: "skipped", uid: tagLinkUid(drawingUid, hashFn) };
  }

  return { sync };
}
