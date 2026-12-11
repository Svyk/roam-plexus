// "Review card" popover for Better Tasks flashcards: shows question picture, "Show answer" swaps in answer picture,
// then Again / Hard / Good / Easy with each button's next date, plus "Stop reviewing". Walks one card or a queue of
// due cards. One instance open at a time; fully removed on close or unload.
import { reviewOptions } from "../model/review-schedule.js";
import { acquireFastTip } from "./fast-tip.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const RATING_KEYS = { "1": "again", "2": "hard", "3": "good", "4": "easy" };

let current = null;

export function closeReviewPopover() {
  current?.close();
}

export function openReviewPopover({
  doc,
  cards = [],
  today = () => new Date(),
  zIndex = 100005,
  onRate = async () => {},
  onStop = async () => {},
  onDone = () => {},
  onClose = () => {},
} = {}) {
  const queue = (Array.isArray(cards) ? cards : []).filter(Boolean);
  if (!doc || !queue.length) return null;
  if (current) current.close();

  const listeners = [];
  const on = (node, type, fn, opts) => {
    node?.addEventListener?.(type, fn, opts);
    listeners.push([node, type, fn, opts]);
  };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };

  let tipLease = null;
  try {
    if (typeof doc.querySelector === "function") tipLease = acquireFastTip(doc);
  } catch { tipLease = null; }

  const backdrop = mk("div", "plexus-portal plexus-review-backdrop");
  backdrop.style.zIndex = String(zIndex);
  const dialog = mk("div", "plexus-portal plexus-review-popover");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Review flashcard");
  dialog.tabIndex = -1;
  backdrop.append(dialog);

  const header = mk("div", "plexus-review-header");
  const titleEl = mk("div", "plexus-review-title");
  const countEl = mk("span", "plexus-review-count");
  const closeBtn = mk("button", "plexus-review-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close review");
  tipLease?.tip?.attach?.(closeBtn, { title: "Close", shortcut: "Esc", body: "Close the review popover" });
  header.append(titleEl, countEl, closeBtn);

  const stage = mk("div", "plexus-review-stage");
  const pic = mk("img", "plexus-review-img");
  pic.draggable = false;
  pic.alt = "Flashcard question";
  stage.append(pic);

  const errorEl = mk("div", "plexus-review-error", "");
  errorEl.hidden = true;

  const actions = mk("div", "plexus-review-actions");
  const showBtn = mk("button", "plexus-toolbar-button plexus-review-primary", "Show answer");
  showBtn.type = "button";
  const flipBtn = mk("button", "plexus-toolbar-button plexus-review-quiet", "Show question");
  flipBtn.type = "button";
  const stopBtn = mk("button", "plexus-toolbar-button plexus-review-quiet", "Stop reviewing");
  stopBtn.type = "button";

  const ratingsRow = mk("div", "plexus-review-ratings");
  const footer = mk("div", "plexus-review-footer");
  footer.append(flipBtn, stopBtn);
  actions.append(showBtn, ratingsRow, footer);

  dialog.append(header, stage, errorEl, actions);

  let idx = 0;
  let showingAnswer = false;
  let busy = false;
  let closed = false;
  let reviewed = 0;
  let stopped = 0;
  let rateButtons = [];

  const setBusy = (next) => {
    busy = next;
    showBtn.disabled = next;
    flipBtn.disabled = next;
    stopBtn.disabled = next;
    for (const b of rateButtons) b.disabled = next;
  };

  const setError = (msg) => {
    errorEl.textContent = String(msg ?? "");
    errorEl.hidden = !errorEl.textContent;
  };

  const cardNow = () => queue[idx] ?? null;

  const close = ({ finished = false } = {}) => {
    if (closed) return;
    closed = true;
    for (const [node, type, fn, opts] of listeners.splice(0)) node?.removeEventListener?.(type, fn, opts);
    try { tipLease?.release?.(); } catch { /* gone */ }
    tipLease = null;
    try { backdrop.remove?.(); } catch { /* gone */ }
    if (current === handle) current = null;
    if (finished) {
      try { onDone({ reviewed, stopped, total: queue.length }); } catch (error) { console.warn("[plexus] review onDone failed", error); }
    }
    try { onClose({ reviewed, stopped, total: queue.length }); } catch (error) { console.warn("[plexus] review onClose failed", error); }
  };

  const advanceOrClose = () => {
    idx += 1;
    if (idx >= queue.length) {
      close({ finished: true });
      return;
    }
    showingAnswer = false;
    render();
  };

  const runRate = async (rating) => {
    if (busy || closed) return;
    const card = cardNow();
    if (!card) return;
    setBusy(true);
    setError("");
    try {
      await onRate(card, rating);
      if (closed) return;
      reviewed += 1;
      setBusy(false);
      advanceOrClose();
    } catch (error) {
      if (closed) return;
      console.warn("[plexus] review rate failed", error);
      setBusy(false);
      setError("Could not update this card");
    }
  };

  const runStop = async () => {
    if (busy || closed) return;
    const card = cardNow();
    if (!card) return;
    setBusy(true);
    setError("");
    try {
      await onStop(card);
      if (closed) return;
      stopped += 1;
      setBusy(false);
      advanceOrClose();
    } catch (error) {
      if (closed) return;
      console.warn("[plexus] stop review failed", error);
      setBusy(false);
      setError("Could not stop reviewing this card");
    }
  };

  const renderRatings = (card) => {
    ratingsRow.textContent = "";
    rateButtons = [];
    const now = typeof today === "function" ? today() : today;
    const opts = reviewOptions(card.intervalDays, now);
    for (const opt of opts) {
      const btn = mk("button", `plexus-review-rate plexus-review-rate-${opt.rating}`);
      btn.type = "button";
      btn.setAttribute("data-rating", opt.rating);
      btn.setAttribute("data-due", opt.dueTitle);
      const name = mk("span", "plexus-review-rate-name", opt.label);
      const date = mk("span", "plexus-review-rate-date", opt.shortDate);
      btn.append(name, date);
      btn.addEventListener("click", (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        void runRate(opt.rating);
      });
      ratingsRow.append(btn);
      rateButtons.push(btn);
    }
  };

  const render = () => {
    const card = cardNow();
    if (!card) return;
    titleEl.textContent = card.title || "Review card";
    countEl.textContent = queue.length > 1 ? `${idx + 1} / ${queue.length}` : "";
    countEl.hidden = queue.length <= 1;
    setError("");
    pic.src = showingAnswer ? card.answerUrl : card.questionUrl;
    pic.alt = showingAnswer ? "Flashcard answer" : "Flashcard question";
    showBtn.hidden = showingAnswer;
    ratingsRow.hidden = !showingAnswer;
    flipBtn.hidden = !showingAnswer;
    if (showingAnswer) renderRatings(card);
    else { ratingsRow.textContent = ""; rateButtons = []; }
  };

  on(closeBtn, "click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); close(); });
  on(showBtn, "click", (e) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    if (busy) return;
    showingAnswer = true;
    render();
  });
  on(flipBtn, "click", (e) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    if (busy) return;
    showingAnswer = !showingAnswer;
    render();
  });
  on(stopBtn, "click", (e) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    void runStop();
  });
  on(backdrop, "click", (e) => {
    if (e.target === backdrop) { e.stopPropagation?.(); close(); }
  });
  on(dialog, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.key === "Escape") { e.preventDefault?.(); close(); return; }
    if (busy) return;
    if (!showingAnswer && (e.key === " " || e.key === "Spacebar" || e.key === "Enter")) {
      if (e.target === stopBtn || e.target === closeBtn) return;
      e.preventDefault?.();
      showingAnswer = true;
      render();
      return;
    }
    if (showingAnswer && !e.metaKey && !e.ctrlKey && !e.altKey && RATING_KEYS[e.key]) {
      e.preventDefault?.();
      void runRate(RATING_KEYS[e.key]);
    }
  });
  for (const type of ISOLATED) on(dialog, type, (e) => { e.stopPropagation?.(); });

  const handle = {
    close: () => close(),
    isOpen: () => !closed,
    element: () => dialog,
  };
  current = handle;
  doc.body.append(backdrop);
  render();
  dialog.focus?.();
  return handle;
}
