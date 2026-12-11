/**
 * After `vite build`: fails when what every start loads, gzipped, is over the budget in
 * start-budget.json (sG3O5Rr6). The start's files are preload.ts's `startFiles`: the entries, the
 * root layout and page, MainApp and their static imports, scripts and stylesheets; what loads
 * later (`import()`ed parts, Mermaid, the drawing editor) doesn't count.
 *
 * A ratchet: the limit was the measurement when it came in and only goes down. Under it by more
 * than SLACK_KB, the build says to lower it (a warning, not a failure: the check runs in every
 * image build, and a landing that made the start smaller shouldn't go red for it). Raising it
 * needs a reason, in the file's `why` and in the commit.
 *
 * It fails only with START_BUDGET=enforce, which the Dockerfile's build sets: that's the build
 * the limit is measured on. Other builds (Android, the extension, desktop, `pnpm lab`) set
 * VITE_DEFAULT_SERVER, VITE_LAB and the like, which keep a little more code in; they only print
 * the measurement.
 *
 *   node dev/start-budget.ts [out dir]   (default: WEB_OUT or build; package.json's `build` runs it)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants, gzipSync } from 'node:zlib';
import { built, startFiles } from './preload.ts';

export interface Budget {
  /** The most KB (1024 bytes, gzipped) every start may load */
  kb: number;
  why: string;
}

/** This far under the limit, the build asks for it to be lowered */
export const SLACK_KB = 5;

/** The build's verdict: an error when over the budget, a warning when far under it */
export function verdict(bytes: number, budget: Budget): { error?: string; note: string } {
  const kb = bytes / 1024;
  const shown = `${kb.toFixed(1)} KB gzipped`;
  if (kb > budget.kb)
    return {
      error:
        `start-budget: every start loads ${shown}, over the budget of ${budget.kb} KB ` +
        `(apps/web/start-budget.json). Load the new part later (lib/lazy.svelte.ts), or raise ` +
        `the limit with the reason in its "why" and in the commit.`,
      note: '',
    };
  const under = budget.kb - kb;
  return {
    note:
      under > SLACK_KB
        ? `start-budget: ${shown}, ${under.toFixed(1)} KB under the budget of ${budget.kb} KB: ` +
          `lower "kb" in apps/web/start-budget.json to ${Math.ceil(kb + 2)}`
        : `start-budget: ${shown} (budget ${budget.kb} KB)`,
  };
}

if (import.meta.main) {
  const out = process.argv[2] ?? process.env.WEB_OUT ?? 'build';
  // Source maps (the e2e coverage build) add a comment to every file: not what users load.
  if (process.env.SOURCEMAP === '1') {
    console.log('start-budget: skipped (SOURCEMAP build)');
    process.exit(0);
  }
  const budget = JSON.parse(
    readFileSync(new URL('../start-budget.json', import.meta.url), 'utf8'),
  ) as Budget;
  const { manifest, nodeOf } = built();
  const { js, css } = startFiles(manifest, nodeOf);
  // As the server sends them (apps/server/src/precompress.ts: best gzip).
  const bytes = [...js, ...css].reduce(
    (sum, f) =>
      sum + gzipSync(readFileSync(join(out, f)), { level: constants.Z_BEST_COMPRESSION }).length,
    0,
  );
  const { error, note } = verdict(bytes, budget);
  if (error && process.env.START_BUDGET === 'enforce') {
    console.error(error);
    process.exit(1);
  }
  if (error) {
    console.log(`${error} (not enforced: START_BUDGET isn't "enforce")`);
    process.exit(0);
  }
  console.log(`${note} (${js.length} scripts, ${css.length} stylesheets)`);
}
