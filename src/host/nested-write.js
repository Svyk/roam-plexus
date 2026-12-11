// Writes a scene straight into a drawing block that is not open, so "Selection to new drawing" can put the shapes into
// the new drawing and leave a live nested drawing behind in one go. The scene is stored the way Roam keeps a drawing:
// on the block's props as the elements and the state, under the same key style the open drawing already uses.
// Everything is verified by reading the block back; any failure is thrown so the caller can leave the parent alone.
import { parseDrawingProps } from "../model/scene.js";

const VERIFY_STEPS = 20;
const VERIFY_MS = 50;
const liveCount = (els) => (Array.isArray(els) ? els.reduce((n, el) => n + (el && !el.isDeleted ? 1 : 0), 0) : 0);

// The key style of a props map: ":excalidraw/x" (colon), "excalidraw/x", or bare "x"; the colon style by default.
export function propsStyle(props) {
  const keys = props && typeof props === "object" ? Object.keys(props) : [];
  const hit = keys.find((k) => /elements-json$/.test(k));
  if (!hit) return { prefix: ":excalidraw/" };
  return { prefix: hit.slice(0, hit.length - "elements-json".length) };
}

// The props to write for a new drawing. `parentProps` (the props of a saved drawing, or null) supplies the key style and
// the version value. Elements and state go in as JSON strings, like Roam stores them.
export function buildSceneProps({ elements, appState = {}, parentProps = null, instanceId = null } = {}) {
  const list = Array.isArray(elements) ? elements.filter((el) => el && typeof el === "object") : [];
  const { prefix } = propsStyle(parentProps);
  const out = {
    [`${prefix}elements-json`]: JSON.stringify(list),
    [`${prefix}state-json`]: JSON.stringify(appState && typeof appState === "object" ? appState : {}),
  };
  if (parentProps && typeof parentProps === "object") {
    const version = Object.entries(parentProps).find(([k]) => /\/?version$/.test(k) && k.startsWith(prefix));
    if (version) out[version[0]] = version[1];
  }
  if (instanceId) out[`${prefix}instance-id`] = instanceId;
  return out;
}

// api: roamAlphaAPI (data.block.update). host: the Roam host (pullBlock, drawing, deleteBlock).
export function createNestedWriter({ api, host, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), instanceId = () => `plx${Math.random().toString(36).slice(2, 10)}` } = {}) {
  // write(uid, { elements, appState, parentUid }): resolves true when the block reads back with the same live count.
  async function write(uid, { elements, appState = {}, parentUid = null } = {}) {
    if (!uid || typeof api?.data?.block?.update !== "function") throw new Error("[plexus] cannot write a scene here");
    const list = (Array.isArray(elements) ? elements : []).filter((el) => el && !el.isDeleted);
    if (!list.length) throw new Error("[plexus] nothing to write");
    let parentProps = null;
    try { parentProps = parentUid ? host.pullBlock(parentUid)?.props ?? null : null; } catch { parentProps = null; }
    const props = buildSceneProps({ elements: list, appState, parentProps, instanceId: instanceId() });
    await api.data.block.update({ block: { uid, props } });
    for (let i = 0; i < VERIFY_STEPS; i += 1) {
      let saved = null;
      try { saved = host.pullBlock(uid)?.props ?? null; } catch { saved = null; }
      const parsed = saved ? parseDrawingProps(saved) : null;
      if (parsed && liveCount(parsed.elements) === list.length) return true;
      await sleep(VERIFY_MS);
    }
    throw new Error("[plexus] the new drawing did not save");
  }
  return { write };
}
