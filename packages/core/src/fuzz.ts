/**
 * How many cases a property test (`*.property.test.ts`, fast-check) tries (u6vvre0Z): every CI run
 * a few on a fixed seed (the same cases each time, milliseconds), every night thousands on a fresh
 * seed (.gitea/workflows/fuzz-nightly.yaml, FUZZ_RUNS). A red prints its seed and path; replay
 * that one case with `FUZZ_SEED=<seed> FUZZ_PATH=<path>`, then add it as an example test.
 *
 *   FUZZ_RUNS=5000 pnpm --filter @ensydo/core exec vitest run property
 */
import type { Parameters } from 'fast-check';

/** Core has no Node types; vitest runs in Node */
const env =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** The seed CI's runs use, so they try the same cases every time */
const CI_SEED = 20261127;

/**
 * fast-check's parameters for one property: `runs` cases in CI (fewer for a slow one), FUZZ_RUNS
 * times as many (relative to the default 100) at night.
 */
export function fuzz<T = unknown>(runs = 100): Parameters<T> {
  const nightly = Number(env.FUZZ_RUNS) || 0;
  const seed = env.FUZZ_SEED !== undefined ? Number(env.FUZZ_SEED) : nightly ? undefined : CI_SEED;
  return {
    numRuns: nightly ? Math.max(1, Math.round((nightly * runs) / 100)) : runs,
    ...(seed !== undefined ? { seed } : {}),
    ...(env.FUZZ_PATH ? { path: env.FUZZ_PATH } : {}),
    // (A failure's report then shows the shrunk case and how to replay it.)
    verbose: 1,
  };
}
