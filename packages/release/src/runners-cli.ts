#!/usr/bin/env node
/**
 * The fastest runner's (`desktop`) state on the command line (src/runners.ts decides, tested):
 *
 *   node packages/release/src/runners-cli.ts desktop   prints online|offline|unknown, exit 0 unless offline
 *   node packages/release/src/runners-cli.ts slots     prints dev/remote-check's slot count (4 or 2)
 *   node packages/release/src/runners-cli.ts land-first  waits while the land queue has tickets
 *     (landing checks first, src/land-queue.ts `landFirst`; at most 3 h)
 *
 * Env: TOKEN (default the `tea` login's).
 */
import { Gitea } from './gitea.ts';
import { landFirst } from './land-queue.ts';
import { desktop, SLOTS } from './runners.ts';
import { forge, forgeToken } from './forge.ts';

/** Gitea for the Ensydo repo with TOKEN, else the `tea` login's token. */
export const ensydoGitea = () => new Gitea(forge().api, forgeToken(), { retryFor: 30_000 });

if (import.meta.main) {
  const what = process.argv[2];
  if (what === 'land-first') {
    await landFirst(ensydoGitea());
    process.exit(0);
  }
  const state = await desktop(ensydoGitea());
  if (what === 'slots') console.log(SLOTS[state]);
  else if (what === 'desktop') {
    console.log(state);
    process.exitCode = state === 'offline' ? 1 : 0;
  } else {
    console.error('usage: runners-cli.ts desktop|slots|land-first');
    process.exitCode = 2;
  }
}
