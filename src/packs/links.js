// Link commands: set, remove, open, copy, select and list the links on shapes. Pure logic lives in src/model/link-tools.js.
import { replaceById } from "../model/elements.js";
import { relationField, storeRelation } from "../host/link-relation.js";
import { rawText } from "../model/raw-text.js";
import { DEFAULT_PAD, parseRegion, serializeRegion } from "../model/region.js";
import { elementsAtPoint } from "../model/hit-tools.js";
import { viewportToScene } from "../model/scene.js";
import { backOf } from "../model/flip-card.js";
import { groupUses, targetsFor, USES_CAP } from "../model/where-used.js";
import { openWhereUsed } from "../view/where-used.js";
import { regionLabel, drawingTitleOf, imageAltAt, isImageKind } from "../model/label.js";
import {
  aliasPatches, aliasedReferenceLines, canCarry, carriersByLink, classifyLink, cleanAlias, firstReference, hasLink, linkAliasOf, linkPatches,
  listRows, normaliseBlock, normalisePage, normaliseUrl, pageLinkText, readableTargets, revealPatch, splitAliasInput, targetsOf, textOfShape,
} from "../model/link-tools.js";

export const id = "links";
export const group = "Links";

const CANVAS = "canvas.excalidraw__canvas.interactive";

const last = new Map();

