// Shared sliding-window write limiter for Roam mutations.
// Roam enforces 1,500 mutation calls per 60,000 ms across all extensions and UI operations.
// Keeping our own budget at 1,200 per 60 s leaves headroom for Roam and other extensions,
// and retries any call that still hits Roam's rate limit without dropping or duplicating work.
export const WRITE_LIMIT_CAPACITY = 1200;
export const WRITE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_WAIT_MESSAGE = "Waiting for Roam's write limit…";
const DEFAULT_RETRY_DELAYS = Object.freeze([5_000, 10_000, 15_000, 30_000, 60_000, 60_000, 60_000]);

const sharedLimiters = new WeakMap();

export function isRateLimitError(error) {
  const msg = String(error?.message ?? error ?? "");
  return /rate\s*limit\s*exceeded|maximum\s+mutation\s+rate\s+limit/i.test(msg);
}

export function createWriteLimiter({
  capacity = WRITE_LIMIT_CAPACITY,
  windowMs = WRITE_LIMIT_WINDOW_MS,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  retryDelays = DEFAULT_RETRY_DELAYS,
} = {}) {
  const cap = Math.max(1, Number(capacity) || WRITE_LIMIT_CAPACITY);
  const win = Math.max(1, Number(windowMs) || WRITE_LIMIT_WINDOW_MS);
  const delays = Array.isArray(retryDelays) && retryDelays.length ? retryDelays : DEFAULT_RETRY_DELAYS;
  const timestamps = [];
  let tail = Promise.resolve();

  function prune(t) {
    while (timestamps.length > 0 && t - timestamps[0] >= win) {
      timestamps.shift();
    }
  }

  async function waitForSlot(onWait) {
    for (;;) {
      const t = now();
      prune(t);
      if (timestamps.length < cap) return;
      const waitMs = Math.max(1, timestamps[0] + win - t);
      try { onWait?.(RATE_LIMIT_WAIT_MESSAGE, waitMs); } catch { /* ignore */ }
      await sleep(waitMs);
    }
  }

  // Serialises writes through one FIFO queue so order is preserved even across waits and retries.
  // `alreadyLanded()` is checked before every retry so a call or chunk that already landed is never re-sent.
  function run(fn, { alreadyLanded = null, onWait = null } = {}) {
    const job = tail.then(async () => {
      let attempt = 0;
      for (;;) {
        if (attempt > 0 && typeof alreadyLanded === "function") {
          const check = alreadyLanded();
          if (check?.landed) return check.value;
        }
        await waitForSlot(onWait);
        timestamps.push(now());
        try {
          return await fn();
        } catch (error) {
          if (!isRateLimitError(error) || attempt >= delays.length) throw error;
          if (typeof alreadyLanded === "function") {
            const check = alreadyLanded();
            if (check?.landed) return check.value;
          }
          const t = now();
          prune(t);
          const windowFree = timestamps.length > 0 ? timestamps[0] + win - t : 0;
          const backoff = delays[attempt] ?? win;
          const waitMs = Math.max(
            1,
            timestamps.length >= Math.floor(cap / 2) && windowFree > 0
              ? Math.min(win, Math.max(backoff, windowFree))
              : Math.min(win, backoff),
          );
          attempt += 1;
          try { onWait?.(RATE_LIMIT_WAIT_MESSAGE, waitMs); } catch { /* ignore */ }
          await sleep(waitMs);
        }
      }
    });
    tail = job.catch(() => {});
    return job;
  }

  function stats() {
    prune(now());
    return { used: timestamps.length, capacity: cap, windowMs: win };
  }

  return { run, stats };
}

// Returns the single shared write limiter for a given Roam API / env object.
export function sharedWriteLimiter(key, opts = {}) {
  if (!key || typeof key !== "object") return createWriteLimiter(opts);
  let lim = sharedLimiters.get(key);
  if (!lim) {
    lim = createWriteLimiter(opts);
    sharedLimiters.set(key, lim);
  }
  return lim;
}
