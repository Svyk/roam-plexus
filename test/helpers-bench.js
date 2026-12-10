// Speed limits are written for a developer machine. A hosted CI runner is several times slower, so the limit is
// multiplied there. PLEXUS_BENCH_SCALE overrides the factor (for a loaded machine, or to tighten a run).
const raw = Number(process.env.PLEXUS_BENCH_SCALE);
const SCALE = Number.isFinite(raw) && raw > 0 ? raw : (process.env.CI ? 4 : 1);
export const budget = (ms) => ms * SCALE;
