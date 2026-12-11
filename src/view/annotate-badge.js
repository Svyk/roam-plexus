// The "Annotated" badge on images in Roam blocks that have an annotation drawing under them. Hovering the badge previews
// the annotated picture; clicking it switches that image between the original and the annotated render for this
// session (the block text is never changed). Roam's own image viewer reads the picture's current source, so it shows
// the annotated version while the switch is on.
//
// Cost: no observer. Images are checked when the pack starts, when a drawing closes (refresh), and when the pointer
// first enters an image. Nothing runs on other events.
import { annotationsOf, badgeFor, readMetaChildren } from "../model/annotate-tools.js";

const IMG_SELECTOR = "img.rm-inline-img";
const BLOCK_SELECTOR = '[id^="block-input-"]';
const SCAN_CAP = 200;
const MEMO_MS = 1500;
const PREVIEW_WIDTH = 480;
const KEY = "data-plexus-annot";

export function installAnnotateBadges({ doc, host, thumbnail, toast = () => {}, now = () => Date.now(), createUrl, revokeUrl } = {}) {
  const win = doc?.defaultView ?? null;
  const makeUrl = createUrl ?? ((blob) => win?.URL?.createObjectURL?.(blob) ?? globalThis.URL.createObjectURL(blob));
  const dropUrl = revokeUrl ?? ((url) => { try { (win?.URL ?? globalThis.URL).revokeObjectURL(url); } catch { /* gone */ } });
  const memo = new Map();
  const shown = new Map();
  const urls = new Map();
  const swapped = new Map();
  const badges = new Set();
  const restored = new Set();
  let context = null;
  let preview = null;
  let disposed = false;

  const blockEl = (img) => img?.closest?.(BLOCK_SELECTOR) ?? null;
  const uidOf = (img) => {
    let uid = null;
    try { uid = host?.blockUidFromNode?.(img) ?? null; } catch { uid = null; }
    return uid;
  };
  const indexOf = (img, block) => {
    const own = Array.from(block?.querySelectorAll?.(IMG_SELECTOR) ?? []).filter((n) => blockEl(n) === block);
    const at = own.indexOf(img);
    return at < 0 ? null : at;
  };

  const annotationsFor = (uid) => {
    const t = now();
    const hit = memo.get(uid);
    if (hit && t - hit.t < MEMO_MS) return hit.list;
    let list = [];
    try {
      const pull = (u) => host.pullBlock(u);
      list = annotationsOf(pull(uid)?.children ?? [], (u) => readMetaChildren(pull, u));
    } catch { list = []; }
    memo.set(uid, { t, list });
    if (memo.size > 100) memo.delete(memo.keys().next().value);
    return list;
  };

  const urlFor = async (drawingUid) => {
    if (urls.has(drawingUid)) return urls.get(drawingUid);
    let blob = null;
    try { blob = await thumbnail?.(drawingUid, { maxWidth: PREVIEW_WIDTH * 2, render: true }); } catch { blob = null; }
    const url = blob ? makeUrl(blob) : null;
    if (url) urls.set(drawingUid, url);
    return url;
  };

  const closePreview = () => {
    preview?.remove?.();
    preview = null;
  };

  const showPreview = async (badge, drawingUid) => {
    closePreview();
    const url = await urlFor(drawingUid);
    if (!url || disposed || !badge.isConnected) return;
    const box = doc.createElement("div");
    box.className = "plexus-portal plexus-annot-preview";
    const pic = doc.createElement("img");
    pic.setAttribute("src", url);
    pic.setAttribute("alt", "Annotated picture");
    box.append(pic);
    const rect = badge.getBoundingClientRect?.();
    if (rect) {
      box.style.left = `${Math.max(8, rect.left)}px`;
      box.style.top = `${rect.bottom + 4}px`;
    }
    doc.body.append(box);
    preview = box;
  };

  const sync = (img, badge, key, drawingUid) => {
    const on = shown.get(key) === true;
    badge.textContent = "Annotated";
    badge.className = on ? "plexus-annot-badge plexus-annot-on" : "plexus-annot-badge";
    badge.setAttribute("aria-pressed", on ? "true" : "false");
    badge.setAttribute("title", on ? "Showing the annotated picture. Click for the original" : "Showing the original picture. Click for the annotated one");
    if (on) {
      urlFor(drawingUid).then((url) => {
        if (!url || disposed || !img.isConnected || shown.get(key) !== true) return;
        if (!swapped.has(img)) swapped.set(img, img.getAttribute("src"));
        img.setAttribute("src", url);
        img.setAttribute("data-plexus-annotated", "1");
      });
    } else if (swapped.has(img)) {
      img.setAttribute("src", swapped.get(img));
      swapped.delete(img);
      img.removeAttribute("data-plexus-annotated");
    }
  };

  const place = (img, badge) => {
    const parent = img.parentNode;
    try {
      const view = doc.defaultView;
      if (parent && view?.getComputedStyle?.(parent)?.position === "static") {
        parent.style.position = "relative";
        parent.setAttribute("data-plexus-rel", "1");
      }
    } catch { /* the badge still shows in flow */ }
    badge.style.left = `${(img.offsetLeft || 0) + 6}px`;
    badge.style.top = `${(img.offsetTop || 0) + 6}px`;
  };

  // Puts the badge on one image when its block has an annotation for it. Returns true when a badge is there.
  function attach(img) {
    if (disposed || !img?.isConnected) return false;
    const block = blockEl(img);
    const uid = uidOf(img);
    if (!block || !uid) return false;
    const at = indexOf(img, block);
    if (at == null) return false;
    const info = badgeFor(annotationsFor(uid), at);
    const next = img.nextSibling;
    const existing = next?.getAttribute?.(KEY) != null ? next : null;
    if (!info) {
      if (existing) { badges.delete(existing); existing.remove(); }
      return false;
    }
    const key = `${uid}:${at}`;
    if (existing && existing.getAttribute(KEY) === `${info.uid}`) { sync(img, existing, key, info.uid); return true; }
    if (existing) { badges.delete(existing); existing.remove(); }
    const badge = doc.createElement("button");
    badge.type = "button";
    badge.className = "plexus-annot-badge";
    badge.setAttribute(KEY, `${info.uid}`);
    badge.addEventListener("mouseenter", () => { void showPreview(badge, info.uid); });
    badge.addEventListener("mouseleave", closePreview);
    badge.addEventListener("click", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      closePreview();
      shown.set(key, shown.get(key) !== true);
      sync(img, badge, key, info.uid);
    });
    img.after(badge);
    badges.add(badge);
    place(img, badge);
    sync(img, badge, key, info.uid);
    return true;
  }

  // Checks every image Roam shows now (at most SCAN_CAP). Call after a drawing closes or the page changed.
  function scan(root = doc) {
    if (disposed) return 0;
    memo.clear();
    for (const [img, src] of swapped) {
      try { img.setAttribute("src", src); img.removeAttribute("data-plexus-annotated"); } catch { /* gone */ }
    }
    swapped.clear();
    urls.forEach((url) => dropUrl(url));
    urls.clear();
    let n = 0;
    for (const img of Array.from(root?.querySelectorAll?.(IMG_SELECTOR) ?? []).slice(0, SCAN_CAP)) {
      if (attach(img)) n += 1;
    }
    return n;
  }

  const onOver = (event) => {
    const t = event?.target;
    if (!t || t.tagName !== "IMG" || !t.classList?.contains("rm-inline-img")) return;
    if (t.nextSibling?.getAttribute?.(KEY) != null) return;
    attach(t);
  };
  const onContext = (event) => {
    const t = event?.target;
    if (!t || t.tagName !== "IMG" || !t.classList?.contains("rm-inline-img")) { context = null; return; }
    const block = blockEl(t);
    const uid = uidOf(t);
    const at = block && uid ? indexOf(t, block) : null;
    context = uid && at != null ? { blockUid: uid, index: at } : null;
  };
  doc.addEventListener("pointerover", onOver, { capture: true, passive: true });
  doc.addEventListener("contextmenu", onContext, { capture: true, passive: true });
  scan();

  return {
    scan,
    // The image last right-clicked: { blockUid, index } or null.
    contextImage: () => context,
    dispose() {
      if (disposed) return;
      disposed = true;
      doc.removeEventListener("pointerover", onOver, { capture: true, passive: true });
      doc.removeEventListener("contextmenu", onContext, { capture: true, passive: true });
      closePreview();
      for (const [img, src] of swapped) {
        try { img.setAttribute("src", src); img.removeAttribute("data-plexus-annotated"); } catch { /* gone */ }
      }
      swapped.clear();
      for (const badge of badges) badge.remove?.();
      badges.clear();
      for (const node of Array.from(doc.querySelectorAll?.("[data-plexus-rel]") ?? [])) {
        if (restored.has(node)) continue;
        restored.add(node);
        node.style.position = "";
        node.removeAttribute("data-plexus-rel");
      }
      urls.forEach((url) => dropUrl(url));
      urls.clear();
      memo.clear();
      shown.clear();
    },
  };
}
