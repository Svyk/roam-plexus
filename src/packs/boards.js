// Boards pack: the open drawing and the Plexus Diagram extension (boards of cards that reference Roam blocks).
// Everything goes through window.PlexusDiagram. Board writes happen only after the user picked the board.
import { frameMembers } from "../model/slides.js";
import { makeEmbedAnchor } from "../model/embeds.js";
import {
  CARD_PICK_CAP, boardElements, boardLabel, cardLabel, cardsFromRefs, chunk, collectRefs, edgesForCards, frameOf,
  layoutBoard, missingNote, pageTitleOfRef, uidOfRef,
} from "../model/board-tools.js";

export const id = "boards";
export const group = "Boards";

const NOT_AVAILABLE = "Plexus Diagram is not available";

export function commands(env) {
  const diagram = () => {
    const pd = env.doc?.defaultView?.PlexusDiagram;
    if (pd && typeof pd.listBoards === "function" && pd.isAvailable?.() !== false) return pd;
    env.toast(NOT_AVAILABLE);
    return null;
  };
  const can = (pd, name) => {
    const ok = Array.isArray(pd.capabilities) && pd.capabilities.includes(name);
    if (!ok) env.toast(`Plexus Diagram cannot do this yet (needs ${name})`);
    return ok;
  };
  const fail = (what, error) => {
    console.warn(`[plexus] ${what} failed`, error);
    env.toast(`${what} failed: ${error?.message || "unknown error"}`, { kind: "error" });
  };
  const pickBoard = async (pd, title, rows) => {
    const list = Array.isArray(rows) ? rows.filter((r) => r?.uid) : [];
    if (!list.length) { env.toast("No boards found"); return null; }
    const chosen = await env.pick({ title, items: list.map((r) => ({ id: r.uid, label: boardLabel(r) })) });
    if (!chosen) return null;
    return { uid: chosen.id, label: chosen.label };
  };
  const allBoards = (pd) => { try { return pd.listBoards() ?? []; } catch { return []; } };

  return [
    {
      id: "sendToBoard",
      label: "Send selection to board…",
      keywords: ["cards", "plexus diagram", "add"],
      when: { min: 1 },
      hint: "Adds cards for the Roam links in the selection",
      run: async () => {
        const pd = diagram();
        if (!pd) return;
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app, { groups: true, boundText: true });
        const { refs, missing } = collectRefs(env.all(editor.app), selection);
        if (!refs.length) return env.toast(missing ? `${missingNote(missing)}: link ${missing === 1 ? "it" : "them"} to a page or block first` : "Select shapes with a Roam link first");
        if (!can(pd, "addCards")) return;
        const board = await pickBoard(pd, "Send to board", allBoards(pd));
        if (!board) return;
        let fresh = refs;
        if (typeof pd.boardsWith === "function") {
          fresh = refs.filter((row) => {
            let uid = uidOfRef(row.ref);
            if (!uid) {
              try { uid = env.host?.pageUidByTitle?.(pageTitleOfRef(row.ref)) ?? null; } catch { uid = null; }
            }
            if (!uid) return true;
            try { return !(pd.boardsWith(uid) ?? []).some((hit) => hit?.uid === board.uid); } catch { return true; }
          });
        }
        const dropped = refs.length - fresh.length;
        if (!fresh.length) return env.toast(`Already on ${board.label}`);
        try {
          let count = 0;
          for (const part of chunk(cardsFromRefs(fresh))) {
            const res = await pd.addCards(board.uid, part);
            count += res?.count ?? res?.added?.length ?? 0;
          }
          const note = missingNote(missing);
          const there = dropped ? `, ${dropped} already there` : "";
          env.toast(`Added ${count} ${count === 1 ? "card" : "cards"} to ${board.label}${there}${note ? `. ${note}` : ""}`);
        } catch (error) { fail("Send to board", error); }
      },
    },
    {
      id: "sendFrameToBoard",
      label: "Send frame to board…",
      keywords: ["section", "slide", "plexus diagram"],
      when: { min: 1, types: ["frame"] },
      hint: "Adds a board section with cards from the frame",
      run: async () => {
        const pd = diagram();
        if (!pd) return;
        const editor = env.need();
        if (!editor) return;
        const frame = frameOf(env.selected(editor.app, { groups: false, boundText: false }));
        if (!frame) return env.toast("Select a frame first");
        const scene = env.all(editor.app);
        const { refs, missing } = collectRefs(scene, frameMembers(scene, frame.id));
        if (!refs.length) return env.toast("Nothing with a Roam link in this frame");
        if (!can(pd, "addCards") || !can(pd, "addSection")) return;
        const board = await pickBoard(pd, "Send frame to board", allBoards(pd));
        if (!board) return;
        try {
          const section = await pd.addSection(board.uid, { title: String(frame.name ?? "").trim() || "Frame" });
          const cards = cardsFromRefs(refs);
          const added = [];
          for (const part of chunk(cards)) {
            const res = await pd.addCards(board.uid, part, { section: section?.uid });
            const rows = Array.isArray(res?.added) ? res.added : [];
            part.forEach((_, i) => added.push(rows[i]?.uid ?? null));
          }
          const cardOf = new Map();
          refs.forEach((row, i) => { if (added[i]) for (const elId of row.elementIds) cardOf.set(elId, added[i]); });
          const edges = edgesForCards(scene, cardOf);
          let linked = 0;
          if (edges.length && Array.isArray(pd.capabilities) && pd.capabilities.includes("connect")) {
            for (const part of chunk(edges)) {
              const res = await pd.connect(board.uid, part);
              linked += res?.uids?.length ?? 0;
            }
          }
          const count = added.filter(Boolean).length;
          const note = missingNote(missing);
          env.toast(`Added ${count} ${count === 1 ? "card" : "cards"}${linked ? ` and ${linked} ${linked === 1 ? "link" : "links"}` : ""} to ${board.label}${note ? `. ${note}` : ""}`);
        } catch (error) { fail("Send frame to board", error); }
      },
    },
    {
      id: "showOnBoard",
      label: "Show on board…",
      keywords: ["find", "reverse", "plexus diagram"],
      when: { min: 1 },
      hint: "Opens a board that holds the selected link",
      run: async () => {
        const pd = diagram();
        if (!pd) return;
        if (typeof pd.boardsWith !== "function" || typeof pd.open !== "function") return env.toast(NOT_AVAILABLE);
        const editor = env.need();
        if (!editor) return;
        const selection = env.selected(editor.app, { groups: true, boundText: true });
        const { refs } = collectRefs(env.all(editor.app), selection);
        const ref = refs[0]?.ref;
        if (!ref) return env.toast("Select a shape with a Roam link first");
        let uid = uidOfRef(ref);
        if (!uid) {
          const title = pageTitleOfRef(ref);
          try { uid = env.host?.pageUidByTitle?.(title) ?? null; } catch { uid = null; }
        }
        if (!uid) return env.toast("Could not find that page");
        let hits = [];
        try { hits = pd.boardsWith(uid) ?? []; } catch (error) { return fail("Show on board", error); }
        hits = hits.filter((h) => h?.uid);
        if (!hits.length) return env.toast("Not on any board");
        let hit = hits[0];
        if (hits.length > 1) {
          const chosen = await env.pick({ title: "Show on board", items: hits.map((h) => ({ id: h.uid, label: boardLabel(h) })) });
          if (!chosen) return;
          hit = hits.find((h) => h.uid === chosen.id) ?? hit;
        }
        try { await pd.open(hit.uid, hit.card ? { card: hit.card } : undefined); } catch (error) { fail("Show on board", error); }
      },
    },
    {
      id: "embedFromBoard",
      label: "Embed card from board…",
      keywords: ["place", "card", "plexus diagram"],
      when: "any",
      hint: "Places a board card on the drawing as an embed",
      run: async () => {
        const pd = diagram();
        if (!pd) return;
        if (typeof pd.cardsOf !== "function") return env.toast(NOT_AVAILABLE);
        const editor = env.need();
        if (!editor) return;
        const board = await pickBoard(pd, "Board", allBoards(pd));
        if (!board) return;
        let cards = [];
        try { cards = (pd.cardsOf(board.uid) ?? []).filter((c) => c?.uid); } catch (error) { return fail("Embed card", error); }
        if (!cards.length) return env.toast("This board has no cards");
        const shown = cards.slice(0, CARD_PICK_CAP);
        const chosen = await env.pick({ title: `Cards on ${board.label}`, items: shown.map((c) => ({ id: c.uid, label: cardLabel(c) })) });
        if (!chosen) return;
        const width = 360;
        const height = 200;
        const c = env.center(editor.app);
        const at = { x: (Number.isFinite(c?.x) ? c.x : 0) - width / 2, y: (Number.isFinite(c?.y) ? c.y : 0) - height / 2 };
        const els = makeEmbedAnchor({ ref: `((${chosen.id}))`, label: chosen.label, x: at.x, y: at.y, width, height });
        env.insert(editor, "Embed card from board", els);
      },
    },
    {
      id: "boardToDrawing",
      label: "Board to drawing…",
      keywords: ["copy", "convert", "plexus diagram"],
      when: "any",
      hint: "Draws a board's cards as shapes on this drawing",
      run: async () => {
        const pd = diagram();
        if (!pd) return;
        if (typeof pd.cardsOf !== "function") return env.toast(NOT_AVAILABLE);
        const editor = env.need();
        if (!editor) return;
        const board = await pickBoard(pd, "Board to drawing", allBoards(pd));
        if (!board) return;
        let cards = [];
        try { cards = pd.cardsOf(board.uid) ?? []; } catch (error) { return fail("Board to drawing", error); }
        const layout = layoutBoard(cards);
        if (!layout.items.length) return env.toast("This board has no cards");
        const c = env.center(editor.app);
        const origin = {
          x: (Number.isFinite(c?.x) ? c.x : 0) - layout.width / 2,
          y: (Number.isFinite(c?.y) ? c.y : 0) - layout.height / 2,
        };
        const els = boardElements(layout.items, { origin, newId: env.newId, measure: env.measure });
        if (!els.length) return env.toast("This board has no cards");
        env.insert(editor, "Board to drawing", els);
        const left = layout.total - layout.shown;
        if (left > 0) env.toast(`Drew ${layout.shown} cards, ${left} left out`);
      },
    },
    {
      id: "openBoard",
      label: "Open board…",
      keywords: ["go to", "plexus diagram"],
      when: "any",
      hint: "Opens a Plexus Diagram board for this page",
      run: async () => {
        const pd = diagram();
        if (!pd) return;
        if (typeof pd.open !== "function") return env.toast(NOT_AVAILABLE);
        const editor = env.need();
        if (!editor) return;
        let pageUid = null;
        try { pageUid = env.host?.blockInfo?.(editor.drawingUid)?.pageUid ?? null; } catch { pageUid = null; }
        let rows = [];
        try { if (pageUid && typeof pd.boardsOn === "function") rows = pd.boardsOn(pageUid) ?? []; } catch { rows = []; }
        if (!rows.length) rows = allBoards(pd);
        let uid;
        if (rows.length === 1 && rows[0]?.uid) uid = rows[0].uid;
        else {
          const board = await pickBoard(pd, "Open board", rows);
          if (!board) return;
          uid = board.uid;
        }
        try { await pd.open(uid); } catch (error) { fail("Open board", error); }
      },
    },
  ];
}