// Of the shapes under a click, the one meant: a shape before the frame around it, and the smallest when they overlap
// (clicking inside a hollow box should not pick the bigger box or frame that contains it).
export function preferShape(hits) {
  const list = (hits ?? []).filter(Boolean);
  if (!list.length) return null;
  const shapes = list.filter((el) => el.type !== "frame" && el.type !== "magicframe");
  const pool = shapes.length ? shapes : list;
  const area = (el) => Math.abs((el.width || 0) * (el.height || 0));
  return pool.reduce((best, el) => (area(el) < area(best) ? el : best), pool[0]);
}

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const clipboardText = async () => {
    if (env.scripted?.()) return "";
    try { return String((await env.win?.navigator?.clipboard?.readText?.()) ?? ""); } catch { return ""; }
  };

  // Selected shapes that can carry a link, or null after a toast.
  const targets = (ed, { writes = true } = {}) => {
    const selection = env.selected(ed.app);
    if (writes) {
      const found = targetsOf(env.all(ed.app), selection);
      if (!found.targets.length) {
        env.toast(found.locked ? "Those shapes are locked" : "Select a shape first");
        return null;
      }
      return found;
    }
    const list = readableTargets(env.all(ed.app), selection);
    if (!list.length) { env.toast("Select a shape first"); return null; }
    return { targets: list, locked: 0 };
  };

  const write = (ed, label, found, link, done) => {
    const ids = found.targets.map((el) => el.id);
    const preview = linkPatches(env.all(ed.app), ids, link);
    if (!preview.size) return env.toast(link == null ? "No links on the selection" : "Those shapes already have that link");
    const ok = env.apply(ed, label, (current) => replaceById(current, linkPatches(current, ids, link)), { select: [...preview.keys()] });
    if (ok === false) return;
    env.toast(`${done(preview.size)}${found.locked ? `, ${found.locked} locked skipped` : ""}`);
  };

  const setLink = (spec) => async () => {
    const ed = env.need();
    if (!ed) return;
    const found = targets(ed);
    if (!found) return;
    const first = textOfShape(env.all(ed.app), found.targets[0]);
    const prefill = await spec.prefill(first);
    const relation = spec.relation ? relationField(env) : null;
    const values = await env.form({
      title: spec.title,
      submitLabel: "Link",
      fields: [{ key: spec.key, label: spec.field, type: "text", value: prefill }, ...(relation ? [relation] : [])],
    });
    if (!values) return;
    const raw = String(values[spec.key] ?? "");
    const parsed = spec.parse(raw);
    if (!parsed) return env.toast(spec.bad(raw));
    if (parsed.link && spec.check && !spec.check(parsed)) return env.toast(spec.missing);
    last.set(spec.key, raw.trim());
    write(ed, spec.title, found, parsed.link, (n) => `Linked ${plural(n, "shape", "shapes")}`);
    const name = String(values.relation ?? "").trim();
    if (relation && name && parsed.title) env.toast(await storeRelation(env, ed.drawingUid, parsed.title, name));
  };

  const blockExists = (uid) => {
    if (typeof env.host?.blockInfo !== "function") return true;
    try { return !!env.host.blockInfo(uid); } catch { return true; }
  };

  const openTarget = (sidebar) => async () => {
    const ed = env.need();
    if (!ed) return;
    const found = targets(ed, { writes: false });
    if (!found) return;
    const hit = firstReference(env.all(ed.app), found.targets);
    if (!hit) return env.toast("No link on the selection");
    const { ref } = hit;
    if (sidebar && ref.kind === "url") return env.toast("Only pages and blocks open in the sidebar");
    if (ref.kind === "other") return env.toast("That link cannot be opened");
    if (env.scripted?.()) return env.toast(`Would open ${ref.ref}${sidebar ? " in the sidebar" : ""}`);
    try {
      if (ref.kind === "url") {
        env.win.open(ref.url, "_blank", "noopener");
      } else if (sidebar) {
        let uid = ref.uid ?? null;
        if (ref.kind === "page") uid = env.host?.pageUidByTitle?.(ref.title) ?? null;
        if (!uid) return env.toast("That page was not found");
        env.api.ui.rightSidebar.addWindow({ window: { type: ref.kind === "page" ? "outline" : "block", "block-uid": uid } });
      } else if (ref.kind === "page") {
        env.api.ui.mainWindow.openPage({ page: { title: ref.title } });
      } else {
        env.api.ui.mainWindow.openBlock({ block: { uid: ref.uid } });
      }
    } catch (error) {
      console.warn("[plexus] open link failed", error);
      env.toast("Could not open that link", { kind: "error" });
    }
  };

  const selectBy = (linked) => () => {
    const ed = env.need();
    if (!ed) return;
    const picked = carriersByLink(env.live(ed.app), linked);
    if (!picked.length) return env.toast(linked ? "No shapes with links" : "Every shape has a link");
    env.select(ed, picked.map((el) => el.id));
    env.toast(plural(picked.length, "shape selected", "shapes selected"));
  };

  const pageKnown = (title) => {
    if (typeof env.host?.pageUidByTitle !== "function") return true;
    try { return !!env.host.pageUidByTitle(title); } catch { return true; }
  };
  const createPage = async (title) => {
    try { await env.host.ensurePage(title); return true; } catch (error) {
      console.warn("[plexus] create page failed", error);
      env.toast("Could not create that page", { kind: "error" });
      return false;
    }
  };

  // Supported regions of this graph as picker rows, or null after a toast.
  const regionRows = () => {
    let blocks = [];
    try { blocks = env.host?.regionBlocksForAudit?.() ?? []; } catch (error) { console.warn("[plexus] region list failed", error); }
    const rows = [];
    for (const row of blocks) {
      const region = parseRegion(row.string);
      if (!region?.supported) continue;
      let label = "Region";
      try {
        const src = env.host?.labelSource?.(region.drawingUid) ?? { string: "", pageTitle: null };
        label = regionLabel({
          kind: region.kind,
          caption: region.caption ?? "",
          drawingTitle: drawingTitleOf(src.string, src.pageTitle),
          imageAlt: isImageKind(region.kind) ? imageAltAt(src.string, region.i) : null,
          resolveBlock: (u) => env.host?.labelSource?.(u)?.string ?? "",
        });
      } catch { /* keep the plain label */ }
      rows.push({ id: row.uid, label, detail: row.pageTitle ?? "" });
    }
    if (!rows.length) { env.toast("No regions in this graph"); return null; }
    return rows;
  };

  const linkRegion = async () => {
    const ed = env.need();
    if (!ed) return;
    const found = targets(ed);
    if (!found) return;
    if (found.targets.length !== 1) return env.toast("Select one shape");
    const rows = regionRows();
    if (!rows) return;
    const picked = await env.pick({ title: "Link to region", items: rows });
    if (!picked?.id) return;
    write(ed, "Link to region", found, `((${picked.id}))`, () => "Linked to region");
  };

  // The shape the next canvas click lands on, or null on Escape or when the drawing closes. Scripted runs take the id from the answers.
  const pickTarget = (ed, sourceId) => {
    if (env.scripted?.()) {
      const items = env.live(ed.app).filter((el) => el.id !== sourceId && !el.containerId).map((el) => ({ id: el.id, label: el.id }));
      return env.pick({ title: "Link to object", items }).then((row) => row?.id ?? null);
    }
    const doc = env.doc;
    return new Promise((resolve) => {
      const offs = [];
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        for (const off of offs.splice(0)) off();
        resolve(value);
      };
      const stop = (e) => { try { e.preventDefault?.(); e.stopPropagation?.(); e.stopImmediatePropagation?.(); } catch { /* already stopped */ } };
      const onCanvas = (t) => { try { return !!t?.matches?.(CANVAS); } catch { return false; } };
      const onDown = (e) => {
        if (!onCanvas(e.target) || (e.button ?? 0) > 0) return;
        stop(e);
        const cur = env.editor?.() ?? ed;
        const state = cur?.app?.state ?? {};
        const rect = e.target.getBoundingClientRect?.() ?? { left: 0, top: 0 };
        const point = viewportToScene({ x: e.clientX, y: e.clientY, appState: { ...state, offsetLeft: rect.left, offsetTop: rect.top } });
        const zoom = (typeof state.zoom === "number" ? state.zoom : state.zoom?.value) || 1;
        const hit = preferShape(elementsAtPoint(env.live(cur.app), [point.x, point.y], 8 / zoom).filter((el) => el.id !== sourceId));
        if (!hit) { env.toast("No shape there"); return; }
        finish(hit.id);
      };
      const swallow = (e) => { if (onCanvas(e.target)) stop(e); };
      const onKey = (e) => { if (e.key === "Escape") { stop(e); finish(null); } };
      offs.push(
        env.listen(doc, "pointerdown", onDown, { capture: true }),
        env.listen(doc, "pointerup", swallow, { capture: true }),
        env.listen(doc, "click", swallow, { capture: true }),
        env.listen(doc, "keydown", onKey, { capture: true }),
        env.onEditorClose?.(() => finish(null)) ?? (() => {}),
      );
      env.toast("Click the shape to link to");
    });
  };

  // The area region for exactly this one element, made once per drawing.
  const regionForObject = async (drawingUid, targetId) => {
    let blocks = [];
    try { blocks = env.host?.regionBlocksForAudit?.() ?? []; } catch (error) { console.warn("[plexus] region list failed", error); }
    for (const row of blocks) {
      const region = parseRegion(row.string);
      if (region?.supported && region.kind === "area" && region.drawingUid === drawingUid && region.ids?.length === 1 && region.ids[0] === targetId) return row.uid;
    }
    return env.host.createRegion(drawingUid, serializeRegion({ kind: "area", drawingUid, ids: [targetId], pad: DEFAULT_PAD }));
  };

  const linkObject = async () => {
    const ed = env.need();
    if (!ed) return;
    const found = targets(ed);
    if (!found) return;
    if (found.targets.length !== 1) return env.toast("Select one shape");
    const sourceId = found.targets[0].id;
    const targetId = await pickTarget(ed, sourceId);
    if (!targetId) return;
    if (targetId === sourceId) return env.toast("Pick a different shape");
    if (!env.live(ed.app).some((el) => el.id === targetId)) return env.toast("That shape was not found");
    let uid;
    try { uid = await regionForObject(ed.drawingUid, targetId); } catch (error) {
      console.warn("[plexus] link to object failed", error);
      return env.toast("Could not make the region", { kind: "error" });
    }
    if (!uid) return env.toast("Could not make the region", { kind: "error" });
    const again = env.need();
    if (!again || again.drawingUid !== ed.drawingUid) return;
    write(again, "Link to object", found, `((${uid}))`, () => "Linked to object");
  };

  const whereUsed = async () => {
    const ed = env.need();
    if (!ed) return;
    const host = env.host;
    if (typeof host?.blocksReferencing !== "function") return env.toast("Could not read the graph", { kind: "error" });
    const labelOf = (row) => {
      const src = host.labelSource?.(row.region.drawingUid) ?? { string: "", pageTitle: null };
      return regionLabel({
        kind: row.region.kind,
        caption: row.region.caption ?? "",
        drawingTitle: drawingTitleOf(src.string, src.pageTitle),
        imageAlt: isImageKind(row.region.kind) ? imageAltAt(src.string, row.region.i) : null,
        resolveBlock: (u) => host.labelSource?.(u)?.string ?? "",
      });
    };
    let found;
    try {
      const regions = (host.regionsOf?.(ed.drawingUid) ?? []).filter((r) => r.region?.supported);
      const list = targetsFor(env.selected(ed.app), {
        elements: env.live(ed.app),
        regions,
        drawingUid: ed.drawingUid,
        regionUid: env.selectedRegionUid?.() ?? null,
        labelOf,
        backOf: (all, el) => backOf(all, el, { pull: (uid) => host.labelSource?.(uid) }),
      });
      if (!list.length) return env.toast("Nothing to look up");
      found = groupUses(host.blocksReferencing(list.map((t) => t.uid), { limit: USES_CAP + 1 }), { targets: list, cap: USES_CAP });
    } catch (error) {
      console.warn("[plexus] where used failed", error);
      return env.toast("Could not read the graph", { kind: "error" });
    }
    if (env.scripted?.()) return env.toast(`Used in ${found.total} ${found.total === 1 ? "block" : "blocks"}`);
    openWhereUsed({
      doc: env.doc,
      result: found,
      zIndex: env.zIndex?.() ?? 0,
      onOpen: (uid, { sidebar }) => host.openBlock?.(uid, { sidebar }),
    });
  };

  // CMD-065: the link target and its alias (display label) as two fields. The alias is kept on the shape and goes out
  // as Markdown `[alias](target)` with Copy links. Typing `[label](target)` in the target field fills both.
  const editAlias = async () => {
    const ed = env.need();
    if (!ed) return;
    const el = readableTargets(env.all(ed.app), env.selected(ed.app)).find((e) => hasLink(e));
    if (!el) return env.toast("Select a shape that has a link");
    const ref = classifyLink(el.link);
    const values = await env.form({
      title: "Link and alias",
      submitLabel: "Save",
      fields: [
        { key: "link", label: "Link target", type: "text", value: String(el.link ?? "").trim(), hint: "[[Page]], ((block uid)) or a web address" },
        { key: "alias", label: "Alias (shown text)", type: "text", value: linkAliasOf(el) || textOfShape(env.all(ed.app), el), hint: "Leave empty to show the target itself" },
        ...(el.type === "text" && !el.containerId ? [{ key: "relabel", label: "Show the alias as the text", type: "checkbox", value: false }] : []),
      ],
    });
    if (!values) return;
    if (el.locked) return env.toast("That shape is locked");
    const split = splitAliasInput(values.link);
    const link = parseTarget(split.link);
    if (!link) return env.toast("Enter [[page]], ((block)) or a web address");
    const alias = cleanAlias(split.alias ?? values.alias);
    const ids = [el.id];
    const sameLink = link === String(el.link ?? "").trim();
    const sameAlias = alias === linkAliasOf(el) && !values.relabel;
    if (sameLink && sameAlias) return env.toast("Nothing changed");
    const ok = env.apply(ed, "Edit link and alias", (current) => {
      const linked = sameLink ? current : replaceById(current, linkPatches(current, ids, link));
      return replaceById(linked, aliasPatches(linked, ids, alias, { relabel: values.relabel === true, measure: env.measure }));
    }, { select: ids });
    if (ok === false) return;
    env.toast(alias ? `Saved as ${aliasMarkdownOf(link, alias)}` : ref && sameLink ? "Alias removed" : "Link saved");
  };
  const parseTarget = (raw) => {
    const t = String(raw ?? "").trim();
    return normaliseUrl(t)?.link ?? normaliseBlock(t)?.link ?? (t.startsWith("((") ? null : normalisePage(t)?.link) ?? null;
  };
  const aliasMarkdownOf = (link, alias) => {
    const target = classifyLink(link);
    if (!target) return link;
    const inner = target.kind === "page" ? `[[${target.title}]]` : target.kind === "block" ? `((${target.uid}))` : target.url ?? link;
    return `[${alias}](${inner})`;
  };

  const insertPageLink = async () => {
    const ed = env.need();
    if (!ed) return;
    const picked = env.selected(ed.app).find((el) => el.type === "text" && !el.containerId);
    const fromText = picked ? normalisePage(rawText(picked)) : null;
    const values = await env.form({
      title: "Insert page link text",
      submitLabel: "Insert",
      fields: [
        { key: "title", label: "Page title", type: "page", value: fromText?.title ?? last.get("insert") ?? "", hint: "Adds a text that reads [[Page]]" },
        { key: "create", label: "Create the page if it does not exist", type: "checkbox", value: false },
      ],
    });
    if (!values) return;
    const raw = String(values.title ?? "");
    const parsed = normalisePage(raw);
    if (!parsed) return env.toast(raw.trim() ? "A page title cannot contain brackets" : "Enter a page title");
    last.set("insert", parsed.title);
    const known = pageKnown(parsed.title);
    if (!known && values.create === true && typeof env.host?.ensurePage === "function" && !(await createPage(parsed.title))) return;
    const c = env.center(ed.app);
    const el = pageLinkText({ title: parsed.title, center: { x: Number.isFinite(c?.x) ? c.x : 0, y: Number.isFinite(c?.y) ? c.y : 0 }, measure: env.measure, newId: env.newId });
    if (!el) return env.toast("Could not build that");
    if (env.insert(ed, "Insert page link text", [el]) === false) return;
    if (!known && values.create !== true && typeof env.host?.ensurePage === "function") {
      env.toast(`No page called ${parsed.title} yet`, { action: { label: "Create page", run: async () => { if (await createPage(parsed.title)) env.toast("Page created"); } } });
    }
  };

  return [
    {
      id: "insert-page-link",
      label: "Insert page link text…",
      keywords: ["page", "reference", "roam", "text", "add", "link"],
      when: "any",
      hint: "Adds a text that reads [[Page]] at the centre",
      run: insertPageLink,
    },
    {
      id: "link-page",
      label: "Link shapes to page…",
      keywords: ["roam", "reference", "attach", "page link"],
      when: { min: 1, match: canCarry },
      hint: "Links the selected shapes to a page",
      run: setLink({
        relation: true,
        key: "title", title: "Link shapes to page", field: "Page title",
        prefill: (text) => text || last.get("title") || "",
        parse: normalisePage,
        bad: (raw) => (raw.trim() ? "A page title cannot contain brackets" : "Enter a page title"),
      }),
    },
    {
      id: "link-block",
      label: "Link shapes to block…",
      keywords: ["roam", "reference", "attach", "uid", "block ref"],
      when: { min: 1, match: canCarry },
      hint: "Links the selected shapes to a block",
      run: setLink({
        key: "ref", title: "Link shapes to block", field: "Block reference",
        prefill: async () => {
          const clip = normaliseBlock((await clipboardText()).trim());
          return clip ? clip.link : last.get("ref") || "";
        },
        parse: normaliseBlock,
        bad: () => "Enter ((uid)) or a 9 character block uid",
        check: (parsed) => blockExists(parsed.uid),
        missing: "That block was not found",
      }),
    },
    {
      id: "link-region",
      label: "Link to region…",
      keywords: ["region", "reference", "attach", "frame", "area", "jump"],
      when: { min: 1, match: canCarry },
      hint: "Links the selected shape to a region",
      run: linkRegion,
    },
    {
      id: "link-object",
      label: "Link to object…",
      keywords: ["object", "shape", "region", "jump", "attach", "area"],
      when: { min: 1, match: canCarry },
      hint: "Links the selected shape to another shape",
      run: linkObject,
    },
    {
      id: "where-used",
      label: "Where used",
      keywords: ["references", "backlinks", "referenced", "uses", "blocks", "find"],
      when: "any",
      hint: "Lists the blocks that point at the selected shape or region",
      run: whereUsed,
    },
    {
      id: "link-url",
      label: "Link shapes to URL…",
      keywords: ["web", "http", "address", "attach", "website"],
      when: { min: 1, match: canCarry },
      hint: "Links the selected shapes to a web address",
      run: setLink({
        key: "url", title: "Link shapes to URL", field: "Web address",
        prefill: async () => {
          const clip = normaliseUrl((await clipboardText()).trim());
          return clip ? clip.url : last.get("url") || "";
        },
        parse: normaliseUrl,
        bad: () => "Enter an http or https address",
      }),
    },
    {
      id: "link-alias",
      label: "Edit link and alias…",
      keywords: ["alias", "label", "display", "markdown", "rename link", "link details", "target"],
      when: { min: 1, match: hasLink },
      hint: "Sets the link and the text Copy links shows for it",
      run: editAlias,
    },
    {
      id: "unlink",
      label: "Remove links",
      keywords: ["clear", "detach", "delete link", "unlink"],
      when: { min: 1, match: hasLink },
      hint: "Takes the link off the selected shapes",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const found = targets(ed);
        if (!found) return;
        write(ed, "Remove links", { ...found, targets: found.targets.filter((el) => typeof el.link === "string" && el.link.trim()) }, null,
          (n) => `Removed ${plural(n, "link", "links")}`);
      },
    },
    { id: "open", label: "Open link", keywords: ["follow", "go to", "navigate", "visit"], when: { min: 1, match: hasLink }, hint: "Opens the link on the selected shape", run: openTarget(false) },
    { id: "open-sidebar", label: "Open link in sidebar", keywords: ["right sidebar", "side", "follow", "pane"], when: { min: 1, match: hasLink }, hint: "Opens the link in the right sidebar", run: openTarget(true) },
    { id: "select-linked", label: "Select shapes with links", keywords: ["find", "linked", "has link"], when: "any", hint: "Selects every shape that has a link", run: selectBy(true) },
    { id: "select-unlinked", label: "Select shapes without links", keywords: ["find", "unlinked", "no link", "missing"], when: "any", hint: "Selects every shape that has no link", run: selectBy(false) },
    {
      id: "copy",
      label: "Copy links",
      keywords: ["clipboard", "references", "export", "lines"],
      when: { min: 1, match: hasLink },
      hint: "Copies the links of the selected shapes",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const found = targets(ed, { writes: false });
        if (!found) return;
        const lines = aliasedReferenceLines(env.all(ed.app), found.targets);
        if (!lines.length) return env.toast("No links on the selection");
        try {
          await env.win.navigator.clipboard.writeText(lines.join("\n"));
          env.toast(`Copied ${plural(lines.length, "link", "links")}`);
        } catch (error) {
          console.warn("[plexus] copy links failed", error);
          env.toast("Could not copy to the clipboard", { kind: "error" });
        }
      },
    },
    {
      id: "list",
      label: "List links…",
      keywords: ["find", "jump", "go to", "linked shapes", "index"],
      when: "any",
      hint: "Lists the linked shapes and jumps to one",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const rows = listRows(env.live(ed.app));
        if (!rows.length) return env.toast("No linked shapes in this drawing");
        const item = await env.pick({ title: "Links in this drawing", items: rows.map((r) => ({ id: r.id, label: r.label })) });
        const hit = item && rows.find((r) => r.id === item.id);
        if (!hit || !canCarry(hit.el)) return;
        const patch = revealPatch(hit.el, stateOf(ed));
        if (patch) env.setAppState(ed, patch);
        env.select(ed, [hit.id]);
      },
    },
  ];
}
