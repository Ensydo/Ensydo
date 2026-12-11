import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { affected, gitRepo } from './affected-specs.ts';
import { parseDiff, readMap, select, summary } from './affected.ts';
import { Git } from './git.ts';

/**
 * dev/affected-specs replayed on three changes that broke an e2e spec they didn't touch
 * (xjH8XCEM): each diff against its parent, with the coverage map of 2ebfe7a7 (built by the
 * suite's run on a commit with the same app sources, trimmed to what these diffs read), must pick
 * the spec that went red.
 * - 767788e7 (one ⋯ in the phone's header): invitations.spec:132 (release 4492, npRdhQIN)
 * - 523e64d5 (people-first share dialog): sharing-live.spec:9 (release 4492, npRdhQIN)
 * - 2bd0ab81 (the quick-add sheet's send button): phone.spec:28 and :1806 (HK93nb4S)
 * Needs the repository's history: CI's check job fetches all of it; a shallow clone skips.
 */
const root = fileURLToPath(new URL('../../..', import.meta.url));
const MAP = readMap(
  readFileSync(new URL('./test-fixtures/coverage-map-2ebfe7a7.json.gz', import.meta.url)),
);
const BROKE = {
  '767788e7': 'apps/web/e2e/invitations.spec.ts',
  '523e64d5': 'apps/web/e2e/sharing-live.spec.ts',
  '2bd0ab81': 'apps/web/e2e/phone.spec.ts',
};
const has = (rev: string) =>
  spawnSync('git', ['-C', root, 'cat-file', '-e', `${rev}^{commit}`]).status === 0;
const history = [MAP.commit, ...Object.keys(BROKE).flatMap((c) => [c, `${c}^`])].every(has);

describe.skipIf(!history)('affected-specs on changes that broke a spec', () => {
  const git = new Git(root);
  for (const [commit, spec] of Object.entries(BROKE))
    // (30 s: each runs git over a whole diff, 5.9 s once on a loaded runner, run 5294.)
    it(`${commit}: picks ${spec.replace('apps/web/', '')}`, { timeout: 30_000 }, () => {
      const sel = affected(git, `${commit}^`, commit, MAP);
      expect(sel.all).toEqual([]);
      expect([...sel.specs.keys()]).toContain(spec);
      console.log(
        `${commit}: ${summary(sel, MAP.specs.length)}; ${spec}: ${sel.specs.get(spec)!.slice(0, 3).join('; ')}`,
      );
    });
});

/**
 * Global CSS (CSSsel) replayed on real styling commits: each commit's stylesheet changes alone
 * (its code and spec changes left out), with the map of 3c1c9fca (trimmed to the
 * files these read), must pick the specs written or changed to check that styling, without the
 * whole suite (before CSSsel every one of them ran all of it):
 * - b26cfb1f (the open nav pill wears the header's glass): glass-pill-open.spec, glass.spec
 * - 62f89076 (floating glass casts one shadow): glass-materials.spec, glass.spec
 * - 2b1b887f (menu labels centred on their icons): menu-labels.spec
 * - 6faa05df (a cut title's last line keeps the title's colour): cut-title-ink.spec
 * - b4975eb0 (a task open in place has no grey): the five existing specs it changed
 */
const CSS_MAP = readMap(
  readFileSync(new URL('./test-fixtures/coverage-map-3c1c9fca-css.json.gz', import.meta.url)),
);
const STYLED: Record<string, string[]> = {
  b26cfb1f: ['glass-pill-open', 'glass'],
  '62f89076': ['glass-materials', 'glass'],
  '2b1b887f': ['menu-labels'],
  '6faa05df': ['cut-title-ink'],
  b4975eb0: ['board', 'float-card', 'islands-materials', 'phone-width', 'phone'],
};
const cssHistory = [CSS_MAP.commit, ...Object.keys(STYLED).flatMap((c) => [c, `${c}^`])].every(has);

describe.skipIf(!cssHistory)('affected-specs on real CSS changes (CSSsel)', () => {
  const git = new Git(root);
  for (const [commit, specs] of Object.entries(STYLED))
    it(`${commit}: picks ${specs.join(', ')}`, { timeout: 60_000 }, () => {
      const changes = parseDiff(
        git.run(
          'diff',
          '-U0',
          '-M',
          '--no-color',
          '--no-ext-diff',
          '--src-prefix=a/',
          '--dst-prefix=b/',
          `${commit}^`,
          commit,
        ),
      ).filter((c) => c.path.endsWith('.css'));
      expect(changes.length).toBeGreaterThan(0);
      const sel = select(changes, gitRepo(git, `${commit}^`, commit, CSS_MAP), CSS_MAP);
      expect(sel.all).toEqual([]);
      for (const s of specs) expect([...sel.specs.keys()]).toContain(`apps/web/e2e/${s}.spec.ts`);
      console.log(`${commit}: ${summary(sel, CSS_MAP.specs.length)}`);
    });
});

/**
 * Markup-only changes by their element (iycdHf3G) replayed on the polish batch's hairline commits:
 * each commit's app changes alone (its spec change left out), with the map of 80f8e105
 * (the first with elements, trimmed to the files these read), must still pick the
 * spec the commit changed to follow it, from well under the 191 specs the rules before picked.
 * - 01435214 (menus and Settings without separators): list-menu.spec
 * - d61478b0 (menus and Settings keep their hairlines): list-menu.spec
 */
const ELS_MAP = readMap(
  readFileSync(new URL('./test-fixtures/coverage-map-80f8e105-els.json.gz', import.meta.url)),
);
const MARKUP: Record<string, string[]> = {
  '01435214': ['list-menu'],
  d61478b0: ['list-menu'],
};
const elsHistory = [ELS_MAP.commit, ...Object.keys(MARKUP).flatMap((c) => [c, `${c}^`])].every(has);

describe.skipIf(!elsHistory)('affected-specs on markup-only changes (iycdHf3G)', () => {
  const git = new Git(root);
  for (const [commit, specs] of Object.entries(MARKUP))
    it(`${commit}: picks ${specs.join(', ')}`, { timeout: 60_000 }, () => {
      const changes = parseDiff(
        git.run(
          'diff',
          '-U0',
          '-M',
          '--no-color',
          '--no-ext-diff',
          '--src-prefix=a/',
          '--dst-prefix=b/',
          `${commit}^`,
          commit,
        ),
      ).filter((c) => !c.path.startsWith('apps/web/e2e/'));
      const sel = select(changes, gitRepo(git, `${commit}^`, commit, ELS_MAP), ELS_MAP);
      expect(sel.all).toEqual([]);
      for (const s of specs) expect([...sel.specs.keys()]).toContain(`apps/web/e2e/${s}.spec.ts`);
      expect(sel.specs.size).toBeLessThan(150);
      console.log(`${commit}: ${summary(sel, ELS_MAP.specs.length)}`);
    });
});
